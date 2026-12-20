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
import { seedSupportFaqs, FAQ_ENTRIES } from "../../server/seedSupportFaqs";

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

  it("answers 'How do I delete my account?' with the deletion FAQ", async () => {
    await seedSupportFaqs();
    const [top] = await storage.searchFaqs("How do I delete my account?");
    expect(top.question).toMatch(/delete/i);
  });
});

it.each([
  ["Someone is underage, what do I do?", /stop chatting/i],
  ["How do ranked duels work?", /verification/i],
])("surfaces the relevant help for %s", async (question, expected) => {
  await seedSupportFaqs();
  expect((await storage.searchFaqs(question))[0].answer).toMatch(expected);
});
