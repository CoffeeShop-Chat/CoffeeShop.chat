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
