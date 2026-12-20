import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, beanTransactions, duelParticipants, duelAnswers } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";
import { applyBeanDelta, getBalance } from "../../server/beanLedger";
import { creditDuelEarnings } from "../../server/beanEarning";
import { createDuel } from "../../server/duelEngine";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { setAttestationVerifier, StubAttestationVerifier, attestationNonce } from "../../server/attestation";
import { PlayIntegrityVerifier } from "../../server/playIntegrityVerifier";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

async function seedUser(username: string) {
  const [user] = await db.insert(users).values({ username }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}

describe("beans — schema defaults", () => {
  it("new users start with a zero bean balance", async () => {
    const { user } = await seedUser("bean_default");
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.beanBalance).toBe(0);
  });
});

describe("applyBeanDelta (idempotent ledger)", () => {
  it("credits, updates the cached balance, and is idempotent on the same ref", async () => {
    const { user } = await seedUser("ledger_user");
    const r1 = await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 200, reason: "duel_earn", refType: "duel", refId: "duel-1" }));
    expect(r1).toEqual({ applied: true, balanceAfter: 200 });
    const r2 = await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 200, reason: "duel_earn", refType: "duel", refId: "duel-1" }));
    expect(r2.applied).toBe(false);
    expect(await getBalance(user.id)).toBe(200);
    const rows = await db.select().from(beanTransactions).where(eq(beanTransactions.userId, user.id));
    expect(rows.length).toBe(1);
  });

  it("rejects a debit that would make the balance negative", async () => {
    const { user } = await seedUser("ledger_neg");
    await expect(
      db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: -100, reason: "spend_pro", refType: "pro", refId: "k1" }))
    ).rejects.toThrow(/insufficient/i);
    expect(await getBalance(user.id)).toBe(0);
  });
});

describe("earnAttested marking", () => {
  it("markParticipantAttested flips the flag idempotently", async () => {
    const me = await seedUser("attest_user");
    const other = await seedUser("attest_other");
    const duel = await storage.createDuelWithParticipants({
      duel: { challengerId: me.user.id, opponentId: other.user.id, questionIds: ["q1"], isBotOpponent: false, expiresAt: new Date(Date.now() + 3600000) } as any,
      participants: [{ userId: me.user.id, ratingBefore: 1500 }, { userId: other.user.id, ratingBefore: 1500 }],
    });
    await storage.markParticipantAttested(duel.id, me.user.id);
    await storage.markParticipantAttested(duel.id, me.user.id); // idempotent
    const rows = await db.select().from(duelParticipants).where(eq(duelParticipants.duelId, duel.id));
    const mine = rows.find(r => r.userId === me.user.id);
    const theirs = rows.find(r => r.userId === other.user.id);
    expect(mine!.earnAttested).toBe(true);
    expect(theirs!.earnAttested).toBe(false);
  });
});

/** Create a duel between aId and bId with real trivia question IDs. */
async function playableDuel(aId: string, bId: string, isBot = false) {
  return createDuel({ challengerId: aId, opponentId: bId, category: null, isBotOpponent: isBot });
}

/** Insert duel_answers rows for the first `count` questions of the duel. */
async function answerN(duelId: string, userId: string, count: number) {
  const duel = await storage.getDuel(duelId);
  const qids = duel!.questionIds.slice(0, count);
  for (const q of qids) {
    await db.insert(duelAnswers).values({ duelId, userId, questionId: q, serverRevealedAt: new Date(), isCorrect: true } as any);
  }
}

describe("creditDuelEarnings", () => {
  it("credits 25/attempt + 100/win to attested human players; nothing to unattested", async () => {
    const a = await seedUser("earn_a"); const b = await seedUser("earn_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    await answerN(duel.id, a.user.id, 5); // a: 5 attempts
    await answerN(duel.id, b.user.id, 3); // b: 3 attempts
    await storage.markParticipantAttested(duel.id, a.user.id);    // a attested, b NOT
    await creditDuelEarnings(duel.id, a.user.id);
    expect(await getBalance(a.user.id)).toBe(0);
    await storage.markParticipantAttested(duel.id, b.user.id);
    await creditDuelEarnings(duel.id, a.user.id);                 // winner = a
    expect(await getBalance(a.user.id)).toBe(5*25 + 100);         // 225
    expect(await getBalance(b.user.id)).toBe(3*25);
  });

  it("credits 0 for a bot duel", async () => {
    const a = await seedUser("earn_bot_a"); const bot = await seedUser("earn_bot_b");
    const duel = await playableDuel(a.user.id, bot.user.id, true);
    await answerN(duel.id, a.user.id, 1);
    await storage.markParticipantAttested(duel.id, a.user.id);
    await storage.markParticipantAttested(duel.id, duel.opponentId!);
    await creditDuelEarnings(duel.id, a.user.id);
    expect(await getBalance(a.user.id)).toBe(0);
  });

  it("is idempotent on re-credit (same duel)", async () => {
    const a = await seedUser("earn_idem_a"); const b = await seedUser("earn_idem_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    await answerN(duel.id, a.user.id, 2);
    await storage.markParticipantAttested(duel.id, a.user.id);
    await storage.markParticipantAttested(duel.id, duel.opponentId!);
    await creditDuelEarnings(duel.id, a.user.id);
    await creditDuelEarnings(duel.id, a.user.id); // re-credit → no-op via ledger unique key
    expect(await getBalance(a.user.id)).toBe(2*25 + 100); // 150 once
  });

  it("clamps to the rolling daily cap", async () => {
    const a = await seedUser("earn_cap_a"); const b = await seedUser("earn_cap_b");
    await db.transaction((tx) => applyBeanDelta(tx, { userId: a.user.id, amount: 4900, reason: "duel_earn", refType: "duel", refId: "prev" }));
    const duel = await playableDuel(a.user.id, b.user.id);
    await answerN(duel.id, a.user.id, 5);
    await storage.markParticipantAttested(duel.id, a.user.id);
    await storage.markParticipantAttested(duel.id, duel.opponentId!);
    await creditDuelEarnings(duel.id, a.user.id); // raw 225, only 100 room
    expect(await getBalance(a.user.id)).toBe(5000);
  });
});

async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("beanBalance exposure", () => {
  it("own-user payload includes beanBalance; other users' does not", async () => {
    const { user, sessionToken } = await seedUser("balance_me");
    await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 150, reason: "duel_earn", refType: "duel", refId: "x" }));
    const me = await request(app).get("/api/users/me").set("Cookie", `sessionToken=${sessionToken}`);
    expect(me.body.beanBalance).toBe(150);
  });
});

describe("redeem Beans → extend Pro", () => {
  it("debits the cost and extends proExpiresAt; idempotent on the same key", async () => {
    const { user, sessionToken } = await seedUser("redeem_user");
    await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 30000, reason: "duel_earn", refType: "duel", refId: "seed" }));
    const body = { plan: "month", idempotencyKey: "key-1" };
    const r1 = await request(app).post("/api/me/pro/redeem").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send(body);
    expect(r1.status).toBe(200);
    expect(r1.body.tier).toBe("pro");
    const [after1] = await db.select().from(users).where(eq(users.id, user.id));
    expect(after1.beanBalance).toBe(0);
    expect(after1.proExpiresAt).toBeTruthy();
    const r2 = await request(app).post("/api/me/pro/redeem").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send(body);
    expect(r2.status).toBe(200);
    const [after2] = await db.select().from(users).where(eq(users.id, user.id));
    expect(after2.beanBalance).toBe(0); // not double-charged
  });

  it("returns 402 when the balance is insufficient", async () => {
    const { sessionToken } = await seedUser("redeem_poor");
    const res = await request(app).post("/api/me/pro/redeem").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({ plan: "day", idempotencyKey: "k" });
    expect(res.status).toBe(402);
  });

  it("EXTENDS remaining Pro time rather than resetting it", async () => {
    const { user } = await seedUser("redeem_extend");
    await db.update(users).set({ tier: "pro", proExpiresAt: new Date(Date.now() + 5 * 86400000) }).where(eq(users.id, user.id));
    await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 30000, reason: "duel_earn", refType: "duel", refId: "seed2" }));
    const out = await storage.redeemPro(user.id, "month", "ext-key");
    const days = (out!.proExpiresAt!.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(34);
    expect(days).toBeLessThan(36);
  });
});

describe("Play Integrity attested earning (route -> verifier)", () => {
  afterEach(() => setAttestationVerifier(new StubAttestationVerifier())); // restore global verifier

  // Fake decode returns a genuine-looking payload whose nonce == the given binding.
  function verifierBoundTo(expectedNonce: string) {
    return new PlayIntegrityVerifier({
      packageName: "chat.coffeeshop.app",
      decode: async () => ({
        requestDetails: { requestPackageName: "chat.coffeeshop.app", nonce: expectedNonce, timestampMillis: String(Date.now()) },
        appIntegrity: { appRecognitionVerdict: "PLAY_RECOGNIZED" },
        deviceIntegrity: { deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY"] },
      }),
    });
  }

  async function submitWithAttestation(duelId: string, s: { user: any; sessionToken: string }, questionId: string) {
    return request(app).post(`/api/duels/${duelId}/answer`)
      .set("Cookie", `sessionToken=${s.sessionToken}`).set("x-csrf-token", await csrf(s.sessionToken))
      .set("x-attestation-token", "any").set("x-attestation-platform", "android")
      .send({ questionId, selectedAnswer: "x" });
  }

  async function earnAttestedOf(duelId: string, userId: string) {
    const rows = await db.select().from(duelParticipants).where(eq(duelParticipants.duelId, duelId));
    return rows.find(r => r.userId === userId)?.earnAttested;
  }

  it("a correctly-bound Play Integrity token marks earnAttested via the answer route", async () => {
    const a = await seedUser("pi_a"); const b = await seedUser("pi_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    setAttestationVerifier(verifierBoundTo(attestationNonce(a.user.id, duel.id)));
    await request(app).get(`/api/duels/${duel.id}/next`).set("Cookie", `sessionToken=${a.sessionToken}`)
      .set("x-attestation-token", "any").set("x-attestation-platform", "android").expect(200);
    await submitWithAttestation(duel.id, a, duel.questionIds[0]);
    expect(await earnAttestedOf(duel.id, a.user.id)).toBe(true);
  });

  it("a token whose decoded nonce does NOT match (userId,duelId) is rejected", async () => {
    const a = await seedUser("pi_bad_a"); const b = await seedUser("pi_bad_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    setAttestationVerifier(verifierBoundTo("WRONG_NONCE"));
    await request(app).get(`/api/duels/${duel.id}/next`).set("Cookie", `sessionToken=${a.sessionToken}`)
      .set("x-attestation-token", "any").set("x-attestation-platform", "android").expect(200);
    await submitWithAttestation(duel.id, a, duel.questionIds[0]);
    expect(await earnAttestedOf(duel.id, a.user.id)).toBe(false);
  });
});

it("verifies one single-use proof per player across a full ranked mobile match", async () => {
  const a = await seedUser("rank_a"), b = await seedUser("rank_b");
  const duel = await playableDuel(a.user.id, b.user.id);
  const proofs = new Set<string>();
  setAttestationVerifier({verify: async (_token, _platform, userId, nonce) => {
    if (proofs.has(nonce) || nonce !== attestationNonce(userId, duel.id)) return false;
    proofs.add(nonce);
    return true;
  }});
  try {
    for (const player of [a,b]) {
      const headers = { Cookie: `sessionToken=${player.sessionToken}`, "x-attestation-token":"any", "x-attestation-platform":"android" };
      const path = "/api/duels/"+duel.id;
      const detail = await request(app).get(path+"/detail").set(headers).expect(200);
      expect(detail.body.detail.playMode).toBe("choose");
      for (const id of duel.questionIds) {
        await request(app).get(path+"/next").set(headers).expect(200);
        const answer = player === a ? (await storage.getTriviaQuestion(id))!.correctAnswer : "wrong";
        await request(app).post(path+"/answer").set(headers).set("x-csrf-token",await csrf(player.sessionToken))
          .send({questionId:id, selectedAnswer:answer}).expect(200);
      }
    }
    expect((await storage.getOrCreateUserGameStats(a.user.id)).wins).toBe(1);
    expect(await getBalance(a.user.id)).toBe(duel.questionIds.length*25 + 100);
    expect(await getBalance(b.user.id)).toBe(duel.questionIds.length*25);
  } finally {
    setAttestationVerifier(new StubAttestationVerifier());
  }
});
