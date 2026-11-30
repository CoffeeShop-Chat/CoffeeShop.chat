import { describe, it, expect } from "vitest";
import { hashIpAddress, isIpHashSecretMissingInProduction } from "../../server/ipPseudonymization";

describe("hashIpAddress (HMAC)", () => {
  it("is deterministic for the same input within a run", () => {
    const a = hashIpAddress("203.0.113.7");
    const b = hashIpAddress("203.0.113.7");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });
  it("does NOT equal the bare unsalted SHA-256 of the IP (proves keying)", async () => {
    const crypto = await import("node:crypto");
    const bareSha = crypto.createHash("sha256").update("203.0.113.7").digest("hex");
    expect(hashIpAddress("203.0.113.7")).not.toBe(bareSha);
  });
  it("returns undefined for invalid IPs", () => {
    expect(hashIpAddress("not-an-ip")).toBeUndefined();
  });
});

describe("isIpHashSecretMissingInProduction", () => {
  it("warns only in production with no IP_HASH_SECRET", () => {
    expect(isIpHashSecretMissingInProduction({ NODE_ENV: "production" } as any)).toBe(true);
  });
  it("does not warn when the secret is set in production", () => {
    expect(isIpHashSecretMissingInProduction({ NODE_ENV: "production", IP_HASH_SECRET: "x" } as any)).toBe(false);
  });
  it("does not warn outside production", () => {
    expect(isIpHashSecretMissingInProduction({ NODE_ENV: "development" } as any)).toBe(false);
    expect(isIpHashSecretMissingInProduction({} as any)).toBe(false);
  });
});
