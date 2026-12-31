import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");

// The Privacy Policy lists what the export file holds. The list and the file
// must say the same thing (server/exportExtras.ts, widened 2026-12-30).

describe("the Privacy Policy on the data export", () => {
  const policy = read("client/public/PRIVACY.md").replace(/\s+/g, " ");

  it("names what the file holds, including what was added", () => {
    for (const part of [
      "your profile and settings",
      "friends and friend requests",
      "the people you ignore or marked as favourites",
      "your duels and Bean ledger",
      "the reports and support requests you sent",
      "the devices registered for notifications (not the push token itself)",
    ]) {
      expect(policy).toContain(part);
    }
  });

  it("says what the file leaves out, and where the app's button is", () => {
    expect(policy).toContain("It does not hold what other people did, such as ratings or reports about you.");
    expect(policy).toContain("In the app: **Settings → Export my data**");
  });

  it("the version it replaced is archived unchanged", () => {
    const archived = read("client/public/legal/archive/PRIVACY-beta-1.3.6_2027-01-01.md");
    expect(archived).toContain("we also email you when a moderator removes one of your posts");
    expect(archived).not.toContain("friends and friend requests");
    expect(read("client/public/legal/archive/index.md")).toContain("/legal/archive/PRIVACY-beta-1.3.6_2027-01-01.md");
  });

  it("the export code returns a block for each thing the policy names", () => {
    const code = read("server/exportExtras.ts");
    for (const key of ["friends,", "ignoredPeople,", "favourites,", "beanLedger,", "reportsYouMade:", "supportRequests:", "notificationDevices:"]) {
      expect(code).toContain(key);
    }
    expect(code).not.toMatch(/fcmToken/);
  });
});

// The help bot said the export holds "everything we hold about your account".
// It never did: what other people did about a person is left out on purpose.
describe("the SupportBot answer on the data export", () => {
  const faqs = read("server/seedSupportFaqs.ts");
  // The entry in FAQ_ENTRIES, not the list of earlier answers above it.
  // The next entry's question also appears above, among the earlier answers: look for it after this entry.
  const start = faqs.indexOf("question: DELETION_FAQ_QUESTION");
  const answer = faqs.slice(start, faqs.indexOf("How do I create an account?", start));

  it("is found in the seed entries", () => {
    expect(answer.length).toBeGreaterThan(200);
  });

  it("no longer promises everything", () => {
    expect(answer).not.toMatch(/everything/i);
  });

  it("names what the file holds and what it leaves out", () => {
    expect(answer).toContain("friends, the people you ignore, duels, Beans, and the reports and support requests you sent");
    expect(answer).toContain("It does not hold what other people did, such as reports about you");
  });

  it("says where the button is on the website and in the app", () => {
    expect(answer).toContain("On the website go to Profile → Settings.");
    expect(answer).toContain("In the app open your Profile and tap the gear");
  });

  it("keeps the answer it replaces on record, so a database that holds it is brought up to date", () => {
    const earlier = faqs.slice(faqs.indexOf("DELETION_FAQ_ANSWERS_SHIPPED_BEFORE: string[]"), faqs.indexOf("export const FAQ_ENTRIES"));
    expect(earlier.match(/downloads everything we hold/g)).toHaveLength(2);
    expect(earlier).toContain("a copy of the reported material is kept for safety review");
  });
});
