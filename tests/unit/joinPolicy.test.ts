import { describe, it, expect } from "vitest";
import { joinPolicySchema, ruleUsesCode, ruleUsesLocation, JOIN_RULES } from "@shared/schema";
import { distanceMeters, isNearby, evaluateJoin, policyFromEnv, toPublicJoinPolicy, JOIN_DENIAL_MESSAGES } from "../../server/joinPolicy";
import { isJoinRefused } from "@/lib/joinPolicy";
import type * as MobileJoinPolicy from "../../mobile/src/utils/joinPolicy";
import type { JoinPolicy } from "@shared/schema";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// The mobile copy is loaded by hand, not imported. A normal import makes Vite read
// mobile/tsconfig.json, which extends a package that exists only in mobile/node_modules —
// and CI (like any checkout that has not run `npm install` in mobile/) does not have it.
// Transpiling the one file needs nothing from the mobile project. It also proves the
// module stays free of runtime imports, which is what lets the mobile screens use it under Jest.
function loadMobileJoinPolicy(): typeof MobileJoinPolicy {
  const file = fileURLToPath(new URL("../../mobile/src/utils/joinPolicy.ts", import.meta.url));
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const loaded = { exports: {} as typeof MobileJoinPolicy };
  const noImports = (name: string) => {
    throw new Error(`mobile/src/utils/joinPolicy.ts must not import "${name}" at runtime`);
  };
  new Function("module", "exports", "require", js)(loaded, loaded.exports, noImports);
  return loaded.exports;
}
const { isJoinRefused: isMobileJoinRefused, joinRefusalAlert } = loadMobileJoinPolicy();

const venue = { venueName: "Riverside Café", latitude: 23.78, longitude: 90.4, radiusMeters: 500 };

describe("joinPolicySchema", () => {
  it("accepts open and code with no venue, filling nulls", () => {
    expect(joinPolicySchema.parse({ rule: "open" })).toEqual({
      rule: "open", venueName: null, latitude: null, longitude: null, radiusMeters: null,
    });
    expect(joinPolicySchema.safeParse({ rule: "code" }).success).toBe(true);
  });

  it("requires every venue field when the rule involves being nearby", () => {
    for (const rule of ["nearby", "nearby_or_code"] as const) {
      expect(joinPolicySchema.safeParse({ rule, ...venue }).success).toBe(true);
      for (const missing of ["venueName", "latitude", "longitude", "radiusMeters"] as const) {
        const r = joinPolicySchema.safeParse({ rule, ...venue, [missing]: null });
        expect(r.success).toBe(false);
        if (!r.success) expect(r.error.issues.some((i) => i.path[0] === missing)).toBe(true);
      }
    }
  });

  it("enforces radius, coordinate and name bounds", () => {
    const bad = [
      { radiusMeters: 199 }, { radiusMeters: 100001 }, { radiusMeters: 500.5 },
      { latitude: 90.1 }, { latitude: -90.1 }, { longitude: 180.1 }, { longitude: -180.1 },
      { venueName: "" }, { venueName: "x".repeat(61) },
    ];
    for (const patch of bad) {
      expect(joinPolicySchema.safeParse({ rule: "nearby", ...venue, ...patch }).success).toBe(false);
    }
    expect(joinPolicySchema.safeParse({ rule: "nearby", ...venue, radiusMeters: 200 }).success).toBe(true);
    expect(joinPolicySchema.safeParse({ rule: "nearby", ...venue, radiusMeters: 100000 }).success).toBe(true);
  });

  it("rejects an unknown rule", () => {
    expect(joinPolicySchema.safeParse({ rule: "both" }).success).toBe(false);
  });
});

describe("rule helpers", () => {
  it("classify each rule", () => {
    expect(JOIN_RULES).toEqual(["open", "code", "nearby", "nearby_or_code"]);
    expect(JOIN_RULES.filter(ruleUsesLocation)).toEqual(["nearby", "nearby_or_code"]);
    expect(JOIN_RULES.filter(ruleUsesCode)).toEqual(["code", "nearby_or_code"]);
  });
});

const DHAKA = { latitude: 23.8103, longitude: 90.4125 };
const CHITTAGONG = { latitude: 22.3569, longitude: 91.7832 };

const nearbyPolicy = (rule: JoinPolicy["rule"]): JoinPolicy => ({
  rule, venueName: "Riverside Café", latitude: DHAKA.latitude, longitude: DHAKA.longitude, radiusMeters: 500,
});
// ~333 m north of the venue (0.003° of latitude ≈ 333.6 m).
const INSIDE = { lat: DHAKA.latitude + 0.003, lng: DHAKA.longitude };
// ~1.1 km north.
const OUTSIDE = { lat: DHAKA.latitude + 0.01, lng: DHAKA.longitude };

describe("distanceMeters", () => {
  it("is zero for the same point and symmetric", () => {
    expect(distanceMeters(DHAKA, DHAKA)).toBe(0);
    expect(distanceMeters(DHAKA, CHITTAGONG)).toBeCloseTo(distanceMeters(CHITTAGONG, DHAKA), 6);
  });
  it("matches a known city pair within 1%", () => {
    // Dhaka–Chittagong great-circle distance is about 214 km.
    const km = distanceMeters(DHAKA, CHITTAGONG) / 1000;
    expect(km).toBeGreaterThan(212);
    expect(km).toBeLessThan(216);
  });
  it("measures one thousandth of a degree of latitude as about 111 m", () => {
    const m = distanceMeters(DHAKA, { latitude: DHAKA.latitude + 0.001, longitude: DHAKA.longitude });
    expect(m).toBeGreaterThan(110);
    expect(m).toBeLessThan(112.5);
  });
});

describe("isNearby", () => {
  it("is true inside the radius and false outside", () => {
    expect(isNearby(nearbyPolicy("nearby"), INSIDE.lat, INSIDE.lng)).toBe(true);
    expect(isNearby(nearbyPolicy("nearby"), OUTSIDE.lat, OUTSIDE.lng)).toBe(false);
  });
  it("is false for missing, non-numeric or out-of-range coordinates", () => {
    const p = nearbyPolicy("nearby");
    for (const [lat, lng] of [[undefined, undefined], [null, 90], ["23.8", "90.4"], [NaN, 90], [91, 90], [23, 181], [Infinity, 0]] as const) {
      expect(isNearby(p, lat, lng)).toBe(false);
    }
  });
  it("is false when the rule does not involve location", () => {
    expect(isNearby({ ...nearbyPolicy("nearby"), rule: "code" }, INSIDE.lat, INSIDE.lng)).toBe(false);
    expect(isNearby({ rule: "open", venueName: null, latitude: null, longitude: null, radiusMeters: null }, 0, 0)).toBe(false);
  });
});

describe("evaluateJoin — the whole rule table", () => {
  const inside = { joinLat: INSIDE.lat, joinLng: INSIDE.lng };
  const outside = { joinLat: OUTSIDE.lat, joinLng: OUTSIDE.lng };
  const none = { joinLat: undefined, joinLng: undefined };
  const open: JoinPolicy = { rule: "open", venueName: null, latitude: null, longitude: null, radiusMeters: null };
  const code: JoinPolicy = { ...open, rule: "code" };

  it("open: always allowed", () => {
    expect(evaluateJoin(open, { inviteCodeValid: false, ...none })).toEqual({ allowed: true, via: "open" });
  });
  it("code: needs a valid code; location is irrelevant", () => {
    expect(evaluateJoin(code, { inviteCodeValid: true, ...none })).toEqual({ allowed: true, via: "code" });
    expect(evaluateJoin(code, { inviteCodeValid: false, ...inside })).toEqual({ allowed: false, reason: "JOIN_CODE_REQUIRED" });
  });
  it("nearby: needs to be inside the radius; a code does not help", () => {
    const p = nearbyPolicy("nearby");
    expect(evaluateJoin(p, { inviteCodeValid: false, ...inside })).toEqual({ allowed: true, via: "nearby" });
    expect(evaluateJoin(p, { inviteCodeValid: true, ...outside })).toEqual({ allowed: false, reason: "JOIN_NOT_NEARBY" });
    expect(evaluateJoin(p, { inviteCodeValid: true, ...none })).toEqual({ allowed: false, reason: "JOIN_NOT_NEARBY" });
  });
  it("nearby_or_code: a valid code wins, otherwise being nearby is enough", () => {
    const p = nearbyPolicy("nearby_or_code");
    expect(evaluateJoin(p, { inviteCodeValid: true, ...inside })).toEqual({ allowed: true, via: "code" });
    expect(evaluateJoin(p, { inviteCodeValid: true, ...outside })).toEqual({ allowed: true, via: "code" });
    expect(evaluateJoin(p, { inviteCodeValid: false, ...inside })).toEqual({ allowed: true, via: "nearby" });
    expect(evaluateJoin(p, { inviteCodeValid: false, ...outside })).toEqual({ allowed: false, reason: "JOIN_NEARBY_OR_CODE_REQUIRED" });
    expect(evaluateJoin(p, { inviteCodeValid: false, ...none })).toEqual({ allowed: false, reason: "JOIN_NEARBY_OR_CODE_REQUIRED" });
  });
});

describe("policyFromEnv", () => {
  it("maps INVITE_GATE_ENABLED to code / open", () => {
    const before = process.env.INVITE_GATE_ENABLED;
    try {
      process.env.INVITE_GATE_ENABLED = "true";
      expect(policyFromEnv().rule).toBe("code");
      process.env.INVITE_GATE_ENABLED = "false";
      expect(policyFromEnv().rule).toBe("open");
      delete process.env.INVITE_GATE_ENABLED;
      expect(policyFromEnv().rule).toBe("open");
    } finally {
      if (before === undefined) delete process.env.INVITE_GATE_ENABLED; else process.env.INVITE_GATE_ENABLED = before;
    }
  });
});

describe("toPublicJoinPolicy", () => {
  it("drops the venue coordinates", () => {
    expect(toPublicJoinPolicy(nearbyPolicy("nearby"))).toEqual({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500 });
  });
});

describe("toPublicJoinPolicy: unused venue", () => {
  it("hides venue name and radius when the rule does not use location", () => {
    for (const rule of ["code", "open"] as const) {
      expect(toPublicJoinPolicy({ ...nearbyPolicy("nearby"), rule })).toEqual({ rule, venueName: null, radiusMeters: null });
    }
    expect(toPublicJoinPolicy(nearbyPolicy("nearby_or_code"))).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
  });
});

describe("client/server refusal strings", () => {
  it("mobile joinRefusalAlert words each server refusal correctly", () => {
    const alertFor = (k: keyof typeof JOIN_DENIAL_MESSAGES) => joinRefusalAlert("403: " + JOIN_DENIAL_MESSAGES[k]);
    expect(alertFor("JOIN_CODE_REQUIRED").title).toBe("Invite code no longer valid");
    expect(alertFor("JOIN_NOT_NEARBY").title).toBe("Couldn't confirm you can join");
    expect(alertFor("JOIN_NEARBY_OR_CODE_REQUIRED").title).toBe("Couldn't confirm you can join");
    expect(alertFor("JOIN_NEARBY_OR_CODE_REQUIRED").body).toContain("invite code");
    expect(alertFor("JOIN_NOT_NEARBY").body).not.toContain("invite code");
  });
  it("isJoinRefused recognises every JOIN_DENIAL_MESSAGES value", () => {
    for (const m of Object.values(JOIN_DENIAL_MESSAGES)) expect(isJoinRefused("403: " + m)).toBe(true);
  });
  it("mobile isJoinRefused recognises every JOIN_DENIAL_MESSAGES value", () => {
    for (const m of Object.values(JOIN_DENIAL_MESSAGES)) expect(isMobileJoinRefused("403: " + m)).toBe(true);
  });
});
