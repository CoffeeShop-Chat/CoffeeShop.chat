import {pauseOverdueReviews} from "./moderatorReviews";
import { sql } from "drizzle-orm";
import { db } from "./db";
import {
  inactivityDeadline,
  warningWindow,
  warningKey,
} from "./inactivityPolicy";
import { applySessionAction } from "./moderatorSuspension";
import { inactivityMailEnabled, sendInactivityWarning } from "./emailService";

const deadline = inactivityDeadline(sql`a`);
const eligible = sql`a.role='moderator' AND a.suspended_at IS NULL`;

// A second worker, a completed sign-in or a restoration can change eligibility
// between discovery and the lock. Recheck the cutoff under the row lock.
export async function suspendInactiveModerators() {
  const due = await db.execute<{ id: string }>(sql`
    SELECT a.id FROM admins a WHERE ${eligible} AND ${deadline} <= statement_timestamp()
    ORDER BY a.id`);
  let suspended = 0;
  for (const candidate of due.rows) {
    const changed = await db.transaction(async (tx) => {
      const {
        rows: [target],
      } = await tx.execute<{ id: string; userId: string }>(sql`
        SELECT a.id,a.user_id AS "userId" FROM admins a
        WHERE a.id=${candidate.id} AND ${eligible} AND ${deadline} <= statement_timestamp()
        FOR UPDATE OF a SKIP LOCKED`);
      if (!target) return false;
      const count = await applySessionAction(tx, target, "suspend");
      await tx.execute(sql`INSERT INTO moderator_inactivity_suspensions (admin_id,suspended_at,deadline,sessions_ended)
        SELECT a.id,a.suspended_at,${deadline},${count} FROM admins a WHERE a.id=${target.id}`);
      return true;
    });
    if (changed) suspended++;
  }
  return suspended;
}

// Send only the most relevant warning when catching up after downtime. Claim
// each account, deadline and warning window once across all server instances.
export async function warnInactiveModerators(
  deliver: typeof sendInactivityWarning
) {
  const claims = await db.execute<{ key: string; id: string }>(sql`
    WITH candidates AS (
      SELECT a.id, ${warningKey} AS key FROM admins a
      WHERE ${eligible} AND ${deadline}>statement_timestamp()
        AND ${deadline}<=statement_timestamp()+${warningWindow}
    ), claimed AS (
      INSERT INTO moderation_deliveries (key)
      SELECT key FROM candidates ORDER BY key
      ON CONFLICT (key) DO UPDATE SET claimed_at=now()
        WHERE moderation_deliveries.sent_at IS NULL AND moderation_deliveries.claimed_at < now()-interval '30 minutes'
      RETURNING key
    ) SELECT c.id,c.key FROM candidates c JOIN claimed USING(key)`);
  let failed = 0;
  for (const claim of claims.rows) {
    const {
      rows: [current],
    } = await db.execute<{ email: string; deadline: Date }>(sql`
      SELECT a.email, ${deadline} AS deadline FROM admins a
      WHERE a.id=${claim.id} AND ${eligible} AND ${deadline} > statement_timestamp()
        AND ${warningKey}=${claim.key}`);
    if (!current) continue;
    try {
      await deliver(current.email, new Date(current.deadline), claim.key);
      await db.execute(
        sql`UPDATE moderation_deliveries SET sent_at=now() WHERE key=${claim.key}`
      );
    } catch {
      failed++;
    }
  }
  if (failed) throw new Error("Some moderator warnings could not be sent");
}

export function startModeratorInactivity() {
  const run = () => {
    void pauseOverdueReviews().catch(() =>
      console.error("[moderation] Overdue access review sweep failed")
    );
    void suspendInactiveModerators().catch(() =>
      console.error("[moderation] Inactivity suspension sweep failed")
    );
    if (inactivityMailEnabled())
      void warnInactiveModerators(sendInactivityWarning).catch(() =>
        console.error("[moderation] Inactivity warning failed, will retry")
      );
  };
  run();
  setInterval(run, 3600_000).unref();
}
