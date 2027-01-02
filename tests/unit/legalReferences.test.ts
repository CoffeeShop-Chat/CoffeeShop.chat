import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

// Terms Beta 1.4 (7 January 2027) was shortened and renumbered. The Privacy
// Policy points at Terms sections by number, and the app carries a short
// built-in summary for when the Terms cannot be loaded.

const terms = read("client/public/TOS.md");
const privacy = flat(read("client/public/PRIVACY.md"));
const headings = new Map([...terms.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => [Number(m[1]), m[2]]));

describe("section numbers in the legal documents", () => {
  it("every section the Terms refer to exists", () => {
    expect([...headings.keys()]).toEqual(Array.from({ length: headings.size }, (_, i) => i + 1));
    const named = [...flat(terms).matchAll(/Sections? ((?:\d+(?:, | and )?)+)/g)].flatMap((m) => m[1].match(/\d+/g)!.map(Number));
    expect(named.length).toBeGreaterThan(0);
    for (const n of named) expect(headings.has(n), `Section ${n}`).toBe(true);
  });

  it("the Privacy Policy points at the right Terms sections", () => {
    const at = (before: string) => Number(privacy.match(new RegExp(`${before} \\(Terms, Section (\\d+)\\)`))?.[1]);
    expect(headings.get(at("end of the beta"))).toBe("This is a beta");
    expect(headings.get(at("our official apps"))).toBe("Software and other apps");
    expect(headings.get(at("deletion timelines"))).toBe("Legal requests and evidence");
    expect(privacy.match(/Terms, Section/g)).toHaveLength(3);
  });
});

describe("what the documents say about the product", () => {
  it("the Privacy Policy says that a post keeps its own location", () => {
    expect(privacy).toContain("Each post also keeps the rounded position or city you had when you wrote it, until the post is deleted");
    expect(privacy).toContain("Posts you already wrote keep theirs until you delete them.");
  });

  it("the Privacy Policy gives the retention time the server uses for invitation requests", () => {
    const days = Number(read("server/inviteRequests.ts").match(/INVITE_REQUEST_RETENTION_DAYS = (\d+);/)?.[1]);
    expect(days).toBeGreaterThan(0);
    expect(privacy).toContain(`| Invitation requests | Deleted automatically ${days} days after we approve or refuse the request.`);
  });

  it("the Privacy Policy says that an ended friendship and a declined request leave a record", () => {
    expect(read("server/storage.ts")).toContain('FRIEND_REQUEST_LOCKS = ["declined", "removed"]');
    expect(privacy).toContain("When you remove a friend or decline a request, we keep a record of it so that the other person cannot send you a friend request. We delete it when you become friends or when either account is deleted");
  });

  it("neither the Terms nor the app's summary claim that only reported or flagged content is read", () => {
    const claim = /only when it is\s+reported or flagged/;
    expect(terms).not.toMatch(claim);
    expect(read("mobile/src/screens/onboarding/TermsOfServiceScreen.tsx")).not.toMatch(claim);
  });

  it("the replaced versions are archived and listed", () => {
    const index = read("client/public/legal/archive/index.md");
    for (const [file, mark] of [
      ["TOS-beta-1.3.1_2027-01-01", "**Version:** Beta-1.3.1"],
      ["PRIVACY-beta-1.3.7_2027-01-01", "effective 1 January 2027"],
      ["PRIVACY-beta-1.3.8_2027-01-07", "| Invitation requests | Until we delete them."],
      ["PRIVACY-beta-1.3.9_2027-01-07", "Until you remove them, where the app lets you, or delete your account |"],
    ]) {
      expect(read(`client/public/legal/archive/${file}.md`)).toContain(mark);
      expect(index).toContain(`/legal/archive/${file}.md`);
    }
  });
});
