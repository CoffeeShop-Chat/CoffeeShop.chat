import { describe, it, expect, afterEach } from "vitest";
import { isInviteGateEnabled } from "../../server/inviteCodes";

// Audit A3: the gate previously matched ONLY the exact string "true", so a
// misconfigured value (1 / yes / on / " true ") silently failed OPEN. Accept the
// common truthy set (still default-off on unset/empty/falsey) so an operator's
// reasonable value can't leave the load-bearing control silently disabled.
const orig = process.env.INVITE_GATE_ENABLED;
afterEach(() => {
  if (orig === undefined) delete process.env.INVITE_GATE_ENABLED;
  else process.env.INVITE_GATE_ENABLED = orig;
});

describe("isInviteGateEnabled (A3)", () => {
  for (const v of ["true", "TRUE", " true ", "1", "yes", "on", "On"]) {
    it(`enabled for ${JSON.stringify(v)}`, () => {
      process.env.INVITE_GATE_ENABLED = v;
      expect(isInviteGateEnabled()).toBe(true);
    });
  }
  for (const v of ["false", "0", "no", "off", ""]) {
    it(`disabled for ${JSON.stringify(v)}`, () => {
      process.env.INVITE_GATE_ENABLED = v;
      expect(isInviteGateEnabled()).toBe(false);
    });
  }
  it("disabled when unset (default off)", () => {
    delete process.env.INVITE_GATE_ENABLED;
    expect(isInviteGateEnabled()).toBe(false);
  });
});
