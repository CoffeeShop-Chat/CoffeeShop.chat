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
import { seedSupportFaqs, FAQ_ENTRIES, DELETION_FAQ_QUESTION, DELETION_FAQ_ANSWERS_SHIPPED_BEFORE } from "../../server/seedSupportFaqs";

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
