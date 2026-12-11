import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb } from "../helpers/testDb";
import { importAiTrivia } from "../../scripts/import-ai-trivia";
import { createImportGuard } from "../../server/triviaSimilarityPool";

beforeEach(async () => { await resetDb(); });

describe("importAiTrivia", () => {
  it("inserts with source/status/meta and dedups via hash", async () => {
    const batch = { questions: [
      { interest: "Anime", difficulty: "easy", question: "Who is the main character of Naruto?", correctAnswer: "Naruto Uzumaki", wrongAnswers: ["Sasuke","Sakura","Kakashi"], source: "ai:consensus", status: "published", tags: [], meta: { generatedBy: "claude", verdicts: [] } },
      { interest: "Anime", difficulty: "easy", question: "who is the main character of naruto", correctAnswer: "Naruto Uzumaki", wrongAnswers: ["A","B","C"], source: "ai:gpt", status: "pending_review", tags: [], meta: {} },
    ]};
    const res = await importAiTrivia(batch as any);
    expect(res.inserted).toBe(1);
    const stats = await storage.getQuestionStats();
    expect(stats.total).toBe(1);
    const got = await storage.getRandomQuestion("Anime", "easy");
    expect(got?.source).toBe("ai:consensus");
    expect(got?.status).toBe("published");
  });
});

describe("trivia review queue (storage)", () => {
  it("lists pending_review and approve/reject flips status + servability", async () => {
    const q = await storage.createTriviaQuestion({
      interest: "Politics", difficulty: "easy", question: "Who was the first US president?",
      correctAnswer: "George Washington", wrongAnswers: ["Lincoln","Adams","Jefferson"],
      isActive: true, status: "pending_review", source: "ai:consensus",
    } as any);
    const pending = await storage.listTriviaByStatus("pending_review");
    expect(pending.find(p => p.id === q!.id)).toBeTruthy();
    expect(await storage.getRandomQuestion("Politics", "easy")).toBeUndefined(); // not servable while pending
    await storage.setTriviaStatus(q!.id, "published");
    expect((await storage.getRandomQuestion("Politics", "easy"))?.id).toBe(q!.id);
    await storage.setTriviaStatus(q!.id, "rejected");
    expect(await storage.getRandomQuestion("Politics", "easy")).toBeUndefined();
  });
});

describe("reworded copies are not imported (QC of 2026-12-11)", () => {
  const base = { difficulty: "easy", wrongAnswers: ["A", "B", "C"], status: "published", tags: [], meta: {} };
  // The real pool holds thousands of questions, where words like "artist",
  // "painted" or "capital" are common and weigh little. Seed that shape.
  beforeEach(async () => {
    await storage.bulkCreateTriviaQuestions(Array.from({ length: 60 }, (_, i) => ({
      interest: "Filler", difficulty: "easy", question: `Which artist painter painted created city capital sculpted company makes ${i}?`,
      correctAnswer: `x${i}`, wrongAnswers: ["a", "b", "c"], isActive: true, status: "published", source: "test",
    })) as any);
  });

  it("importAiTrivia skips copies of questions already stored and of earlier ones in the batch", async () => {
    await storage.createTriviaQuestion({
      interest: "Art", difficulty: "easy", question: "Which Spanish artist painted 'Guernica'?",
      correctAnswer: "Pablo Picasso", wrongAnswers: ["Dalí", "Miró", "Goya"], isActive: true, status: "published", source: "ai:consensus",
    } as any);
    const res = await importAiTrivia({ questions: [
      { ...base, interest: "Art", question: "Which Spanish painter created \"Guernica\"?", correctAnswer: "Pablo Picasso" },
      { ...base, interest: "Art", question: "Which artist sculpted 'The Thinker'?", correctAnswer: "Auguste Rodin" },
      { ...base, interest: "Art", question: "Which artist sculpted the bronze 'The Thinker'?", correctAnswer: "Auguste Rodin" },
      { ...base, interest: "Food", question: "What type of pasta is rigatoni?", correctAnswer: "Tubular pasta" },
      { ...base, interest: "Food", question: "What type of pasta is cannelloni?", correctAnswer: "Tubular pasta" },
    ] } as any);
    expect(res).toEqual({ inserted: 3, submitted: 5, rewordedCopies: 2 });
    const stats = await storage.getQuestionStats();
    expect(stats.total).toBe(60 + 4);
  });

  it("the importers' guard refuses leftover HTML codes and copies", async () => {
    await storage.createTriviaQuestion({
      interest: "Travel", difficulty: "easy", question: "What is the capital of Australia?",
      correctAnswer: "Canberra", wrongAnswers: ["Sydney", "Melbourne", "Perth"], isActive: true, status: "published", source: "opentdb",
    } as any);
    const acceptable = createImportGuard();
    expect(await acceptable("Travel", "What is the German word for &quot;spoon&quot;?", "Löffel", ["Gabel", "Messer", "Tasse"])).toBe(false);
    expect(await acceptable("Travel", "Which city is the capital of Australia?", "Canberra", ["Sydney", "Melbourne", "Perth"])).toBe(false);
    expect(await acceptable("Travel", "What is the capital of New Zealand?", "Wellington", ["Auckland", "Christchurch", "Hamilton"])).toBe(true);
    expect(await acceptable("Travel", "Which city is the capital of New Zealand?", "Wellington", ["Auckland", "Christchurch", "Hamilton"])).toBe(false);
  });
});
