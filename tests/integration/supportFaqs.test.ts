/**
 * SupportBot FAQs: new seed entries must reach a database that already has
 * FAQs (the old seeder only filled an empty table, so production never got
 * new answers), and "How do I delete my account?" must find the right one —
 * it used to answer with the "link an email" text (walkthrough 2026-12-17).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { supportFaqEntries } from "@shared/schema";
import { storage } from "../../server/storage";
import { seedSupportFaqs, FAQ_ENTRIES, DELETION_FAQ_QUESTION, DELETION_FAQ_ANSWERS_SHIPPED_BEFORE, FAQ_ANSWERS_SHIPPED_BEFORE } from "../../server/seedSupportFaqs";
import { rankFaqs } from "../../server/supportSearch";
import { FAQ_TOPICS, parseSupportCommand } from "../../server/botCommands";
import type { SupportFaqEntry } from "@shared/schema";

beforeEach(async () => {
  await resetDb();
  await db.delete(supportFaqEntries);
});

describe("seedSupportFaqs", () => {
  it("adds entries missing from a table that already has some, without duplicates", async () => {
    await storage.createFaqEntry(FAQ_ENTRIES[0]);
    await seedSupportFaqs();
    await seedSupportFaqs();
    const rows = await storage.getAllFaqEntries();
    expect(rows.length).toBe(FAQ_ENTRIES.length);
  });

  it("leaves an entry an admin switched off switched off", async () => {
    const created = await storage.createFaqEntry(FAQ_ENTRIES[0]);
    await storage.updateFaqEntry(created.id, { isActive: false });
    await seedSupportFaqs();
    const row = (await storage.getAllFaqEntries()).find((r) => r.question === FAQ_ENTRIES[0].question);
    expect(row?.isActive).toBe(false);
    expect(await storage.searchFaqs('delete')).not.toContainEqual(row);
    expect(await storage.getFaqsByCategory(created.category)).not.toContainEqual(row);
  });

  it("ignores filler words and finds email linking with punctuation", async () => {
    await seedSupportFaqs();
    expect(await storage.searchFaqs("How do I?")).toEqual([]);
    const [top] = await storage.searchFaqs("How do I link my email?");
    expect(top.question).toMatch(/link my email/i);
  });

  // The seeder only adds questions that are missing, so a changed stock answer
  // never reached a database that already had the question. The deletion
  // answer gained a sentence on 2026-12-29 (reported material is kept).
  describe("the deletion answer on a database that already has it", () => {
    const deletion = FAQ_ENTRIES.find((f) => f.question === DELETION_FAQ_QUESTION)!;
    // The answer production held on 2026-12-29, before the sentence was added.
    const SHIPPED_BEFORE = DELETION_FAQ_ANSWERS_SHIPPED_BEFORE[0];
    const stored = async () => (await storage.getAllFaqEntries()).find((r) => r.question === deletion.question);

    it("has on record the answer production held, which said nothing about reported material", () => {
      expect(SHIPPED_BEFORE).toMatch(/^Go to Profile → Settings\. "Export my data"/);
      expect(SHIPPED_BEFORE).not.toMatch(/reported/);
      expect(SHIPPED_BEFORE).not.toBe(deletion.answer);
    });

    it("replaces every stock answer shipped before with the current one", async () => {
      for (const earlier of DELETION_FAQ_ANSWERS_SHIPPED_BEFORE) {
        await db.delete(supportFaqEntries);
        await storage.createFaqEntry({ ...deletion, answer: earlier });
        await seedSupportFaqs();
        expect((await stored())?.answer).toBe(deletion.answer);
      }
      expect(deletion.answer).toMatch(/reported material is kept for safety review/);
    });

    it("keeps an answer an admin has rewritten", async () => {
      await storage.createFaqEntry({ ...deletion, answer: "Ask a host at the counter." });
      await seedSupportFaqs();
      expect((await stored())?.answer).toBe("Ask a host at the counter.");
    });

    it("leaves the old answer alone when an admin has switched the entry off", async () => {
      const created = await storage.createFaqEntry({ ...deletion, answer: SHIPPED_BEFORE });
      await storage.updateFaqEntry(created.id, { isActive: false });
      await seedSupportFaqs();
      expect((await stored())?.answer).toBe(SHIPPED_BEFORE);
      expect((await stored())?.isActive).toBe(false);
    });
  });

  // Five stock answers were corrected against the code when the set grew to
  // 43. Production held the old texts, so each must be replaced there, and the
  // keywords must come along: "invite code" found nothing before.
  it("brings every corrected stock answer, with its keywords, to a database that holds an old one", async () => {
    expect(Object.keys(FAQ_ANSWERS_SHIPPED_BEFORE)).toHaveLength(7);
    for (const [question, earlier] of Object.entries(FAQ_ANSWERS_SHIPPED_BEFORE)) {
      const current = FAQ_ENTRIES.find((f) => f.question === question)!;
      expect(current, question).toBeDefined();
      for (const answer of earlier) {
        expect(answer).not.toBe(current.answer);
        await db.delete(supportFaqEntries);
        await storage.createFaqEntry({ ...current, answer, keywords: ["old"] });
        await seedSupportFaqs();
        const row = (await storage.getAllFaqEntries()).find((r) => r.question === question)!;
        expect(row.answer).toBe(current.answer);
        expect(row.keywords).toEqual(current.keywords);
      }
    }
  });

  it("keeps the keywords of an answer an admin has rewritten", async () => {
    const [question] = Object.keys(FAQ_ANSWERS_SHIPPED_BEFORE);
    const current = FAQ_ENTRIES.find((f) => f.question === question)!;
    await storage.createFaqEntry({ ...current, answer: "Ask a host at the counter.", keywords: ["counter"] });
    await seedSupportFaqs();
    const row = (await storage.getAllFaqEntries()).find((r) => r.question === question)!;
    expect(row.answer).toBe("Ask a host at the counter.");
    expect(row.keywords).toEqual(["counter"]);
  });

  it("answers 'How do I delete my account?' with the deletion FAQ", async () => {
    await seedSupportFaqs();
    const [top] = await storage.searchFaqs("How do I delete my account?");
    expect(top.question).toMatch(/delete/i);
  });
});

it.each([
  ["Someone is underage, what do I do?", /stop chatting/i],
  ["How do ranked duels work?", /verification/i],
  ["How do I change my city?", /10 times per hour/i],
  ["Why can’t I post?", /3 posts/i],
  ["What is my post limit?", /3 posts/i],
  ["How do I like a post?", /heart/i],
  ["My session expired", /draft/i],
  ["How do I link my email?", /password/i],
])("surfaces the relevant help for %s", async (question, expected) => {
  await seedSupportFaqs();
  expect((await storage.searchFaqs(question))[0].answer).toMatch(expected);
});

// The whole stock set, without a database: what a person types must find the
// answer written for it, and a new answer must not take over an old one's
// questions.
describe("the stock answers as a set", () => {
  const all = FAQ_ENTRIES.map((faq, index) => ({ ...faq, id: String(index) })) as unknown as SupportFaqEntry[];
  const top = (query: string) => rankFaqs(query, all)[0]?.question;

  it("has 43 answers, each under a topic of the FAQ menu, with keywords and a readable length", () => {
    expect(all).toHaveLength(43);
    expect(new Set(all.map((faq) => faq.question)).size).toBe(43);
    for (const faq of all) {
      expect(FAQ_TOPICS as readonly string[], faq.question).toContain(faq.category);
      expect(faq.keywords.length, faq.question).toBeGreaterThan(0);
      expect(faq.answer.length, faq.question).toBeLessThanOrEqual(900);
    }
  });

  it.each(FAQ_ENTRIES.map((faq) => faq.question))("finds its own answer when its question is typed: %s", (question) => {
    expect(parseSupportCommand(question).kind).toBe("question");
    expect(top(question)).toBe(question);
  });

  it.each([
    // the 23 added answers, in words people use
    ["what happens if i sign out", "What happens if I sign out?"],
    ["log out", "What happens if I sign out?"],
    ["i got a new phone", "How do I get my account back on a new phone or browser?"],
    ["i lost my account", "How do I get my account back on a new phone or browser?"],
    ["how do i sign in", "How do I get my account back on a new phone or browser?"],
    ["i didn't get the verification email", "Why didn’t I get the email?"],
    ["what limits does a new account have", "What limits does a new account have?"],
    ["why was i banned", "Why is my account limited or banned, and how do I appeal?"],
    ["how do i appeal", "Why is my account limited or banned, and how do I appeal?"],
    ["what happens after i report someone", "What happens after I report someone?"],
    ["someone is threatening me", "What should I do if someone threatens me?"],
    ["how old do you have to be", "How old do I have to be to use CoffeeShop?"],
    ["how do duels work", "How do duels work?"],
    ["how do i play a duel", "How do duels work?"],
    ["how do i add a friend", "How do I add a friend?"],
    ["triviabot commands", "What can I type to TriviaBot?"],
    ["can i send photos", "Can I send photos, links or voice messages?"],
    ["can i send a link", "Can I send photos, links or voice messages?"],
    ["how do badges work", "How do trivia badges work?"],
    ["how do i delete a chat", "How do I delete a chat?"],
    ["how do ratings work", "How do ratings work?"],
    ["what is ghost mode", "What are Pro and Ghost Mode?"],
    ["who can message me", "Who can message me?"],
    ["can others see when i am online", "Can others see when I’m online?"],
    ["can people see my location", "Can people see my exact location?"],
    ["turn off notifications", "How do I turn notifications on or off?"],
    ["i want to talk to a human", "How do I contact a person?"],
    ["is it free", "Is CoffeeShop free, and who runs it?"],
    ["use a different server", "What does “Use a different server” mean?"],
    // answers that were there before keep their questions
    ["how do i sign up", "How do I create an account?"],
    ["how do i create a new account", "How do I create an account?"],
    ["where do i get an invite code", "How do I create an account?"],
    ["How do I delete my account?", "How do I delete my account or download my data?"],
    ["delete", "How do I delete my account or download my data?"],
    ["How do ranked duels work?", "How do ranked trivia duels and Beans work?"],
    ["How do I play trivia with TriviaBot?", "How do I play trivia with TriviaBot?"],
    ["under 18", "What should I do if someone is underage or a conversation is paused?"],
    ["how do i report someone", "How do I ignore or report a user?"],
    ["I can't send messages", "I can't send messages. Help!"],
    ["how does location work", "How does location-based matching work?"],
    ["How do I change my city?", "Why can’t I change my city?"],
    ["How do I reset my password?", "How do I reset my password?"],
    ["should i restart the app", "The app won't load. What should I do?"],
    ["server error", "The app won't load. What should I do?"],
  ])("answers %s with %s", (asked, question) => {
    expect(top(asked)).toBe(question);
  });

  // Facts the answers quote. A changed default must fail here, so the answer
  // is changed in the same breath.
  it("quotes the duel, badge and new-account numbers the code uses", async () => {
    const answer = (question: string) => all.find((faq) => faq.question === question)!.answer;
    const duel = await import("../../server/duelConfig");
    expect([duel.DUEL_QUESTION_COUNT, duel.DUEL_QUESTION_TIMER_MS, duel.DUEL_BASE_POINTS, duel.DUEL_SPEED_BONUS, duel.DUEL_FULL_BONUS_MS, duel.DUEL_TURN_WINDOW_MS])
      .toEqual([7, 15_000, 100, 25, 3_000, 24 * 3_600_000]);
    expect(answer("How do duels work?")).toMatch(/same 7 questions, with 15 seconds.*100 points plus up to 25.*first 3 seconds.*within 24 hours/);
    const badge = await import("../../server/badgeConfig");
    expect([badge.BADGE_MIN_ANSWERS, badge.BADGE_MIN_ACCURACY, badge.BADGE_ACTIVE_WINDOW_DAYS]).toEqual([100, 0.8, 30]);
    expect(answer("How do trivia badges work?")).toMatch(/100 answers.*80%.*last 30 days/);
    const fresh = await import("../../server/newAccount");
    expect([fresh.newAccountHours(), fresh.newAccountMaxNewContactsPerDay(), fresh.maxNewContactsPerDay(), fresh.NEW_ACCOUNT_POSTS_PER_15_MIN])
      .toEqual([24, 10, 40, 3]);
    expect(answer("What limits does a new account have?")).toMatch(/first 24 hours.*up to 10 new conversations.*3 posts every 15 minutes.*up to 40 new conversations/);
    const friends = await import("../../server/friendRoutes");
    expect(friends.ANON_FRIENDS_CAP).toBe(20);
    expect(answer("How do I add a friend?")).toMatch(/up to 20 friends; with one, up to 500/);
  });
});

it.each(["i", "my", "How do I", "postage", "unrelated words"])("declines a weak match for %s", async query => {
  await seedSupportFaqs();
  expect(await storage.searchFaqs(query)).toEqual([]);
});

it("shows only active FAQ content to signed-in users", async () => {
  const { createApp } = await import("../../server/app");
  const { createAuthedUser, cookie } = await import("../helpers/auth");
  const { default: request } = await import("supertest");
  const { app } = await createApp();
  const me = await createAuthedUser();
  await storage.createFaqEntry(FAQ_ENTRIES[0]);
  await storage.createFaqEntry({ ...FAQ_ENTRIES[1], isActive: false });
  await request(app).get("/api/support").expect(401);
  const { body } = await request(app).get("/api/support").set("Cookie", cookie(me)).expect(200);
  expect(body.faqs).toEqual([{ question: FAQ_ENTRIES[0].question, answer: FAQ_ENTRIES[0].answer }]);
});
