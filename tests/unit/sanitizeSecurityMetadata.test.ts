import { describe, it, expect } from "vitest";
import { sanitizeSecurityMetadata } from "../../server/logger";

describe("sanitizeSecurityMetadata", () => {
  it("masks a full session token to an 8-char prefix", () => {
    const out = sanitizeSecurityMetadata({ sessionId: "abcdef0123456789deadbeef", userId: "u1" });
    expect(out.sessionId).toBe("abcdef01…");
    expect(out.userId).toBe("u1");
  });
  it("drops password and token fields", () => {
    const out = sanitizeSecurityMetadata({ password: "p", token: "t", userId: "u1" });
    expect(out.password).toBeUndefined();
    expect(out.token).toBeUndefined();
  });
  it("leaves short/absent sessionId untouched", () => {
    expect(sanitizeSecurityMetadata({ sessionId: "short" }).sessionId).toBe("short");
    expect(sanitizeSecurityMetadata({ userId: "u1" }).sessionId).toBeUndefined();
  });

  it("never lets a readable IP address through, and keeps a hash", () => {
    for (const ip of ["203.0.113.7", "::ffff:203.0.113.7", "2001:db8::1", "fe80::1%en0", " 203.0.113.7 "]) {
      expect(sanitizeSecurityMetadata({ ipAddress: ip }).ipAddress).toBe("[address removed: not hashed]");
    }
    const hash = "a3f1".repeat(16);
    expect(sanitizeSecurityMetadata({ ipAddress: hash }).ipAddress).toBe(hash);
    expect(sanitizeSecurityMetadata({ ipAddress: undefined }).ipAddress).toBeUndefined();
  });
});
