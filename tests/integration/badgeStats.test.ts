import { describe, it, expect, beforeEach } from "vitest";
import { storage, storage as s } from "../../server/storage";
import { resetDb, db } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { duels, userCategoryStats } from "@shared/schema";
import { eq } from "drizzle-orm";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel, revealNextQuestion, submitAnswer, expireStaleDuels } from "../../server/duelEngine";
import { DUEL_QUESTION_COUNT } from "../../server/duelConfig";
import { backfillCategoryStats } from "../../server/migrations/backfillCategoryStats";

beforeEach(async () => { await resetDb(); });

describe("upsertUserCategoryStats", () => {
  it("inserts a new row then increments it on conflict", async () => {
    const u = await createAuthedUser();
    await storage.upsertUserCategoryStats([{ userId: u.id, interest: "Science", answers: 5, correct: 4 }]);
    await storage.upsertUserCategoryStats([{ userId: u.id, interest: "Science", answers: 3, correct: 3 }]);
    const rows = await storage.getUserCategoryStats(u.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].answerCount).toBe(8);
    expect(rows[0].correctCount).toBe(7);
    expect(rows[0].duelsPlayed).toBe(2);
    expect(rows[0].lastQualifyingDuelAt).toBeInstanceOf(Date);
  });

  it("keeps interests separate and no-ops on an empty delta list", async () => {
    const u = await createAuthedUser();
    await storage.upsertUserCategoryStats([]);
    await storage.upsertUserCategoryStats([
      { userId: u.id, interest: "Science", answers: 2, correct: 1 },
      { userId: u.id, interest: "Movies", answers: 3, correct: 3 },
    ]);
    const rows = await storage.getUserCategoryStats(u.id);
    expect(rows).toHaveLength(2);
  });
});

describe("getCategoryStatsForUsers", () => {
  it("returns rows for the requested users with isRegistered joined", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    await storage.upsertUserCategoryStats([{ userId: a.id, interest: "Art", answers: 1, correct: 1 }]);
    await storage.upsertUserCategoryStats([{ userId: b.id, interest: "Art", answers: 1, correct: 0 }]);
    const rows = await storage.getCategoryStatsForUsers([a.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(a.id);
    expect(rows[0].isRegistered).toBe(false);
    expect(await storage.getCategoryStatsForUsers([])).toEqual([]);
  });
});

async function playFullRun(duelId: string, userId: string, answerCorrectly: boolean) {
  while (true) {
    const q = await revealNextQuestion(duelId, userId);
    if (!q) break;
    const full = await s.getTriviaQuestion(q.questionId);
    await submitAnswer(duelId, userId, q.questionId, answerCorrectly ? full!.correctAnswer : "wrong-xyz");
  }
}

describe("category stats write path", () => {
  beforeEach(async () => { await seedTriviaQuestionsIfEmpty(); });

  it("a completed human duel writes per-interest aggregates for both players", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);

    for (const [uid, expectCorrect] of [[a.id, DUEL_QUESTION_COUNT], [b.id, 0]] as const) {
      const rows = await s.getUserCategoryStats(uid);
      const answers = rows.reduce((n, r) => n + r.answerCount, 0);
      const correct = rows.reduce((n, r) => n + r.correctCount, 0);
      expect(answers).toBe(DUEL_QUESTION_COUNT);
      expect(correct).toBe(expectCorrect);
      for (const r of rows) expect(r.duelsPlayed).toBe(1);
    }
  });

  it("a bot duel writes nothing", async () => {
    const a = await createAuthedUser();
    const bot = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: bot.id, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, bot.id, true);
    expect(await s.getUserCategoryStats(a.id)).toEqual([]);
    expect(await s.getUserCategoryStats(bot.id)).toEqual([]);
  });

  it("forfeit expiry counts only the finisher's answers", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    // b never plays; force expiry
    await db.update(duels).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(duels.id, duel.id));
    const n = await expireStaleDuels();
    expect(n).toBe(1);
    const aRows = await s.getUserCategoryStats(a.id);
    expect(aRows.reduce((x, r) => x + r.answerCount, 0)).toBe(DUEL_QUESTION_COUNT);
    expect(await s.getUserCategoryStats(b.id)).toEqual([]);
  });
});

describe("backfillCategoryStats", () => {
  beforeEach(async () => { await seedTriviaQuestionsIfEmpty(); });

  it("backfills historical completed human duels, once, idempotently", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, b.id, false);
    // Simulate a pre-badge-era DB: wipe the live-written aggregates.
    await db.delete(userCategoryStats);

    await backfillCategoryStats();
    const aRows = await s.getUserCategoryStats(a.id);
    expect(aRows.reduce((x, r) => x + r.answerCount, 0)).toBe(DUEL_QUESTION_COUNT);
    expect(aRows[0].lastQualifyingDuelAt).toBeInstanceOf(Date);

    // Second run must not double anything (non-empty table → no-op).
    await backfillCategoryStats();
    const again = await s.getUserCategoryStats(a.id);
    expect(again.reduce((x, r) => x + r.answerCount, 0)).toBe(DUEL_QUESTION_COUNT);
  });

  it("ignores bot duels in the backfill", async () => {
    const a = await createAuthedUser();
    const bot = await createAuthedUser();
    const duel = await createDuel({ challengerId: a.id, opponentId: bot.id, category: null, isBotOpponent: true });
    await playFullRun(duel.id, a.id, true);
    await playFullRun(duel.id, bot.id, true);
    await db.delete(userCategoryStats);
    await backfillCategoryStats();
    expect(await s.getUserCategoryStats(a.id)).toEqual([]);
  });
});
