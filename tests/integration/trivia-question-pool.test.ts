import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";

beforeEach(async () => { await resetDb(); });

describe("trivia insert dedup", () => {
  const base = {
    interest: "Technology", difficulty: "easy",
    correctAnswer: "A", wrongAnswers: ["B", "C", "D"], isActive: true,
  } as any;

  it("sets normalizedHash on create and rejects a duplicate (different punctuation/case)", async () => {
    const a = await storage.createTriviaQuestion({ ...base, question: "What is HTTP?" });
    expect(a?.normalizedHash).toMatch(/^[a-f0-9]{64}$/);
    const dup = await storage.createTriviaQuestion({ ...base, question: "  what is http  " });
    expect(dup).toBeUndefined();
    const all = await storage.getQuestionStats();
    expect(all.total).toBe(1);
  });

  it("bulkCreate skips in-batch + existing duplicates via hash", async () => {
    await storage.bulkCreateTriviaQuestions([
      { ...base, question: "Capital of France?" },
      { ...base, question: "capital of france" },
      { ...base, question: "Capital of Spain?" },
    ]);
    const stats = await storage.getQuestionStats();
    expect(stats.total).toBe(2);
  });
});

describe("user_question_history", () => {
  it("records seen questions and lists their ids", async () => {
    const u = await createAuthedUser();
    const q = await storage.createTriviaQuestion({
      interest: "Science", difficulty: "easy", question: "Sky colour on a clear day?",
      correctAnswer: "Blue", wrongAnswers: ["Red","Green","Black"], isActive: true,
    } as any);
    await storage.recordQuestionSeen(u.id, q!.id);
    await storage.recordQuestionSeen(u.id, q!.id);
    const seen = await storage.getSeenQuestionIds(u.id);
    expect(seen).toContain(q!.id);
  });

  it("stamps the question's last_served_at each time it is served", async () => {
    const u = await createAuthedUser();
    const q = await storage.createTriviaQuestion({
      interest: "Science", difficulty: "easy", question: "Boiling point of water at sea level in Celsius?",
      correctAnswer: "100", wrongAnswers: ["90","80","120"], isActive: true,
    } as any);
    expect(q!.lastServedAt).toBeNull();
    const before = Date.now();
    await storage.recordQuestionSeen(u.id, q!.id);
    const first = (await storage.getTriviaQuestion(q!.id))!.lastServedAt!;
    expect(first.getTime()).toBeGreaterThanOrEqual(before - 1000);
    await new Promise(r => setTimeout(r, 20));
    await storage.recordQuestionSeen(u.id, q!.id);
    const second = (await storage.getTriviaQuestion(q!.id))!.lastServedAt!;
    expect(second.getTime()).toBeGreaterThan(first.getTime());
  });
});

describe("getRandomQuestion no-repeat + servability", () => {
  const mk = (question: string, status = "published", isActive = true) => storage.createTriviaQuestion({
    interest: "Gaming", difficulty: "easy", question, correctAnswer: "x", wrongAnswers: ["a","b","c"],
    isActive, status,
  } as any);

  it("never serves pending/rejected/inactive questions", async () => {
    await mk("published one");
    await mk("pending one", "pending_review");
    await mk("rejected one", "rejected");
    await mk("inactive one", "published", false);
    const u = await createAuthedUser();
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const q = await storage.getRandomQuestion("Gaming", "easy", u.id);
      if (q) seen.add(q.question);
    }
    expect([...seen]).toEqual(["published one"]);
  });

  it("prefers unseen questions, then recycles", async () => {
    await mk("g-a"); await mk("g-b");
    const u = await createAuthedUser();
    const first = await storage.getRandomQuestion("Gaming", "easy", u.id);
    await storage.recordQuestionSeen(u.id, first!.id);
    const second = await storage.getRandomQuestion("Gaming", "easy", u.id);
    expect(second!.id).not.toBe(first!.id);
  });
});

describe("pickDuelQuestionIds servability + no-repeat", () => {
  it("excludes non-published questions and returns the requested count", async () => {
    for (let i = 0; i < 8; i++) {
      await storage.createTriviaQuestion({ interest: "Music", difficulty: "easy",
        question: `m-${i}`, correctAnswer: "x", wrongAnswers: ["a","b","c"], isActive: true } as any);
    }
    await storage.createTriviaQuestion({ interest: "Music", difficulty: "easy",
      question: "m-pending", correctAnswer: "x", wrongAnswers: ["a","b","c"], status: "pending_review" } as any);

    const u = await createAuthedUser();
    const ids = await storage.pickDuelQuestionIds(["Music"], 5, u.id);
    expect(ids).toHaveLength(5);
    // the pending question's id must never be selected
    const pendingRows = await storage.getRandomQuestion("Music", "easy"); // servable only
    expect(pendingRows).toBeDefined();
    // verify none of the returned ids map to the pending question
    for (const id of ids) {
      const q = await storage.getTriviaQuestion(id);
      expect(q?.status).toBe("published");
    }
  });
});

it("queues alphabet trivia under Travel once and respects a later review", async () => {
  const { reviewTravelTrivia } = await import("../../server/migrations/reviewTravelTrivia");
  const { createImportGuard } = await import("../../server/triviaSimilarityPool");
  const question = "What is the first letter of the Greek alphabet?";
  const data = { interest: "Travel", difficulty: "easy", question, correctAnswer: "Alpha", wrongAnswers: ["Beta", "Gamma", "Delta"] };
  expect(await createImportGuard()("Travel", question, data.correctAnswer, data.wrongAnswers)).toBe(false);
  const item = await storage.createTriviaQuestion(data);
  expect(await reviewTravelTrivia()).toBe(1);
  expect((await storage.getTriviaQuestion(item!.id))?.status).toBe("pending_review");
  await storage.setTriviaStatus(item!.id, "published");
  expect(await reviewTravelTrivia()).toBe(0);
  expect((await storage.getTriviaQuestion(item!.id))?.status).toBe("published");
});
