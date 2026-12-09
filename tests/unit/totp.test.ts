import { describe, it, expect } from "vitest";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  otpauthUrl,
  timeStep,
  totpCode,
  verifyTotp,
} from "../../server/totp";

// RFC 6238 Appendix B: the SHA-1 seed is the ASCII string "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

describe("base32", () => {
  it("round-trips bytes and matches the RFC 4648 example", () => {
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(base32Decode("MZXW6YTBOI").toString()).toBe("foobar");
  });
  it("ignores spaces, dashes and lower case, as people type keys", () => {
    expect(base32Decode("mzxw 6ytb-oi").toString()).toBe("foobar");
  });
  it("refuses letters outside the alphabet", () => {
    expect(() => base32Decode("MZXW1")).toThrow();
  });
});

describe("totpCode (RFC 6238, SHA-1, last 6 digits)", () => {
  const vectors: Array<[number, string]> = [
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ];
  for (const [seconds, code] of vectors) {
    it(`T=${seconds} → ${code}`, () => {
      expect(totpCode(RFC_SECRET, timeStep(seconds * 1000))).toBe(code);
    });
  }
});

describe("verifyTotp", () => {
  const now = 1_765_000_000_000;
  const step = timeStep(now);

  it("accepts the current code and says which step it was", () => {
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), { now })).toEqual({ ok: true, step });
  });
  it("accepts the step before and after for clock drift, not two away", () => {
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), { now }).ok).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), { now }).ok).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), { now }).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), { now }).ok).toBe(false);
  });
  it("refuses a step already used, and any earlier one", () => {
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, { now, lastStep: step }).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), { now, lastStep: step - 1 }).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, code, { now, lastStep: step - 1 })).toEqual({ ok: true, step });
  });
  it("refuses anything that is not six digits, spaces allowed", () => {
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, { now }).ok).toBe(true);
    for (const bad of ["", "12345", "1234567", "abcdef", "12 34 5x"]) {
      expect(verifyTotp(RFC_SECRET, bad, { now }).ok).toBe(false);
    }
  });
});

describe("secrets and the app link", () => {
  it("a new secret is 20 random bytes in base32 (32 characters)", () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(a).not.toBe(b);
    expect(base32Decode(a)).toHaveLength(20);
  });
  it("otpauthUrl names the issuer and account, and carries the secret", () => {
    const url = new URL(otpauthUrl("JBSWY3DPEHPK3PXP", "admin@example.org", "CoffeeShop admin"));
    expect(url.protocol).toBe("otpauth:");
    expect(url.host).toBe("totp");
    expect(decodeURIComponent(url.pathname)).toBe("/CoffeeShop admin:admin@example.org");
    expect(url.searchParams.get("secret")).toBe("JBSWY3DPEHPK3PXP");
    expect(url.searchParams.get("issuer")).toBe("CoffeeShop admin");
    expect(url.searchParams.get("digits")).toBe("6");
    expect(url.searchParams.get("period")).toBe("30");
  });
});
