/**
 * The Active-tab card's detail line shows only what is known. It used to read
 * "Unknown · Unknown · 0% match" for anyone who skipped age and gender
 * (pre-launch walkthrough, 2026-12-17).
 */
import { describe, it, expect } from "vitest";
import { discoveryMeta } from "@/lib/userUtils";

describe("discoveryMeta", () => {
  it("leaves out blank and 'Prefer not to say' fields and a 0% match", () => {
    expect(discoveryMeta({ ageRange: null, gender: undefined, matchPercentage: 0 })).toBeNull();
    expect(discoveryMeta({ ageRange: "Prefer not to say", gender: "Prefer not to say", matchPercentage: 0 })).toBeNull();
  });
  it("shows what is known, in order", () => {
    expect(discoveryMeta({ ageRange: "25-34", gender: "Woman", matchPercentage: 60 })).toBe("25-34 · Woman · 60% match");
    expect(discoveryMeta({ ageRange: null, gender: "Man", matchPercentage: 0 })).toBe("Man");
    expect(discoveryMeta({ ageRange: "18-24", gender: null, matchPercentage: 33 })).toBe("18-24 · 33% match");
  });
  it("ignores a missing or non-numeric match", () => {
    expect(discoveryMeta({ ageRange: "18-24", gender: null })).toBe("18-24");
  });
});
