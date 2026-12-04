# Joining Rules — Plan 1 of 3: Server

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the on/off invite gate with a per-server joining rule (`open`, `code`, `nearby`, `nearby_or_code`) that an admin sets at runtime, enforced at account creation.

**Architecture:** A single-row-per-key `server_settings` table stores the rule. A new pure module `server/joinPolicy.ts` owns the whole decision (`evaluateJoin`) and the haversine distance check; routes stay thin. With no stored rule the server derives one from `INVITE_GATE_ENABLED`, so existing deployments and existing tests behave exactly as before.

**Tech Stack:** Express, Drizzle ORM (Postgres), Zod 4, Vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-12-01-joining-rules-design.md`
**Next plans:** `2026-12-01-joining-rules-2-web.md` (admin tab + web sign-up), `2026-12-01-joining-rules-3-mobile.md`.

## Global Constraints

- Rule values, verbatim: `open`, `code`, `nearby`, `nearby_or_code`.
- Radius bounds: `200`..`100000` metres, integer. Venue name: 1–60 characters.
- 403 `code` values, verbatim: `JOIN_CODE_REQUIRED`, `JOIN_NOT_NEARBY`, `JOIN_NEARBY_OR_CODE_REQUIRED`.
- The code-only 403 message stays exactly `A valid invite code is required.` (installed apps match on behaviour, tests match on status).
- `joinLatitude` / `joinLongitude` are **never stored and never logged**, and never copied into the profile location.
- Venue coordinates are returned **only** by the admin endpoint.
- The 18+ attestation check stays first and unchanged.
- Zod is v4: use `.issues` (not `.errors`); a `.default()` survives `.partial()` — do not derive a partial "update" schema from `joinPolicySchema`.
- Any new server file with a standalone-CLI guard must prefix it with `!process.env.GEOWHISPER_EMBEDDED &&` (none is needed in this plan).
- Run from the repo root. Tests need the test DB: `bash scripts/setup-test-db.sh` after any schema change.
- Branch: `feat/joining-rules-server` from `main`. Commit after every task. Do not push or open a PR unless the founder asks.

## File Structure

| File | Responsibility |
|---|---|
| `shared/schema.ts` (modify) | `server_settings` table, `users.joinedVia`, `JOIN_RULES`, `joinPolicySchema`, types |
| `server/joinPolicy.ts` (create) | distance, `evaluateJoin`, env fallback, read/write the stored policy |
| `server/security.ts` (modify) | `joinCheckLimiter` |
| `server/routes.ts` (modify) | `/api/join/policy`, `/api/join/check`, sign-up enforcement, invite endpoints read the policy |
| `server/adminRoutes.ts` (modify) | `GET`/`PUT /api/admin/join-policy` |
| `server/storage.ts` (modify) | `joinedVia` in the admin user listing |
| `server/index.ts` (modify) | start-up log line shows the resolved rule |
| `tests/unit/joinPolicy.test.ts` (create) | schema, distance, decision matrix, env fallback |
| `tests/integration/joinPolicy.test.ts` (create) | endpoints + sign-up under each rule |
| `tests/integration/adminJoinPolicy.test.ts` (create) | admin read/write, validation, audit |

---

### Task 1: Schema and shared types

**Files:**
- Modify: `shared/schema.ts` (users table ~line 38; after `inviteRequests` ~line 67; exports near `ADMIN_ACTIONS` ~line 1162)
- Test: `tests/unit/joinPolicy.test.ts`

**Interfaces:**
- Produces: `serverSettings` table; `users.joinedVia`; `JOIN_RULES`, `JoinRule`, `JOIN_RADIUS_MIN_M`, `JOIN_RADIUS_MAX_M`, `ruleUsesLocation(rule)`, `ruleUsesCode(rule)`, `joinPolicySchema`, `JoinPolicy`, `PublicJoinPolicy`, `JoinVia`.

- [ ] **Step 1: Create the branch**

```bash
git checkout main && git pull --ff-only origin main && git checkout -b feat/joining-rules-server
```

- [ ] **Step 2: Write the failing schema tests**

Create `tests/unit/joinPolicy.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { joinPolicySchema, ruleUsesCode, ruleUsesLocation, JOIN_RULES } from "@shared/schema";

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
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx vitest run tests/unit/joinPolicy.test.ts`
Expected: FAIL — `joinPolicySchema` is not exported from `@shared/schema`.

- [ ] **Step 4: Add the column, the table and the schema**

In `shared/schema.ts`, in the `users` table, directly after the `ageAttestedAt` line:

```ts
  joinedVia: varchar("joined_via", { length: 10 }),           // 'open' | 'code' | 'nearby' — how the account passed the joining rule; null on rows that predate it. Moderator-only, never sent to clients.
```

Directly after the `export type InviteRequest = ...` line:

```ts
// Runtime server settings an admin can change without a restart. One row per
// key; `value` is validated by that key's Zod schema on every read and write.
export const serverSettings = pgTable("server_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by"), // admin's user id; deliberately no FK so erasing an admin never blocks
});
```

Directly before the `export const ADMIN_ACTIONS = [` line:

```ts
// ── Joining rule (who may create an account) ────────────────────────────────
export const JOIN_RULES = ["open", "code", "nearby", "nearby_or_code"] as const;
export type JoinRule = typeof JOIN_RULES[number];
export type JoinVia = "open" | "code" | "nearby";
export const JOIN_RADIUS_MIN_M = 200;
export const JOIN_RADIUS_MAX_M = 100_000;

export const ruleUsesLocation = (rule: JoinRule): boolean => rule === "nearby" || rule === "nearby_or_code";
export const ruleUsesCode = (rule: JoinRule): boolean => rule === "code" || rule === "nearby_or_code";

const VENUE_FIELDS = ["venueName", "latitude", "longitude", "radiusMeters"] as const;

export const joinPolicySchema = z
  .object({
    rule: z.enum(JOIN_RULES),
    venueName: z.string().trim().min(1).max(60).nullable().default(null),
    latitude: z.number().min(-90).max(90).nullable().default(null),
    longitude: z.number().min(-180).max(180).nullable().default(null),
    radiusMeters: z.number().int().min(JOIN_RADIUS_MIN_M).max(JOIN_RADIUS_MAX_M).nullable().default(null),
  })
  .superRefine((policy, ctx) => {
    if (!ruleUsesLocation(policy.rule)) return;
    for (const field of VENUE_FIELDS) {
      if (policy[field] === null) {
        ctx.addIssue({ code: "custom", path: [field], message: "Required when the rule involves being nearby" });
      }
    }
  });
export type JoinPolicy = z.infer<typeof joinPolicySchema>;
/** What newcomers may see. Venue coordinates are admin-only. */
export type PublicJoinPolicy = Pick<JoinPolicy, "rule" | "venueName" | "radiusMeters">;
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run tests/unit/joinPolicy.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Push the schema to the test and dev databases and type-check**

```bash
bash scripts/setup-test-db.sh
npm run db:push
npm run check
```

Expected: `Test DB ready.`; `db:push` reports changes applied (a new empty table and a new nullable column, no truncate prompt); `npm run check` exits 0.

- [ ] **Step 7: Commit**

```bash
git add shared/schema.ts tests/unit/joinPolicy.test.ts
git commit -m "feat(join): server_settings table, users.joinedVia and the join policy schema"
```

---

### Task 2: `server/joinPolicy.ts` — distance, decision, storage

**Files:**
- Create: `server/joinPolicy.ts`
- Test: `tests/unit/joinPolicy.test.ts` (extend), `tests/integration/joinPolicy.test.ts` (create)

**Interfaces:**
- Consumes: Task 1 exports; `isInviteGateEnabled()` from `server/inviteCodes.ts`.
- Produces:
  - `distanceMeters(a: {latitude:number; longitude:number}, b: {latitude:number; longitude:number}): number`
  - `isNearby(policy: JoinPolicy, lat: unknown, lng: unknown): boolean`
  - `type JoinDenial = "JOIN_CODE_REQUIRED" | "JOIN_NOT_NEARBY" | "JOIN_NEARBY_OR_CODE_REQUIRED"`
  - `type JoinDecision = { allowed: true; via: JoinVia } | { allowed: false; reason: JoinDenial }`
  - `evaluateJoin(policy: JoinPolicy, input: { inviteCodeValid: boolean; joinLat: unknown; joinLng: unknown }): JoinDecision`
  - `JOIN_DENIAL_MESSAGES: Record<JoinDenial, string>`
  - `policyFromEnv(): JoinPolicy`
  - `getJoinPolicy(): Promise<JoinPolicy>`
  - `setJoinPolicy(input: unknown, adminUserId: string | null): Promise<JoinPolicy>` (throws `ZodError` on invalid input)
  - `toPublicJoinPolicy(policy: JoinPolicy): PublicJoinPolicy`

- [ ] **Step 1: Write the failing unit tests**

Append to `tests/unit/joinPolicy.test.ts`:

```ts
import { distanceMeters, isNearby, evaluateJoin, policyFromEnv, toPublicJoinPolicy } from "../../server/joinPolicy";
import type { JoinPolicy } from "@shared/schema";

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
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/unit/joinPolicy.test.ts`
Expected: FAIL — cannot resolve `../../server/joinPolicy`.

- [ ] **Step 3: Write the module**

Create `server/joinPolicy.ts`:

```ts
import { eq } from "drizzle-orm";
import { db } from "./db";
import { isInviteGateEnabled } from "./inviteCodes";
import {
  serverSettings,
  joinPolicySchema,
  ruleUsesLocation,
  type JoinPolicy,
  type JoinVia,
  type PublicJoinPolicy,
} from "../shared/schema";

const JOIN_POLICY_KEY = "join_policy";
const EARTH_RADIUS_M = 6_371_000;

type Point = { latitude: number; longitude: number };

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (haversine). Pure; no PostGIS on purpose. */
export function distanceMeters(a: Point, b: Point): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const validCoord = (v: unknown, limit: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= limit;

/** True only when the rule involves location AND the offered point is inside the venue radius. */
export function isNearby(policy: JoinPolicy, lat: unknown, lng: unknown): boolean {
  if (!ruleUsesLocation(policy.rule)) return false;
  if (policy.latitude === null || policy.longitude === null || policy.radiusMeters === null) return false;
  if (!validCoord(lat, 90) || !validCoord(lng, 180)) return false;
  const d = distanceMeters({ latitude: policy.latitude, longitude: policy.longitude }, { latitude: lat, longitude: lng });
  return d <= policy.radiusMeters;
}

export type JoinDenial = "JOIN_CODE_REQUIRED" | "JOIN_NOT_NEARBY" | "JOIN_NEARBY_OR_CODE_REQUIRED";
export type JoinDecision = { allowed: true; via: JoinVia } | { allowed: false; reason: JoinDenial };

export const JOIN_DENIAL_MESSAGES: Record<JoinDenial, string> = {
  JOIN_CODE_REQUIRED: "A valid invite code is required.",
  JOIN_NOT_NEARBY: "You need to be near the venue to join this server.",
  JOIN_NEARBY_OR_CODE_REQUIRED: "You need to be near the venue or have a valid invite code to join this server.",
};

/** The whole joining-rule table in one pure function. */
export function evaluateJoin(
  policy: JoinPolicy,
  input: { inviteCodeValid: boolean; joinLat: unknown; joinLng: unknown },
): JoinDecision {
  switch (policy.rule) {
    case "open":
      return { allowed: true, via: "open" };
    case "code":
      return input.inviteCodeValid ? { allowed: true, via: "code" } : { allowed: false, reason: "JOIN_CODE_REQUIRED" };
    case "nearby":
      return isNearby(policy, input.joinLat, input.joinLng)
        ? { allowed: true, via: "nearby" }
        : { allowed: false, reason: "JOIN_NOT_NEARBY" };
    case "nearby_or_code":
      if (input.inviteCodeValid) return { allowed: true, via: "code" };
      return isNearby(policy, input.joinLat, input.joinLng)
        ? { allowed: true, via: "nearby" }
        : { allowed: false, reason: "JOIN_NEARBY_OR_CODE_REQUIRED" };
  }
}

/** The rule a server has before an admin ever saves one: today's INVITE_GATE_ENABLED behaviour. */
export function policyFromEnv(): JoinPolicy {
  return {
    rule: isInviteGateEnabled() ? "code" : "open",
    venueName: null,
    latitude: null,
    longitude: null,
    radiusMeters: null,
  };
}

/** Stored rule, or the env-derived one when no valid row exists. */
export async function getJoinPolicy(): Promise<JoinPolicy> {
  const [row] = await db
    .select({ value: serverSettings.value })
    .from(serverSettings)
    .where(eq(serverSettings.key, JOIN_POLICY_KEY))
    .limit(1);
  if (!row) return policyFromEnv();
  const parsed = joinPolicySchema.safeParse(row.value);
  if (!parsed.success) {
    console.error("Stored join policy is invalid; falling back to INVITE_GATE_ENABLED");
    return policyFromEnv();
  }
  return parsed.data;
}

/** Validate and store. Throws ZodError on invalid input. */
export async function setJoinPolicy(input: unknown, adminUserId: string | null): Promise<JoinPolicy> {
  const policy = joinPolicySchema.parse(input);
  const now = new Date();
  await db
    .insert(serverSettings)
    .values({ key: JOIN_POLICY_KEY, value: policy, updatedAt: now, updatedBy: adminUserId })
    .onConflictDoUpdate({
      target: serverSettings.key,
      set: { value: policy, updatedAt: now, updatedBy: adminUserId },
    });
  return policy;
}

export function toPublicJoinPolicy(policy: JoinPolicy): PublicJoinPolicy {
  return { rule: policy.rule, venueName: policy.venueName, radiusMeters: policy.radiusMeters };
}
```

- [ ] **Step 4: Run the unit tests**

Run: `npx vitest run tests/unit/joinPolicy.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing storage test**

Create `tests/integration/joinPolicy.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { ZodError } from "zod";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { inviteCodes, serverSettings, users } from "@shared/schema";
import { mintCodes } from "../../server/inviteCodes";
import { getJoinPolicy, setJoinPolicy } from "../../server/joinPolicy";
import { createUserLimiter, joinCheckLimiter } from "../../server/security";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => {
  await resetDb();
  for (const limiter of [createUserLimiter, joinCheckLimiter]) {
    for (const ip of ["::1", "::ffff:127.0.0.1", "127.0.0.1"]) await (limiter as any).resetKey(ip);
  }
});
afterEach(() => { delete process.env.INVITE_GATE_ENABLED; });

const VENUE = { venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 };
const INSIDE = { joinLatitude: 23.8133, joinLongitude: 90.4125 };   // ~333 m away
const OUTSIDE = { joinLatitude: 23.8203, joinLongitude: 90.4125 };  // ~1.1 km away

describe("getJoinPolicy / setJoinPolicy", () => {
  it("falls back to INVITE_GATE_ENABLED when nothing is stored", async () => {
    expect((await getJoinPolicy()).rule).toBe("open");
    process.env.INVITE_GATE_ENABLED = "true";
    expect((await getJoinPolicy()).rule).toBe("code");
  });

  it("a stored rule wins over the environment, and a second save replaces the first", async () => {
    process.env.INVITE_GATE_ENABLED = "true";
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    expect(await getJoinPolicy()).toEqual({ rule: "nearby", ...VENUE });
    await setJoinPolicy({ rule: "open" }, null);
    expect((await getJoinPolicy()).rule).toBe("open");
    expect((await db.select().from(serverSettings)).length).toBe(1);
  });

  it("rejects an invalid rule without writing", async () => {
    await expect(setJoinPolicy({ rule: "nearby" }, null)).rejects.toBeInstanceOf(ZodError);
    expect((await db.select().from(serverSettings)).length).toBe(0);
  });

  it("ignores a corrupt stored row", async () => {
    await db.insert(serverSettings).values({ key: "join_policy", value: { rule: "nonsense" } });
    expect((await getJoinPolicy()).rule).toBe("open");
  });
});
```

(`joinCheckLimiter` is added in Task 3. Until then this file fails to import — that is the expected red state for Step 6.)

- [ ] **Step 6: Run to verify the red state**

Run: `npx vitest run tests/integration/joinPolicy.test.ts`
Expected: FAIL — `joinCheckLimiter` is not exported from `server/security`.

- [ ] **Step 7: Add the limiter**

In `server/security.ts`, directly after the `inviteValidateLimiter` block:

```ts
// Rate limiter for the "am I near the venue?" pre-check. The endpoint is a
// yes/no oracle on the venue's position, so keep probing slow.
export const joinCheckLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please slow down." },
});
```

- [ ] **Step 8: Run the tests**

Run: `npx vitest run tests/integration/joinPolicy.test.ts tests/unit/joinPolicy.test.ts`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add server/joinPolicy.ts server/security.ts tests/unit/joinPolicy.test.ts tests/integration/joinPolicy.test.ts
git commit -m "feat(join): joinPolicy module — distance, decision table, stored rule with env fallback"
```

---

### Task 3: Public endpoints and sign-up enforcement

**Files:**
- Modify: `server/routes.ts` (imports ~line 55–56; sign-up ~lines 1525–1562; invite endpoints ~lines 4230–4262)
- Modify: `server/index.ts` (~lines 98–106)
- Modify: `docs/01_development/06_api_and_websocket.md` (invite section, lines ~49–76)
- Test: `tests/integration/joinPolicy.test.ts` (extend)

**Interfaces:**
- Consumes: Task 2 exports; `joinCheckLimiter`.
- Produces (HTTP):
  - `GET /api/join/policy` → `200 { rule, venueName, radiusMeters }`
  - `POST /api/join/check` `{ latitude, longitude }` → `200 { nearby: boolean }`
  - `POST /api/users/anonymous` accepts `joinLatitude`, `joinLongitude`; denial → `403 { message, code }`
  - `GET /api/invite/required` → `{ required: rule !== 'open' }`

- [ ] **Step 1: Write the failing endpoint and sign-up tests**

Append to `tests/integration/joinPolicy.test.ts`:

```ts
async function signup(body: Record<string, unknown>) {
  return request(app).post("/api/users/anonymous").send({ interests: [], ageAttested: true, ...body });
}

describe("GET /api/join/policy", () => {
  it("returns the rule without venue coordinates", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await request(app).get("/api/join/policy");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rule: "nearby_or_code", venueName: "Riverside Café", radiusMeters: 500 });
  });
});

describe("POST /api/join/check", () => {
  it("answers yes inside the radius, no outside, and never a distance", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const inside = await request(app).post("/api/join/check").send({ latitude: INSIDE.joinLatitude, longitude: INSIDE.joinLongitude });
    const outside = await request(app).post("/api/join/check").send({ latitude: OUTSIDE.joinLatitude, longitude: OUTSIDE.joinLongitude });
    expect(inside.body).toEqual({ nearby: true });
    expect(outside.body).toEqual({ nearby: false });
  });
  it("answers no for junk input and for rules without location", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    expect((await request(app).post("/api/join/check").send({ latitude: "x" })).body).toEqual({ nearby: false });
    await setJoinPolicy({ rule: "code" }, null);
    expect((await request(app).post("/api/join/check").send({ latitude: INSIDE.joinLatitude, longitude: INSIDE.joinLongitude })).body).toEqual({ nearby: false });
  });
  it("is rate-limited to 10 per minute", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    for (let i = 0; i < 10; i++) {
      expect((await request(app).post("/api/join/check").send({ latitude: 0, longitude: 0 })).status).toBe(200);
    }
    expect((await request(app).post("/api/join/check").send({ latitude: 0, longitude: 0 })).status).toBe(429);
  });
});

describe("GET /api/invite/required (compatibility for installed apps)", () => {
  it("is true for every rule except open", async () => {
    for (const [policy, required] of [
      [{ rule: "open" }, false],
      [{ rule: "code" }, true],
      [{ rule: "nearby", ...VENUE }, true],
      [{ rule: "nearby_or_code", ...VENUE }, true],
    ] as const) {
      await setJoinPolicy(policy, null);
      expect((await request(app).get("/api/invite/required")).body).toEqual({ required });
    }
  });
});

describe("POST /api/users/anonymous — joining rule", () => {
  it("open: joins with nothing, recorded as open", async () => {
    await setJoinPolicy({ rule: "open" }, null);
    const r = await signup({ username: "open_user" });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("open");
  });

  it("code: unchanged message, plus a machine-readable code", async () => {
    await setJoinPolicy({ rule: "code" }, null);
    const r = await signup({ username: "no_code" });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ message: "A valid invite code is required.", code: "JOIN_CODE_REQUIRED" });
  });

  it("nearby: inside joins; outside and absent are refused; a code does not help", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const [code] = await mintCodes(1);
    const ok = await signup({ username: "visitor", ...INSIDE });
    expect(ok.status).toBe(200);
    const far = await signup({ username: "far_away", ...OUTSIDE, inviteCode: code });
    expect(far.status).toBe(403);
    expect(far.body.code).toBe("JOIN_NOT_NEARBY");
    expect((await signup({ username: "no_location" })).body.code).toBe("JOIN_NOT_NEARBY");
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(row.usedByUserId).toBeNull();
  });

  it("nearby: the proof coordinates are not stored as the profile location", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const r = await signup({ username: "private_visitor", ...INSIDE });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.latitude).toBeNull();
    expect(row.longitude).toBeNull();
    expect(row.joinedVia).toBe("nearby");
    expect(JSON.stringify(r.body)).not.toContain("joinedVia");
    expect(JSON.stringify(r.body)).not.toContain("joinLatitude");
  });

  it("nearby_or_code: a visitor needs no code and none is consumed", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const [code] = await mintCodes(1);
    const r = await signup({ username: "walk_in", ...INSIDE });
    expect(r.status).toBe(200);
    const [codeRow] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(codeRow.usedByUserId).toBeNull();
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("nearby");
  });

  it("nearby_or_code: someone far away joins with a code, which is claimed", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const [code] = await mintCodes(1);
    const r = await signup({ username: "invited_friend", ...OUTSIDE, inviteCode: code });
    expect(r.status).toBe(200);
    const [codeRow] = await db.select().from(inviteCodes).where(eq(inviteCodes.code, code));
    expect(codeRow.usedByUserId).toBe(r.body.user.id);
    const [row] = await db.select().from(users).where(eq(users.id, r.body.user.id));
    expect(row.joinedVia).toBe("code");
  });

  it("nearby_or_code: far away with no code is refused", async () => {
    await setJoinPolicy({ rule: "nearby_or_code", ...VENUE }, null);
    const r = await signup({ username: "stranger", ...OUTSIDE });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("JOIN_NEARBY_OR_CODE_REQUIRED");
    expect((await db.select().from(users)).length).toBe(0);
  });

  it("still requires the 18+ confirmation under every rule", async () => {
    await setJoinPolicy({ rule: "nearby", ...VENUE }, null);
    const r = await request(app).post("/api/users/anonymous").send({ username: "minor", interests: [], ...INSIDE });
    expect(r.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/integration/joinPolicy.test.ts`
Expected: FAIL — `/api/join/policy` returns 404, sign-up ignores the rule.

- [ ] **Step 3: Update the imports in `server/routes.ts`**

Add `joinCheckLimiter` to the existing `from "./security"` import list. Replace line 56:

```ts
import { isInviteGateEnabled, isCodeValid, normalizeCode, claimInviteCode } from "./inviteCodes";
```

with:

```ts
import { isCodeValid, normalizeCode, claimInviteCode } from "./inviteCodes";
import { getJoinPolicy, evaluateJoin, isNearby, toPublicJoinPolicy, JOIN_DENIAL_MESSAGES } from "./joinPolicy";
```

and change line 7 from `import { userCredentials, messages, users } from "@shared/schema";` to:

```ts
import { userCredentials, messages, users, ruleUsesCode } from "@shared/schema";
```

- [ ] **Step 4: Replace the sign-up gate**

In `POST /api/users/anonymous`, replace this block:

```ts
      // Closed-beta invite gate (no-op unless INVITE_GATE_ENABLED=true).
      const gateOn = isInviteGateEnabled();
      const normalizedInvite = gateOn ? normalizeCode(String(inviteCode ?? '')) : '';
      if (gateOn) {
        if (!normalizedInvite || !(await isCodeValid(normalizedInvite))) {
          return res.status(403).json({ message: 'A valid invite code is required.' });
        }
      }
```

with:

```ts
      // Joining rule (server/joinPolicy.ts). With no stored rule this is exactly the old
      // INVITE_GATE_ENABLED behaviour. joinLatitude/joinLongitude are the visitor's proof
      // of being at the venue: used for this check only — never stored, never logged, and
      // never copied into the profile location.
      const joinPolicy = await getJoinPolicy();
      const normalizedInvite = ruleUsesCode(joinPolicy.rule) ? normalizeCode(String(inviteCode ?? '')) : '';
      const inviteCodeValid = normalizedInvite ? await isCodeValid(normalizedInvite) : false;
      const joinDecision = evaluateJoin(joinPolicy, {
        inviteCodeValid,
        joinLat: req.body.joinLatitude,
        joinLng: req.body.joinLongitude,
      });
      if (!joinDecision.allowed) {
        return res.status(403).json({ message: JOIN_DENIAL_MESSAGES[joinDecision.reason], code: joinDecision.reason });
      }
```

In the `storage.createUser({ ... })` call just below, add one property after `ageAttestedAt: new Date()`:

```ts
        ageAttestedAt: new Date(),
        joinedVia: joinDecision.via
```

Replace the claim block:

```ts
      // Atomically claim the invite code for this user; on a lost race, undo the user.
      if (gateOn) {
        const claimed = await claimInviteCode(normalizedInvite, user.id);
        if (!claimed) {
          await db.delete(users).where(eq(users.id, user.id));
          return res.status(403).json({ message: 'A valid invite code is required.' });
        }
      }
```

with:

```ts
      // Claim the code only when it is what admitted this user. On a lost race, undo the user.
      if (joinDecision.via === 'code') {
        const claimed = await claimInviteCode(normalizedInvite, user.id);
        if (!claimed) {
          await db.delete(users).where(eq(users.id, user.id));
          return res.status(403).json({ message: JOIN_DENIAL_MESSAGES.JOIN_CODE_REQUIRED, code: 'JOIN_CODE_REQUIRED' });
        }
      }
```

- [ ] **Step 5: Update the invite endpoints and add the join endpoints**

Replace:

```ts
  app.get('/api/invite/required', (_req, res) => {
    res.json({ required: isInviteGateEnabled() });
  });
```

with:

```ts
  // Joining rule — unauthenticated public endpoints.
  app.get('/api/join/policy', async (_req, res) => {
    try {
      res.json(toPublicJoinPolicy(await getJoinPolicy()));
    } catch (error) {
      console.error('Join policy error:', error);
      res.status(500).json({ message: 'Failed to load the joining rule' });
    }
  });

  // Yes/no only — never a distance. Coordinates are not stored or logged.
  app.post('/api/join/check', joinCheckLimiter, async (req, res) => {
    try {
      const { latitude, longitude } = req.body ?? {};
      res.json({ nearby: isNearby(await getJoinPolicy(), latitude, longitude) });
    } catch (error) {
      console.error('Join check error');
      res.status(500).json({ message: 'Failed to check location' });
    }
  });

  // Kept for app versions that predate joining rules: they only understand
  // "code needed or not", so every rule except open reads as required.
  app.get('/api/invite/required', async (_req, res) => {
    try {
      res.json({ required: (await getJoinPolicy()).rule !== 'open' });
    } catch (error) {
      console.error('Invite required error:', error);
      res.json({ required: true }); // fail closed
    }
  });
```

In `POST /api/invite/validate`, replace:

```ts
      if (!isInviteGateEnabled()) return res.json({ valid: true });
```

with:

```ts
      if ((await getJoinPolicy()).rule === 'open') return res.json({ valid: true });
```

In `POST /api/invite/request`, replace:

```ts
      if (isInviteGateEnabled()) {
```

with:

```ts
      if (ruleUsesCode((await getJoinPolicy()).rule)) {
```

Then confirm nothing in `server/routes.ts` still references the removed import:

Run: `grep -n "isInviteGateEnabled" server/routes.ts`
Expected: no output.

- [ ] **Step 6: Update the start-up log line**

In `server/index.ts`, replace:

```ts
  const { isInviteGateEnabled } = await import("./inviteCodes");
  log(
    isInviteGateEnabled()
      ? "Invite gate: ACTIVE — signup requires a valid invite code"
      : "Invite gate: INACTIVE — signup is OPEN to anyone",
  );
```

with:

```ts
  const { getJoinPolicy } = await import("./joinPolicy");
  const joinRule = (await getJoinPolicy()).rule;
  log(
    joinRule === "open"
      ? "Joining rule: OPEN — signup is open to anyone"
      : `Joining rule: ${joinRule.toUpperCase()} — signup is restricted`,
  );
```

- [ ] **Step 7: Run the new tests and the existing gate tests**

Run: `npx vitest run tests/integration/joinPolicy.test.ts tests/integration/inviteGate.test.ts tests/integration/inviteRequestEndpoint.test.ts tests/integration/adminInviteRequests.test.ts`
Expected: PASS. The three existing files must pass unmodified — they exercise the `INVITE_GATE_ENABLED` fallback.

- [ ] **Step 8: Document the API**

In `docs/01_development/06_api_and_websocket.md`, replace the `/api/invite/required` table row (line ~53) with:

```markdown
| `GET` | `/api/join/policy` | Returns `{ rule, venueName, radiusMeters }`. `rule` is `open` \| `code` \| `nearby` \| `nearby_or_code` (`shared/schema.ts#JOIN_RULES`). Venue coordinates are never returned. With no rule saved by an admin, `rule` is `code` when `INVITE_GATE_ENABLED` is truthy and `open` otherwise. |
| `POST` | `/api/join/check` | Body: `{ latitude, longitude }`. Returns `{ nearby: boolean }` — yes/no only, never a distance. Rate-limited (10/min/IP). Coordinates are not stored or logged. UX pre-check only; sign-up re-checks. |
| `GET` | `/api/invite/required` | **Compatibility** for app versions that predate joining rules. Returns `{ required: boolean }` — `true` for every rule except `open`. New clients use `/api/join/policy`. |
```

Replace the paragraph that begins `When \`INVITE_GATE_ENABLED=true\`, the request body must include` (line ~74) with:

```markdown
The joining rule (`server/joinPolicy.ts#evaluateJoin`) is applied before the account is created, after the mandatory 18+ check:

| Rule | Admitted when | `joinedVia` |
|---|---|---|
| `open` | always | `open` |
| `code` | body has a valid, unused `inviteCode` | `code` |
| `nearby` | body has `joinLatitude` / `joinLongitude` inside the venue radius | `nearby` |
| `nearby_or_code` | a valid `inviteCode` (wins, and is claimed), otherwise the coordinates | `code` or `nearby` |

A refusal is `403 { message, code }` with `code` one of `JOIN_CODE_REQUIRED`, `JOIN_NOT_NEARBY`, `JOIN_NEARBY_OR_CODE_REQUIRED`. `joinLatitude` / `joinLongitude` are proof of presence only: they are never stored, never logged, and are independent of the profile `latitude` / `longitude` / `city`. An invitation code is claimed only when it is what admitted the user; a lost claim race deletes the just-created user and returns `403`. `users.joinedVia` is moderator-only and is not part of any client payload.
```

- [ ] **Step 9: Commit**

```bash
git add server/routes.ts server/index.ts tests/integration/joinPolicy.test.ts docs/01_development/06_api_and_websocket.md
git commit -m "feat(join): enforce the joining rule at sign-up; public policy and nearby-check endpoints"
```

---

### Task 4: Admin endpoints

**Files:**
- Modify: `server/adminRoutes.ts` (imports ~line 21; new routes directly before `const inviteRequestId = z.string().uuid();` ~line 722)
- Modify: `server/storage.ts` (`getAllUsersWithBanStatus` select list ~line 2167)
- Modify: `docs/01_development/06_api_and_websocket.md`
- Test: `tests/integration/adminJoinPolicy.test.ts`

**Interfaces:**
- Consumes: `getJoinPolicy`, `setJoinPolicy` (Task 2).
- Produces (HTTP):
  - `GET /api/admin/join-policy` → `200 JoinPolicy` (with coordinates)
  - `PUT /api/admin/join-policy` body `JoinPolicy` → `200 JoinPolicy`; `400 { message: 'Invalid joining rule', errors: ZodIssue[] }`
  - `GET /api/admin/users` rows gain `joinedVia`

- [ ] **Step 1: Write the failing tests**

Create `tests/integration/adminJoinPolicy.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { seedAdminSession } from "../helpers/admin";
import { storage } from "../../server/storage";
import { adminActionLogs, users } from "@shared/schema";
import { getJoinPolicy } from "../../server/joinPolicy";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });

let adminCookie: string;
let csrf: string;
beforeEach(async () => {
  await resetDb();
  const seeded = await seedAdminSession();
  adminCookie = seeded.adminCookie;
  csrf = await storage.generateCsrfToken(seeded.admin.userId);
});

const VENUE = { venueName: "Riverside Café", latitude: 23.8103, longitude: 90.4125, radiusMeters: 500 };
const put = (body: unknown) =>
  request(app).put("/api/admin/join-policy").set("Cookie", adminCookie).set("X-CSRF-Token", csrf).send(body as object);

describe("authz", () => {
  it("rejects without an admin session", async () => {
    expect((await request(app).get("/api/admin/join-policy")).status).toBe(401);
    expect((await request(app).put("/api/admin/join-policy").send({ rule: "open" })).status).toBe(401);
  });
  it("PUT requires a CSRF token", async () => {
    const r = await request(app).put("/api/admin/join-policy").set("Cookie", adminCookie).send({ rule: "open" });
    expect(r.status).toBe(403);
  });
});

describe("GET /api/admin/join-policy", () => {
  it("returns the effective rule, including coordinates once saved", async () => {
    const before = await request(app).get("/api/admin/join-policy").set("Cookie", adminCookie);
    expect(before.status).toBe(200);
    expect(before.body.rule).toBe("open");
    await put({ rule: "nearby", ...VENUE });
    const after = await request(app).get("/api/admin/join-policy").set("Cookie", adminCookie);
    expect(after.body).toEqual({ rule: "nearby", ...VENUE });
  });
});

describe("PUT /api/admin/join-policy", () => {
  it("saves a valid rule and it takes effect immediately", async () => {
    const r = await put({ rule: "nearby_or_code", ...VENUE });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rule: "nearby_or_code", ...VENUE });
    expect((await getJoinPolicy()).rule).toBe("nearby_or_code");
    expect((await request(app).get("/api/join/policy")).body.rule).toBe("nearby_or_code");
  });

  it("rejects a nearby rule without a venue, naming the missing fields, and stores nothing", async () => {
    const r = await put({ rule: "nearby" });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Invalid joining rule");
    const paths = r.body.errors.map((e: any) => e.path[0]).sort();
    expect(paths).toEqual(["latitude", "longitude", "radiusMeters", "venueName"]);
    expect((await getJoinPolicy()).rule).toBe("open");
  });

  it("rejects an out-of-range radius", async () => {
    expect((await put({ rule: "nearby", ...VENUE, radiusMeters: 50 })).status).toBe(400);
  });

  it("writes an audit entry that does not contain the venue coordinates", async () => {
    await put({ rule: "nearby", ...VENUE });
    const logs = await db.select().from(adminActionLogs);
    expect(logs.length).toBe(1);
    expect(logs[0].action).toBe("update_join_policy");
    expect(logs[0].targetType).toBe("server_settings");
    expect(logs[0].details).toEqual({ rule: "nearby", venueName: "Riverside Café", radiusMeters: 500 });
    expect(JSON.stringify(logs[0])).not.toContain("23.8103");
  });
});

describe("GET /api/admin/users", () => {
  it("shows moderators how each account joined", async () => {
    await db.insert(users).values({ username: "walk_in_user", joinedVia: "nearby" });
    const r = await request(app).get("/api/admin/users").set("Cookie", adminCookie);
    expect(r.status).toBe(200);
    expect(r.body.find((u: any) => u.username === "walk_in_user").joinedVia).toBe("nearby");
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/integration/adminJoinPolicy.test.ts`
Expected: FAIL — the admin routes return 404 and `joinedVia` is undefined.

- [ ] **Step 3: Add the admin routes**

In `server/adminRoutes.ts`, add after the `import { formatCode } from './inviteCodes';` line:

```ts
import { getJoinPolicy, setJoinPolicy } from './joinPolicy';
```

Directly before `const inviteRequestId = z.string().uuid();` add:

```ts
  // ========== JOINING RULE ==========

  // admin_action_logs.target_id is a NOT NULL uuid, and a settings change has no
  // row id to point at — use the nil UUID so the audit write cannot fail.
  const SETTINGS_AUDIT_TARGET_ID = '00000000-0000-0000-0000-000000000000';

  // Full policy INCLUDING the venue coordinates — admin only. The public
  // GET /api/join/policy never returns them.
  app.get('/api/admin/join-policy', requireAdmin, apiLimiter, async (_req, res) => {
    try {
      res.json(await getJoinPolicy());
    } catch (error) {
      console.error('Get join policy error:', error);
      res.status(500).json({ message: 'Failed to load the joining rule' });
    }
  });

  app.put('/api/admin/join-policy', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const admin = (req as any).admin;
      const policy = await setJoinPolicy(req.body, admin.userId);
      // No coordinates in the audit trail: the venue's position stays in one place.
      await storage.logAdminAction({
        adminId: admin.userId,
        action: 'update_join_policy',
        targetType: 'server_settings',
        targetId: SETTINGS_AUDIT_TARGET_ID,
        details: { rule: policy.rule, venueName: policy.venueName, radiusMeters: policy.radiusMeters },
        ipAddress: (req as any).hashedIp,
      });
      res.json(policy);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid joining rule', errors: error.issues });
      }
      console.error('Update join policy error:', error);
      res.status(500).json({ message: 'Failed to save the joining rule' });
    }
  });
```

- [ ] **Step 4: Expose `joinedVia` to moderators**

In `server/storage.ts`, in `getAllUsersWithBanStatus`'s `.select({ ... })` object, add after the `id: users.id,` line:

```ts
        joinedVia: users.joinedVia,
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run tests/integration/adminJoinPolicy.test.ts`
Expected: PASS (9 tests).

`storage.logAdminAction` swallows a failed insert and returns `null`, so a wrong `targetId` type would not throw — the audit test (one row, `action === 'update_join_policy'`) is what catches it.

- [ ] **Step 6: Document**

In `docs/01_development/06_api_and_websocket.md`, directly after the admin invite-request table (line ~64) add:

```markdown
**Admin joining rule** (`server/adminRoutes.ts`; `requireAdmin` + `apiLimiter`, the write also `csrfProtection`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/admin/join-policy` | The effective rule **including** venue `latitude` / `longitude`. |
| `PUT` | `/api/admin/join-policy` | Body: `shared/schema.ts#joinPolicySchema`. Applies immediately (no restart). `400 { message, errors }` on invalid input — the venue name, coordinates and radius (200–100000 m) are all required when the rule is `nearby` or `nearby_or_code`. Writes an `update_join_policy` audit row whose details hold the rule, venue name and radius but not the coordinates. |

`GET /api/admin/users` rows include `joinedVia` (`open` \| `code` \| `nearby` \| `null` for accounts that predate joining rules).
```

- [ ] **Step 7: Commit**

```bash
git add server/adminRoutes.ts server/storage.ts tests/integration/adminJoinPolicy.test.ts docs/01_development/06_api_and_websocket.md
git commit -m "feat(join): admin read/write for the joining rule; joinedVia in the admin user list"
```

---

### Task 5: Knowledge base, full verification

**Files:**
- Modify: `CLAUDE.md`, `docs/04_database/02_schema_and_tables.md`, `docs/08_security/04_privacy_and_gdpr.md`, `docs/01_development/02_repo_structure.md`, `docs/00_overview/04_roadmap.md`, `docs/03_hosting/07_go_live_checklist.md`

**Interfaces:** none (documentation and verification).

- [ ] **Step 1: `CLAUDE.md`**

In the Environment Variables section, replace the first sentence of the `INVITE_GATE_ENABLED` bullet (`- \`INVITE_GATE_ENABLED\` - closed-beta invite gate on \`POST /api/users/anonymous\`.`) with:

```markdown
- `INVITE_GATE_ENABLED` - the **initial** joining rule only. The live rule is stored in `server_settings` (`join_policy`) and set in the admin panel's Joining tab; once an admin saves one, this variable is ignored. With nothing saved: truthy → rule `code` (invite code required at `POST /api/users/anonymous`), otherwise `open`. See "Joining rules" under Key Patterns.
```

In Key Patterns, after the "Pro Tier (Phase 1)" section, add:

```markdown
### Joining rules (who may create an account)
- `server/joinPolicy.ts` owns everything: `getJoinPolicy()` (stored rule, else derived from `INVITE_GATE_ENABLED`), `evaluateJoin()` (the whole rule table, pure), `isNearby()` / `distanceMeters()` (haversine — deliberately not PostGIS).
- Rules: `open`, `code`, `nearby`, `nearby_or_code` (`shared/schema.ts#JOIN_RULES`). `nearby_or_code` means **either** — a valid code wins and is claimed, otherwise the visitor must be inside the venue radius.
- Location is checked **once, at sign-up**, from the body's `joinLatitude` / `joinLongitude`. Those are proof of presence only: never stored, never logged, never copied into the profile location.
- `users.joinedVia` (`open` | `code` | `nearby` | null) is moderator-only — the sanitizers are allowlists, so it never reaches a client; it is in `GET /api/admin/users`.
- Venue coordinates leave the server only through `GET /api/admin/join-policy`. `GET /api/join/policy` and the admin audit row omit them; `POST /api/join/check` answers yes/no, never a distance.
- **Location can be faked** (mock locations, third-party clients). The nearby rule is a convenience, not access control. coffeeshop.chat itself stays on `code`: its Terms §2.2 name invitations as the 18+ control.
- `GET /api/invite/required` survives for installed app versions and reports `rule !== 'open'`.
```

- [ ] **Step 2: Database doc**

In `docs/04_database/02_schema_and_tables.md`, add `joined_via` as the last row of the `users` column table (the table under `### \`users\``, which ends just before `### \`user_interests\``):

```markdown
| `joined_via` | varchar(10) | `open` \| `code` \| `nearby` — how the account passed the joining rule. Null on rows that predate it. Moderator-only; never in client payloads. |
```

and add a new table section at the end of the file:

```markdown
### `server_settings`

Runtime settings an admin can change without a restart. One row per key.

| Column | Type | Notes |
|---|---|---|
| `key` | text, PK | `join_policy` is the only key today |
| `value` | jsonb | Validated by the key's Zod schema on every read and write (`shared/schema.ts#joinPolicySchema`) |
| `updated_at` | timestamp | |
| `updated_by` | uuid, nullable | Admin's user id. No foreign key, so erasing an admin never blocks |

A missing or invalid `join_policy` row means "use `INVITE_GATE_ENABLED`".
```

- [ ] **Step 3: Privacy doc**

In `docs/08_security/04_privacy_and_gdpr.md`, add a new section at the end of the file (after `## 12. Breach Notification`):

```markdown
## 13. Joining by Location

When a server's joining rule is `nearby` or `nearby_or_code`, a newcomer may offer their device position (`joinLatitude` / `joinLongitude`) as proof of being at the venue. That position is compared with the venue radius in memory and discarded: it is not written to the database, not logged, and not used as the profile location (which the user still chooses separately and which is stored rounded to 0.001°). The server records only *that* the account joined by location (`users.joined_via = 'nearby'`).

Limits: a device position can be faked, so this is a convenience for real visitors, not access control. A server whose published Terms treat invitations as its age control (coffeeshop.chat's do, §2.2) must keep the `code` rule, or change its Terms and Privacy Policy first.
```

- [ ] **Step 4: Repo structure, roadmap, go-live checklist**

In `docs/01_development/02_repo_structure.md`, add to the `server/` listing next to `inviteCodes.ts`:

```markdown
├── joinPolicy.ts            # Joining rule: stored policy (server_settings), evaluateJoin, haversine nearby check
```

In `docs/00_overview/04_roadmap.md`, add this row directly after the row that begins `| 30-day session lifetime | Done |`:

```markdown
| Joining rules (server) | Done | Per-server rule set at runtime: open / code / nearby / nearby-or-code; location checked once at sign-up. Admin tab, web and mobile sign-up follow in plans 2–3 |
```

In `docs/03_hosting/07_go_live_checklist.md`, replace the whole line that begins `- ☐ **Invite gate:**` (it quotes the old start-up log text, which Task 3 changed) with:

```markdown
- ☐ **Joining rule:** set `INVITE_GATE_ENABLED=true` for the first boot and mint invite codes (`scripts/mintInviteCodes.ts --count N`) — distribute one per invitee. Without it, signup is open to anyone with the URL. The rule can later be changed in the admin panel (Joining tab), which then overrides this variable. **After boot, confirm the startup log line reads `Joining rule: CODE — signup is restricted` and `GET /api/join/policy` returns `"rule":"code"`** — the variable matches truthy values but a typo still fails open, so verify it (audit A3).
```

- [ ] **Step 5: Full verification**

```bash
npm run check
npm run lint
npm run build
npm audit --audit-level=high
npm test
(cd mobile && npx tsc --noEmit)
```

Expected: every command exits 0; `npm test` reports all files passed. A single `ETIMEDOUT` in an unrelated supertest file is a known intermittent — re-run that file alone (`npx vitest run <file>`) and then the suite once more; do not accept a failure in `joinPolicy`, `adminJoinPolicy` or `inviteGate`.

- [ ] **Step 6: Manual check against a running server**

```bash
PORT=5001 INVITE_GATE_ENABLED=true npm run dev
```

In a second terminal:

```bash
curl -s localhost:5001/api/join/policy
curl -s localhost:5001/api/invite/required
```

Expected: `{"rule":"code","venueName":null,"radiusMeters":null}` and `{"required":true}`; the server log shows `Joining rule: CODE — signup is restricted`. Stop the server.

- [ ] **Step 7: Commit**

```bash
git add CLAUDE.md docs/04_database/02_schema_and_tables.md docs/08_security/04_privacy_and_gdpr.md docs/01_development/02_repo_structure.md docs/00_overview/04_roadmap.md docs/03_hosting/07_go_live_checklist.md
git commit -m "docs(join): knowledge base for joining rules (server)"
```

---

## Deploy note

Production's migrate step runs `db:push --force`: it creates the empty `server_settings` table and adds the nullable `users.joined_via` column. No data is changed, and with no stored rule production keeps its current `code` behaviour.

**Deploy order (found during Task 1).** Deploy `main` as it stood before this branch **first**. That deploy drops the empty `bean_orders` table (removed from the schema in #108). If `bean_orders` still exists when this branch's schema is pushed, drizzle-kit sees one table gone and one new table (`server_settings`) and stops to ask whether it is a rename — an interactive question `--force` does not answer, so the no-TTY migrate step fails. The same applies to any developer database that predates #108: add the table and column by SQL (`CREATE TABLE IF NOT EXISTS server_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamp NOT NULL DEFAULT now(), updated_by uuid); ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_via varchar(10);`) or drop `bean_orders` before pushing.
