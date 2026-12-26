// `averageRating` in a profile payload is the stored number (average x 100).
// The web Friends page and the admin lists printed it as it came: "500.0" with
// every star filled (found on a phone's chat card, 2026-12-26).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { starsFromStored } from "../../client/src/lib/ratingDisplay";

const read = (file: string) => readFileSync(new URL(`../../client/src/${file}`, import.meta.url), "utf8");

describe("starsFromStored", () => {
  it("turns the stored number into stars", () => {
    expect(starsFromStored(500)).toBe(5);
    expect(starsFromStored(450)).toBe(4.5);
    expect(starsFromStored(100)).toBe(1);
  });
  it("is 0 for nothing, and never above 5", () => {
    for (const nothing of [0, null, undefined, Number.NaN, -20]) expect(starsFromStored(nothing)).toBe(0);
    expect(starsFromStored(900)).toBe(5);
  });
});

describe("web screens that show a payload rating convert it first", () => {
  const files = [
    "pages/friends.tsx",
    "components/admin/PostModeration.tsx",
    "components/admin/PostReportsQueue.tsx",
    "components/admin/ReportQueue.tsx",
    "components/admin/UserManagement.tsx",
  ];
  for (const file of files) {
    it(file, () => {
      const text = read(file);
      expect(text).toContain("starsFromStored(");
      expect(text).not.toMatch(/[a-zA-Z.]averageRating\.toFixed\(/);
      expect(text).not.toMatch(/averageRating \|\| 0\}/);
    });
  }
});
