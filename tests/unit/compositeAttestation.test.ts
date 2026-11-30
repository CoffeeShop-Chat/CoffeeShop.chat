import { describe, it, expect } from "vitest";
import { CompositeAttestationVerifier } from "../../server/attestation";
import type { AttestationVerifier } from "../../server/attestation";

const yes: AttestationVerifier = { verify: async () => true };
const no: AttestationVerifier = { verify: async () => false };

describe("CompositeAttestationVerifier", () => {
  it("routes android to the android verifier", async () => {
    const c = new CompositeAttestationVerifier({ android: yes, ios: no });
    expect(await c.verify("t", "android", "u", "n")).toBe(true);
  });
  it("routes ios to the ios verifier", async () => {
    const c = new CompositeAttestationVerifier({ android: no, ios: yes });
    expect(await c.verify("t", "ios", "u", "n")).toBe(true);
  });
  it("returns false for a platform with no configured verifier (fail closed)", async () => {
    const c = new CompositeAttestationVerifier({ android: yes }); // no ios
    expect(await c.verify("t", "ios", "u", "n")).toBe(false);
  });
});
