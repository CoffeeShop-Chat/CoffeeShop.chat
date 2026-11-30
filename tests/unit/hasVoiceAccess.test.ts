import { describe, it, expect } from "vitest";
import { hasVoiceAccess } from "../../server/entitlements";

describe("hasVoiceAccess (Phase 1: voice disabled)", () => {
  it("returns false for a normal user", () => {
    expect(hasVoiceAccess({ id: "u1" })).toBe(false);
  });

  it("returns false regardless of the user (voice is NOT gated on Pro)", () => {
    // In Phase 2 this checks a payment-derived voiceUnlocked flag, never isPro().
    expect(hasVoiceAccess({ id: "u2" })).toBe(false);
  });
});
