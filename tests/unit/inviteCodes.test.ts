import { describe, it, expect } from "vitest";
import { generateCode, normalizeCode, formatCode, isInviteGateEnabled } from "../../server/inviteCodes";

describe("invite code helpers", () => {
  it("generateCode is 8 chars from the ambiguity-free alphabet", () => {
    for (let i = 0; i < 50; i++) {
      const c = generateCode();
      expect(c).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
      expect(c).not.toMatch(/[OIL01]/);
    }
  });
  it("normalizeCode uppercases and strips non-alphanumerics (incl. the display hyphen)", () => {
    expect(normalizeCode("fa3k-9q2m")).toBe("FA3K9Q2M");
    expect(normalizeCode("  ab cd ef gh ")).toBe("ABCDEFGH");
  });
  it("formatCode inserts the display hyphen", () => {
    expect(formatCode("FA3K9Q2M")).toBe("FA3K-9Q2M");
  });
  it("isInviteGateEnabled reflects the env flag", () => {
    const prev = process.env.INVITE_GATE_ENABLED;
    process.env.INVITE_GATE_ENABLED = "true";
    expect(isInviteGateEnabled()).toBe(true);
    process.env.INVITE_GATE_ENABLED = "false";
    expect(isInviteGateEnabled()).toBe(false);
    delete process.env.INVITE_GATE_ENABLED;
    expect(isInviteGateEnabled()).toBe(false);
    if (prev !== undefined) process.env.INVITE_GATE_ENABLED = prev;
  });
});
