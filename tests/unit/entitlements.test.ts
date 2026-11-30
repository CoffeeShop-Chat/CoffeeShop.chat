import { describe, it, expect, afterEach } from "vitest";
import { isPro, isFreeProWindowActive, hasProAccess, effectiveSelfEntitlement } from "../../server/entitlements";

const at = (iso: string) => new Date(iso);
const NOW = at("2026-06-03T12:00:00Z");

describe("isPro", () => {
  it("free user is never Pro", () => {
    expect(isPro({ tier: "free", proExpiresAt: null }, NOW)).toBe(false);
    expect(isPro({ tier: "free", proExpiresAt: at("2030-01-01T00:00:00Z") }, NOW)).toBe(false);
  });
  it("pro with a future expiry is Pro", () => {
    expect(isPro({ tier: "pro", proExpiresAt: at("2026-06-04T12:00:00Z") }, NOW)).toBe(true);
  });
  it("pro with null expiry is not Pro", () => {
    expect(isPro({ tier: "pro", proExpiresAt: null }, NOW)).toBe(false);
  });
  it("pro with a past expiry is not Pro", () => {
    expect(isPro({ tier: "pro", proExpiresAt: at("2026-06-03T11:59:59Z") }, NOW)).toBe(false);
  });
  it("boundary: now === expiry is not Pro", () => {
    expect(isPro({ tier: "pro", proExpiresAt: NOW }, NOW)).toBe(false);
  });
});

describe("isFreeProWindowActive", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("is false when FREE_PRO_UNTIL is unset", () => {
    delete process.env.FREE_PRO_UNTIL;
    expect(isFreeProWindowActive(NOW)).toBe(false);
  });
  it("is false when empty", () => {
    process.env.FREE_PRO_UNTIL = "";
    expect(isFreeProWindowActive(NOW)).toBe(false);
  });
  it("is false when malformed", () => {
    process.env.FREE_PRO_UNTIL = "soon";
    expect(isFreeProWindowActive(NOW)).toBe(false);
  });
  it("is false when the window is in the past", () => {
    process.env.FREE_PRO_UNTIL = "2026-06-03T11:59:59Z";
    expect(isFreeProWindowActive(NOW)).toBe(false);
  });
  it("is true when the window is in the future", () => {
    process.env.FREE_PRO_UNTIL = "2026-12-12T00:00:00Z";
    expect(isFreeProWindowActive(NOW)).toBe(true);
  });
  it("boundary: now === window end is not active", () => {
    process.env.FREE_PRO_UNTIL = NOW.toISOString();
    expect(isFreeProWindowActive(NOW)).toBe(false);
  });
});

describe("hasProAccess", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("free user has access while the window is active", () => {
    process.env.FREE_PRO_UNTIL = "2026-12-12T00:00:00Z";
    expect(hasProAccess({ tier: "free", proExpiresAt: null }, NOW)).toBe(true);
  });
  it("free user has NO access when the window is off", () => {
    delete process.env.FREE_PRO_UNTIL;
    expect(hasProAccess({ tier: "free", proExpiresAt: null }, NOW)).toBe(false);
  });
  it("real Pro keeps access with the window off", () => {
    delete process.env.FREE_PRO_UNTIL;
    expect(hasProAccess({ tier: "pro", proExpiresAt: at("2026-06-04T12:00:00Z") }, NOW)).toBe(true);
  });
  it("does NOT change isPro: free user is still not isPro mid-window (badge honesty)", () => {
    process.env.FREE_PRO_UNTIL = "2026-12-12T00:00:00Z";
    expect(isPro({ tier: "free", proExpiresAt: null }, NOW)).toBe(false);
  });
});

describe("effectiveSelfEntitlement", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("free user mid-window reports effective Pro at the window end", () => {
    process.env.FREE_PRO_UNTIL = "2026-12-12T00:00:00Z";
    const eff = effectiveSelfEntitlement({ tier: "free", proExpiresAt: null }, NOW);
    expect(eff.tier).toBe("pro");
    expect(eff.isPro).toBe(true);
    expect(eff.proExpiresAt?.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });
  it("window off => raw values", () => {
    delete process.env.FREE_PRO_UNTIL;
    const eff = effectiveSelfEntitlement({ tier: "free", proExpiresAt: null }, NOW);
    expect(eff.tier).toBe("free");
    expect(eff.isPro).toBe(false);
    expect(eff.proExpiresAt).toBeNull();
  });
  it("real Pro mid-window keeps their real expiry (not overwritten by window end)", () => {
    process.env.FREE_PRO_UNTIL = "2026-12-12T00:00:00Z";
    const realExpiry = at("2027-01-01T00:00:00Z");
    const eff = effectiveSelfEntitlement({ tier: "pro", proExpiresAt: realExpiry }, NOW);
    expect(eff.tier).toBe("pro");
    expect(eff.isPro).toBe(true);
    expect(eff.proExpiresAt?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});
