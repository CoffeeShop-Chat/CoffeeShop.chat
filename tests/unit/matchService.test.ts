import { describe, it, expect } from "vitest";
import { calculateInterestMatchPercentage } from "../../server/matchService";

describe("calculateInterestMatchPercentage", () => {
  it("is bounded 0-100 even when the candidate's interests array has a duplicate", () => {
    // Regression: a duplicate entry in one side (e.g. legacy DB rows, or a client
    // resubmit) must never push the percentage above 100. Previously the shared
    // interest count was computed with Array.filter over the raw (possibly
    // duplicated) array while the denominator was a Set-based union, so a repeat
    // like "Music" appearing twice inflated the numerator past the denominator
    // (observed in production analytics as match_percentage: 150).
    const pct = calculateInterestMatchPercentage(["Music"], ["Music", "Music"]);
    expect(pct).toBeLessThanOrEqual(100);
    expect(pct).toBe(100);
  });

  it("returns 0 for two users with no interests", () => {
    expect(calculateInterestMatchPercentage([], [])).toBe(0);
  });

  it("computes the intersection-over-union percentage for a partial match", () => {
    // {Music, Philosophy} ∩ {Music, Travel} = {Music} (1); union = {Music, Philosophy, Travel} (3)
    const pct = calculateInterestMatchPercentage(["Music", "Philosophy"], ["Music", "Travel"]);
    expect(pct).toBe(Math.round((1 / 3) * 100));
  });

  it("is 100 when both users share the exact same interest set", () => {
    expect(calculateInterestMatchPercentage(["Music", "Travel"], ["Travel", "Music"])).toBe(100);
  });

  it("ignores duplicates on both sides consistently", () => {
    const pct = calculateInterestMatchPercentage(
      ["Music", "Music", "Philosophy"],
      ["Music", "Philosophy", "Philosophy", "Travel"],
    );
    // union = {Music, Philosophy, Travel} (3), intersection = {Music, Philosophy} (2)
    expect(pct).toBe(Math.round((2 / 3) * 100));
  });
});
