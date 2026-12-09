import { describe, it, expect } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  formatBackupCode,
  generateBackupCodes,
  hashBackupCode,
  normalizeBackupCode,
  resolveTwoStepKey,
  twoStepStartupLine,
} from "../../server/adminTwoStepSecrets";

const KEY_HEX = "11".repeat(32);
const KEY = Buffer.from(KEY_HEX, "hex");

describe("resolveTwoStepKey", () => {
  it("takes 64 hex characters as the 32-byte key", () => {
    const r = resolveTwoStepKey({ ADMIN_TWO_STEP_KEY: KEY_HEX, NODE_ENV: "production" });
    expect(r.status).toBe("set");
    expect(r.key?.equals(KEY)).toBe(true);
  });
  it("in production, a missing or malformed key means no key: sign-in fails closed", () => {
    expect(resolveTwoStepKey({ NODE_ENV: "production" })).toEqual({ status: "missing", key: null });
    expect(resolveTwoStepKey({ ADMIN_TWO_STEP_KEY: "abc", NODE_ENV: "production" })).toEqual({ status: "invalid", key: null });
    expect(resolveTwoStepKey({ ADMIN_TWO_STEP_KEY: "zz".repeat(32), NODE_ENV: "production" }).status).toBe("invalid");
  });
  it("outside production, no key falls back to a fixed development key", () => {
    const a = resolveTwoStepKey({ NODE_ENV: "development" });
    const b = resolveTwoStepKey({ NODE_ENV: "test" });
    expect(a.status).toBe("development");
    expect(a.key).toHaveLength(32);
    expect(a.key?.equals(b.key!)).toBe(true);
  });
  it("outside production, a malformed key is still refused rather than silently replaced", () => {
    expect(resolveTwoStepKey({ ADMIN_TWO_STEP_KEY: "abc", NODE_ENV: "development" })).toEqual({ status: "invalid", key: null });
  });
});

describe("encryptSecret / decryptSecret", () => {
  it("round-trips, and the same secret encrypts differently each time", () => {
    const a = encryptSecret("JBSWY3DPEHPK3PXP", KEY);
    const b = encryptSecret("JBSWY3DPEHPK3PXP", KEY);
    expect(a).not.toBe(b);
    expect(a.startsWith("v1:")).toBe(true);
    expect(a).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(a, KEY)).toBe("JBSWY3DPEHPK3PXP");
  });
  it("fails with another key or a changed value", () => {
    const blob = encryptSecret("JBSWY3DPEHPK3PXP", KEY);
    expect(() => decryptSecret(blob, Buffer.from("22".repeat(32), "hex"))).toThrow();
    const raw = Buffer.from(blob.slice(3), "base64");
    raw[raw.length - 1] ^= 1;
    expect(() => decryptSecret(`v1:${raw.toString("base64")}`, KEY)).toThrow();
  });
});

describe("backup codes", () => {
  it("makes ten different xxxx-xxxx codes without look-alike characters", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
  });
  it("reads a typed code however it is spaced, dashed or capitalised", () => {
    expect(normalizeBackupCode(" K7Q2-9xmd ")).toBe("k7q29xmd");
    expect(normalizeBackupCode("k7q2 9xmd")).toBe("k7q29xmd");
    expect(formatBackupCode("k7q29xmd")).toBe("k7q2-9xmd");
  });
  it("refuses anything that cannot be a backup code", () => {
    for (const bad of ["", "k7q2-9xm", "k7q2-9xmdd", "k7q2-9xm0", "123456"]) expect(normalizeBackupCode(bad)).toBeNull();
  });
  it("hashes with the server key, so the stored value is useless without it", () => {
    const h = hashBackupCode("k7q29xmd", KEY);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashBackupCode("k7q29xmd", KEY)).toBe(h);
    expect(hashBackupCode("k7q29xmd", Buffer.from("22".repeat(32), "hex"))).not.toBe(h);
  });
});

describe("twoStepStartupLine", () => {
  it("says whether admin sign-in works, and never prints the key", () => {
    expect(twoStepStartupLine("set")).toContain("key set");
    expect(twoStepStartupLine("development")).toContain("DEVELOPMENT key");
    expect(twoStepStartupLine("missing")).toContain("ADMIN SIGN-IN IS OFF");
    expect(twoStepStartupLine("invalid")).toContain("ADMIN SIGN-IN IS OFF");
    for (const s of ["set", "development", "missing", "invalid"] as const) expect(twoStepStartupLine(s)).not.toMatch(/[0-9a-f]{16}/);
  });
});
