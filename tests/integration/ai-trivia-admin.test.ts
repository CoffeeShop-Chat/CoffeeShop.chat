import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb } from "../helpers/testDb";
import { importAiTrivia } from "../../scripts/import-ai-trivia";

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
