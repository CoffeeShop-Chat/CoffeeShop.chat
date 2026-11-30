import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";
import { createDuel } from "../../server/duelEngine";
import { DUEL_QUESTION_COUNT } from "../../server/duelConfig";

beforeEach(async () => { await resetDb(); });

// Seed a thin custom category (fewer than DUEL_QUESTION_COUNT questions) plus a
// large pool of OTHER-category questions that the backfill could leak in.
async function seedThinCategoryAndNoise(thinCount: number) {
  for (let i = 0; i < thinCount; i++) {
    await storage.createTriviaQuestion({
      interest: "QA_TINY", difficulty: "easy",
      question: `Tiny category question ${i}?`, correctAnswer: `c${i}`,
      wrongAnswers: ["w1", "w2", "w3"], status: "published", isActive: true,
    } as any);
  }
  for (let i = 0; i < 30; i++) {
    await storage.createTriviaQuestion({
      interest: "Science", difficulty: "easy",
      question: `Science noise question ${i}?`, correctAnswer: `c${i}`,
      wrongAnswers: ["w1", "w2", "w3"], status: "published", isActive: true,
    } as any);
  }
}

describe("duel category purity", () => {
  it("never includes off-category questions in a category-restricted duel", async () => {
    await seedThinCategoryAndNoise(2); // only 2 in QA_TINY, far below the 5 needed
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();

    // With only 2 in-category questions, a strict category duel cannot be filled
    // and must fail rather than silently mixing in Science questions.
    await expect(createDuel({
      challengerId: challenger.id, opponentId: opponent.id,
      category: "QA_TINY", isBotOpponent: false,
    })).rejects.toThrow(/not enough/i);
  });

  it("fills a category duel purely from that category when it has enough", async () => {
    // 8 in QA_TINY (≥5) plus Science noise. The duel must use ONLY QA_TINY.
    await seedThinCategoryAndNoise(8);
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    const duel = await createDuel({
      challengerId: challenger.id, opponentId: opponent.id,
      category: "QA_TINY", isBotOpponent: false,
    });
    expect(duel.questionIds).toHaveLength(DUEL_QUESTION_COUNT);
    for (const qid of duel.questionIds) {
      const q = await storage.getTriviaQuestion(qid);
      expect(q?.interest).toBe("QA_TINY");
    }
  });

  it("interest-based matchmaking (no explicit category) may still backfill for resilience", async () => {
    // A user whose only interest is a thin category should still get a startable
    // duel — interest-based selection keeps the global backfill.
    await seedThinCategoryAndNoise(2);
    const challenger = await createAuthedUser();
    await storage.setUserInterests(challenger.id, ["QA_TINY"]);
    const opponent = await createAuthedUser();
    const duel = await createDuel({
      challengerId: challenger.id, opponentId: opponent.id,
      category: null, isBotOpponent: false,
    });
    expect(duel.questionIds).toHaveLength(DUEL_QUESTION_COUNT);
  });
});
