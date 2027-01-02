import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// What the website says about what is kept must match what is kept
// (client/public/PRIVACY.md, section 6). On 2026-12-26 the About page said
// there is "no record of the conversation" although chats are stored, and the
// delete-account dialog promised everything gone although a copy of reported
// material stays for safety review.

const read = (file: string) => readFileSync(file, "utf8");

describe("the About page", () => {
  const about = read("client/src/pages/about.tsx");

  it("does not say conversations leave no record", () => {
    expect(about).not.toMatch(/no record/i);
  });

  it("says plainly that chats and posts are stored", () => {
    expect(about).toMatch(/chats and posts are stored/i);
  });
});

describe("the delete-account dialog", () => {
  const profile = read("client/src/components/profile/ProfileTab.tsx");
  const dialog = profile.slice(profile.indexOf("Delete your account?"), profile.indexOf("Delete forever"));

  it("is found in the profile tab", () => {
    expect(dialog.length).toBeGreaterThan(100);
  });

  it("says before the irreversible step that reported material is kept for safety review", () => {
    expect(dialog).toMatch(/reported/i);
    expect(dialog).toMatch(/safety review/i);
  });

  it("links to the Privacy Policy", () => {
    expect(dialog).toContain('href="/privacy"');
  });

  it("still names the 30 days for backups and offers the export first", () => {
    expect(dialog).toMatch(/30 days/);
    expect(dialog).toContain("Export my data");
  });

  it("confirms the deletion without claiming that all data is gone", () => {
    expect(profile).toContain("title: 'Account deleted'");
    expect(profile).not.toMatch(/its data have been permanently deleted/);
  });
});

describe("the Privacy Policy the wording points to", () => {
  it("still describes the report evidence that is kept", () => {
    expect(read("client/public/PRIVACY.md")).toMatch(/Report evidence \| While a report is open and for 90 days/);
  });
});

// The same promise in the four other places that speak about deletion
// (founder-approved wording, 2026-12-29). Until then the app said "All your
// data will be deleted" and the server answered "all associated data
// permanently deleted", although a copy of reported material stays for safety
// review.
const REPORTED = "If something of yours was reported, a copy of the reported material is kept for safety review, as the Privacy Policy describes.";

describe("the app's delete-account texts", () => {
  const settings = read("mobile/src/screens/main/SettingsScreen.tsx");
  // Read as text, not imported: a file under mobile/ is compiled with
  // mobile/tsconfig.json, which needs the app's own packages, and those are not
  // installed where this suite runs in CI. Comments are left out so that only
  // the words people are shown are checked.
  const copy = read("mobile/src/utils/deleteAccountCopy.ts")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");

  it("says in the Settings row that the account and its content are deleted, not all data", () => {
    expect(copy).toContain("DELETE_ACCOUNT_SUBTITLE = 'Permanently delete your account and your content'");
  });

  it("names in the confirm message what is deleted, the 30 days for backups and the reported material that is kept", () => {
    expect(copy).toContain("This permanently deletes your profile, posts, comments, chats, friends, duels and Beans.");
    expect(copy).toContain("Copies in our backups are gone within 30 days.");
    expect(copy).toContain(REPORTED);
  });

  it("shows those texts on the Settings screen and no longer promises that all data is deleted", () => {
    expect(settings).toContain("subtitle={DELETE_ACCOUNT_SUBTITLE}");
    expect(settings).toMatch(/Alert\.alert\(\s*'Delete Account',\s*DELETE_ACCOUNT_CONFIRM,/);
    expect(settings).not.toMatch(/all (your )?data/i);
    expect(copy).not.toMatch(/all (your )?data/i);
  });
});

describe("the SupportBot answer about deleting an account", () => {
  const faqs = read("server/seedSupportFaqs.ts");
  // The entry in FAQ_ENTRIES (the list of earlier answers above it is not what people are shown).
  // The next entry's question also appears above, among the earlier answers: look for it after this entry.
  const start = faqs.indexOf("question: DELETION_FAQ_QUESTION");
  const answer = faqs.slice(start, faqs.indexOf("How do I create an account?", start));

  it("is found in the seed entries", () => {
    expect(answer.length).toBeGreaterThan(200);
  });

  it("says that reported material is kept for safety review", () => {
    expect(answer).toContain(REPORTED);
  });

  it("still names what is deleted and the 30 days for backups", () => {
    expect(answer).toContain("your profile, posts, comments, chats, friends, duels and Beans");
    expect(answer).toMatch(/30 days/);
  });
});

describe("the server's reply after an account was deleted", () => {
  const routes = read("server/routes.ts");

  it("does not claim that all data is gone", () => {
    expect(routes).not.toContain("all associated data permanently deleted");
    expect(routes).toContain("Account deleted. Your profile and your content have been removed.");
  });
});

