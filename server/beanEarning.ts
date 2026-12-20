import { db } from "./db";
import { eq } from "drizzle-orm";
import { users } from "@shared/schema";
import { storage } from "./storage";
import { applyBeanDelta, sumRecentDuelEarn, clampEarn, EARN_PER_ATTEMPT_CB, EARN_PER_WIN_CB } from "./beanLedger";

const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Credit Beans for a settled HUMAN duel. Bot duels and unattested participants
 *  earn nothing. Gated upstream by the race-safe claimDuelCompletion (only the
 *  finalize winner calls this); the ledger's unique key is the backstop, so a
 *  re-credit is a no-op. Each attested human earns clamp(attempts*25 + win*100). */
export async function creditDuelEarnings(duelId: string, winnerId: string | null): Promise<void> {
  const duel = await storage.getDuel(duelId);
  if (!duel || duel.isBotOpponent) return;
  const participants = await storage.getDuelParticipants(duelId);
  if (participants.length !== 2 || !participants.every(p => p.earnAttested)) return;
  for (const p of participants) {
    if (await storage.isBotUser(p.userId)) continue; // belt-and-suspenders
    const attempts = (await storage.getDuelAnswers(duelId, p.userId)).length;
    const raw = attempts * EARN_PER_ATTEMPT_CB + (p.userId === winnerId ? EARN_PER_WIN_CB : 0);
    if (raw <= 0) continue;
    await db.transaction(async (tx) => {
      // Lock the user row BEFORE reading the rolling-window total so the cap is
      // strict under concurrent finalizes: two of a user's duels settling at once
      // would otherwise both read the same pre-credit total and both credit,
      // overshooting the cap. The lock serializes the read+credit per user.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, p.userId)).for("update");
      const earned = await sumRecentDuelEarn(p.userId, new Date(Date.now() - WINDOW_MS));
      const credit = clampEarn(raw, earned);
      if (credit <= 0) return;
      await applyBeanDelta(tx, { userId: p.userId, amount: credit, reason: "duel_earn", refType: "duel", refId: duelId });
    });
  }
}
