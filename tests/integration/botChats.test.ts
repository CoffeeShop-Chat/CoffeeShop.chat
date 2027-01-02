/**
 * The two bots, through the route the app sends with. The app has no live
 * connection at that moment in every test here: a message to a bot used to be
 * saved and then ignored, so a bug report sent then was never filed.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "crypto";
import { createApp } from "../../server/app";
import { storage } from "../../server/storage";
import { botUsers, supportFaqEntries, triviaQuestions } from "@shared/schema";
import { cookie, createAuthedUser, type TestUser } from "../helpers/auth";
import { db, resetDb } from "../helpers/testDb";
import { pool } from "../../server/db";
import { setServerIdentity } from "../../server/serverInfo";
import { getSupportQuestionCounts } from "../../server/supportCounts";
import { FAQ_ANSWERS_SHIPPED_BEFORE, FAQ_ENTRIES, seedSupportFaqs } from "../../server/seedSupportFaqs";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";

let ctx: Awaited<ReturnType<typeof createApp>>;
let user: TestUser;
let bots: Record<"triviabot" | "supportbot", string>;

beforeAll(async () => { ctx = await createApp(); });
beforeEach(async () => {
  await resetDb();
  await db.delete(supportFaqEntries);
  await seedSupportFaqs();
  await seedTriviaQuestionsIfEmpty();
  user = await createAuthedUser();
  await storage.setUserInterests(user.id, ["Science", "Technology"]);
  bots = {} as typeof bots;
  for (const [botType, username] of [["triviabot", "TriviaBot"], ["supportbot", "SupportBot"]] as const) {
    const bot = await createAuthedUser({ username });
    await db.insert(botUsers).values({ id: randomUUID(), userId: bot.id, botType, isActive: true } as any);
    bots[botType] = bot.id;
  }
});

/** Sends one message and returns what the bot said back, in order. */
async function say(bot: keyof typeof bots, content: string): Promise<string[]> {
  const before = (await storage.getConversation(user.id, bots[bot])).length;
  const csrf = await storage.generateCsrfToken(user.id, user.sessionToken);
  await request(ctx.app).post("/api/messages").set("Cookie", cookie(user)).set("X-CSRF-Token", csrf)
    .send({ receiverId: bots[bot], content }).expect(200);
  return (await storage.getConversation(user.id, bots[bot])).slice(before)
    .filter(m => m.senderId === bots[bot]).map(m => m.content);
}

describe("SupportBot", () => {
  it("files a bug report sent while the live connection is down, and says so", async () => {
    const [reply] = await say("supportbot", "report a bug: the send button is greyed out");
    expect(reply).toMatch(/Bug report submitted/);
    const reports = await storage.getAllBugReports();
    expect(reports.map((r: any) => r.description)).toEqual(["the send button is greyed out"]);
  });

  it("files nothing without a description, and asks for one", async () => {
    expect((await say("supportbot", "report bug"))[0]).toMatch(/describe the bug in the same message/);
    expect(await storage.getAllBugReports()).toHaveLength(0);
  });

  it("answers a question about reporting a bug with how to, not with how to report a person", async () => {
    expect((await say("supportbot", "How do I report a bug?"))[0]).toMatch(/report bug: The send button/);
  });

  it("lists the questions of a topic from its own FAQ menu, and answers one of them", async () => {
    const [list] = await say("supportbot", "Technical");
    expect(list).toContain("• The app won't load. What should I do?");
    const [answer] = await say("supportbot", "The app won't load. What should I do?");
    expect(answer).toContain("unless you have linked an email");
  });

  it("replaces the old advice to sign out, and keeps an answer an admin wrote", async () => {
    for (const [question, [old]] of Object.entries(FAQ_ANSWERS_SHIPPED_BEFORE)) {
      const entry = async () => (await storage.getAllFaqEntries()).find(f => f.question === question)!;
      await storage.updateFaqEntry((await entry()).id, { answer: old });
      await seedSupportFaqs();
      expect((await entry()).answer).toBe(FAQ_ENTRIES.find(f => f.question === question)!.answer);
      await storage.updateFaqEntry((await entry()).id, { answer: "Ask a host." });
      await seedSupportFaqs();
      expect((await entry()).answer).toBe("Ask a host.");
    }
  });
});

describe("SupportBot without an answer", () => {
  const NONSENSE = "xyzzy plugh";

  it("says where a person can be reached, when the server names a contact", async () => {
    const [bare] = await say("supportbot", NONSENSE);
    expect(bare).toMatch(/couldn't find an answer/);
    expect(bare).not.toMatch(/reach a person/);

    await setServerIdentity({ name: null, operatorName: null, operatorContact: "help@example.org" }, null);
    const [reply] = await say("supportbot", NONSENSE);
    expect(reply).toMatch(/couldn't find an answer/);
    expect(reply).toContain("• To reach a person: help@example.org");
  });

  it("answers Bengali and Banglish in Bengali, and says so when it has no answer", async () => {
    for (const question of ["ঢাকার লোকাল ফিডে কীভাবে পোস্ট করব?", "GPS chara Dhaka local feed e kivabe post korbo?"]) {
      const [answer] = await say("supportbot", question);
      expect(answer).toBe(FAQ_ENTRIES.find(f => f.question === "কীভাবে লোকাল ফিডে পোস্ট করব?")!.answer);
    }
    expect(await say("supportbot", "কীভাবে রান্না করব?")).toEqual(["এই প্রশ্নের উত্তর আমার জানা নেই। অন্যভাবে লিখে দেখুন।"]);
    await setServerIdentity({ name: null, operatorName: null, operatorContact: "help@example.org" }, null);
    expect(await say("supportbot", "kivabe biryani ranna korbo")).toEqual(["এই প্রশ্নের উত্তর আমার জানা নেই। অন্যভাবে লিখে দেখুন, অথবা help@example.org-এ লিখুন।"]);
    expect(await getSupportQuestionCounts()).toMatchObject({ asked: 4, unanswered: 2 });
  });

  it("counts the questions it was asked and the ones it could not answer, and keeps no text", async () => {
    expect(await getSupportQuestionCounts()).toEqual({ asked: 0, unanswered: 0, since: null });
    await say("supportbot", "How do I reset my password?");
    await say("supportbot", NONSENSE);
    await say("supportbot", "help");
    await say("supportbot", "faq");
    await say("supportbot", "thanks");
    await say("supportbot", "report bug: the send button is greyed out");
    const counts = await getSupportQuestionCounts();
    expect(counts).toMatchObject({ asked: 2, unanswered: 1 });
    expect(counts.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const { rows } = await pool.query("SELECT value FROM server_settings WHERE key = 'supportbot_question_counts'");
    expect(Object.keys(rows[0].value).sort()).toEqual(["asked", "since", "unanswered"]);
    expect(JSON.stringify(rows[0].value)).not.toMatch(/xyzzy|password/);
  });
});

describe("TriviaBot", () => {
  it("starts a game, and does not mark play or restart as wrong answers", async () => {
    expect((await say("triviabot", "play"))[0]).toMatch(/question about/);
    expect((await say("triviabot", "play science"))[0]).toMatch(/already in a game/);
    expect((await storage.getActiveGameSession(user.id))?.totalQuestionsAnswered ?? 0).toBe(0);

    const first = (await storage.getActiveGameSession(user.id))!.id;
    const replies = await say("triviabot", "restart");
    expect(replies[0]).toMatch(/Previous game ended/);
    expect(replies[1]).toMatch(/question about/);
    expect((await storage.getActiveGameSession(user.id))!.id).not.toBe(first);
  });

  it("starts again on restart or play when the game has no open question", async () => {
    // createGameSession worked and loading the first question failed.
    for (const command of ["restart", "play"]) {
      const stuck = await storage.createGameSession(user.id);
      const replies = await say("triviabot", command);
      expect(replies.at(-1), command).toMatch(/question about/);
      const active = (await storage.getActiveGameSession(user.id))!;
      expect(active.id).not.toBe(stuck.id);
      await storage.endGameSession(active.id);
    }
  });

  it("does not use up the question for a message that is not one of the answers", async () => {
    // One known question: among the real ones "5" can be an answer.
    await db.update(triviaQuestions).set({ isActive: false });
    await db.insert(triviaQuestions).values({
      interest: "Science", difficulty: "easy", question: "Which gas do plants take in?",
      correctAnswer: "Carbon dioxide", wrongAnswers: ["Oxygen", "Helium", "Neon"],
    });
    const [asked] = await say("triviabot", "play");
    const options = (text: string) => text.match(/^\d\. .+$/gm);
    const before = (await storage.getActiveGameSession(user.id))!;
    for (const text of ["5", "0", "hint", "what?"]) {
      const replies = await say("triviabot", text);
      expect(replies, text).toHaveLength(2);
      expect(replies[0]).toMatch(/number from 1 to 4/);
      expect(replies[0]).not.toMatch(/answer was|Incorrect/);
      // The same question again, with the same numbers: its buttons work again in every app.
      expect(replies[1]).toContain(asked.split("\n\n")[1]);
      expect(options(replies[1])).toEqual(options(asked));
    }
    const after = (await storage.getActiveGameSession(user.id))!;
    for (const key of ["currentQuestionId", "currentDifficulty", "score", "correctStreak", "totalQuestionsAnswered"] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    const question = (await storage.getTriviaQuestion(after.currentQuestionId!))!;
    const place = after.currentAnswerOrder!.indexOf(question.correctAnswer) + 1;
    expect((await say("triviabot", "০১২৩৪"[place]))[0]).toMatch(/^Correct!/);
    expect((await storage.getActiveGameSession(user.id))?.totalQuestionsAnswered).toBe(1);
  });

  it("still scores an answer", async () => {
    await say("triviabot", "play");
    const replies = await say("triviabot", "1");
    expect(replies).toHaveLength(2);
    expect((await storage.getActiveGameSession(user.id))?.totalQuestionsAnswered).toBe(1);
  });
});
