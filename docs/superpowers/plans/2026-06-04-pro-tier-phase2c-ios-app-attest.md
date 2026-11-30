# Pro Tier — Phase 2c: iOS App Attest (Server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let genuine iOS app instances pass the Bean-earning attestation gate via Apple App Attest — a server-side challenge/registration flow + a per-assertion verifier behind the existing `AttestationVerifier` seam — so iOS earns Beans on the same terms as Android (RN iOS module deferred).

**Architecture:** App Attest is two-step and stateful: a one-time **key registration** (server-issued challenge → Apple-CA-verified attestation → store public key + signCount) and a **per-duel assertion** (signature over `SHA-256(nonce)` verified with the stored key). A new `CompositeAttestationVerifier` routes `verify()` by platform to `PlayIntegrityVerifier` (android, unchanged) or `AppAttestVerifier` (ios). The CBOR/X.509/Apple-CA crypto comes from a vetted library behind an injectable seam; our policy (app-id, nonce, user-binding, counter rollback) is ours and unit-tested. Fail-closed everywhere.

**Tech Stack:** TypeScript, Express, Drizzle ORM (PostgreSQL), Zod, Vitest + supertest. A vetted App Attest library (e.g. `node-app-attest` / `appattest-checker`) wrapped behind injected `verifyAttestation`/`verifyAssertion`.

**Spec:** `docs/superpowers/specs/2026-06-04-pro-tier-phase2c-ios-app-attest-design.md`

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `shared/schema.ts` | `appAttestKeys` + `appAttestChallenges` tables; `createAppAttestChallengeSchema` (none — challenge has no body) / `appAttestRegisterSchema` (zod) | 1, 6 |
| `server/storage.ts` | `createAppAttestKey`, `getAppAttestKey`, `advanceAppAttestSignCount`, `createAppAttestChallenge`, `consumeAppAttestChallenge` | 2 |
| `server/appAttestVerifier.ts` | `AppAttestVerifier` (assertions, behind the seam) + `AppAttestKeyStore` + `VerifyAssertion` types | 3 |
| `server/appleAppAttest.ts` | `makeAppleAppAttest()` library glue + `VerifyAttestation` type + settable route config (`get/setAppAttestConfig`) | 4 |
| `server/attestation.ts` | `CompositeAttestationVerifier` + rewritten `initAttestation()` | 5 |
| `server/iosAttestationRoutes.ts` | `registerIosAttestationRoutes()` — challenge + register endpoints | 6 |
| `server/routes.ts` | register the iOS attestation routes | 6 |
| `server/index.ts` | unchanged (already calls `initAttestation()`) | — |
| `.env.example`, `CLAUDE.md`, `docs/**` | config + endpoints + roadmap | 7 |

**Anchors to copy patterns from:** `server/playIntegrityVerifier.ts` (injectable seam, fail-closed), `server/beanPurchaseRoutes.ts` (route registration + `get/setPaymentGateway` swappable singleton), `server/attestation.ts` (seam + `initAttestation`), `tests/helpers/testDb.ts` (`pool`, `db`, `resetDb`), `tests/integration/beanPurchase.test.ts` (`seedUser`, `csrf` helpers).

**Test infra reminder:** integration tests seed users directly via `db.insert(users)` + `storage.createAnonymousSession` (the `seedUser` helper) and fetch a CSRF token via `GET /api/csrf-token`. Copy both helpers verbatim into the new test file.

---

## Task 1: Schema — `app_attest_keys` + `app_attest_challenges` tables

**Files:**
- Modify: `shared/schema.ts`
- Run: `bash scripts/setup-test-db.sh`

- [ ] **Step 1: Add the two tables to `shared/schema.ts`**

Find the imports at the top of `shared/schema.ts` and confirm `pgTable, uuid, varchar, text, integer, timestamp, index, unique, sql` are imported (they are — used by existing tables like `beanOrders`). Add these two table definitions near the other Pro/Beans tables (after `beanOrders`):

```ts
// Apple App Attest registered device keys (Phase 2c). One row per attested key;
// a keyId is device-bound (globally unique). publicKey + signCount are extracted
// from the verified attestation and used to verify per-duel assertions.
export const appAttestKeys = pgTable("app_attest_keys", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyId: varchar("key_id", { length: 256 }).notNull(),
  publicKey: text("public_key").notNull(),
  signCount: integer("sign_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
}, (t) => [
  unique("app_attest_keys_key_id_uq").on(t.keyId),
  index("app_attest_keys_user_idx").on(t.userId),
]);

// One-time server-issued challenges binding an App Attest attestation to this user.
// Consumed (deleted) on register; short TTL.
export const appAttestChallenges = pgTable("app_attest_challenges", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  challenge: varchar("challenge", { length: 128 }).notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  unique("app_attest_challenges_challenge_uq").on(t.challenge),
  index("app_attest_challenges_user_idx").on(t.userId),
]);

export type AppAttestKey = typeof appAttestKeys.$inferSelect;
export type AppAttestChallenge = typeof appAttestChallenges.$inferSelect;
```

- [ ] **Step 2: Add the register-request Zod schema**

Near the other request schemas (e.g. `createBeanOrderSchema`), add:

```ts
// POST /api/attestation/ios/register body. The challenge endpoint takes no body.
export const appAttestRegisterSchema = z.object({
  keyId: z.string().min(1).max(256),
  attestation: z.string().min(1),     // base64 CBOR attestation object
  challenge: z.string().min(1).max(128),
});
```

- [ ] **Step 3: Type-check**

Run: `npm run check`
Expected: PASS (0 errors). New tables/types don't break existing code.

- [ ] **Step 4: Push the new tables to the test DB**

Run: `bash scripts/setup-test-db.sh`
Expected: completes; `app_attest_keys` and `app_attest_challenges` now exist in `geowhisper_test`. (New tables are additive — `db:push` applies them with no truncate prompt.)

- [ ] **Step 5: Commit**

```bash
git add shared/schema.ts
git commit -m "feat(schema): app_attest_keys + app_attest_challenges tables (Phase 2c)"
```

---

## Task 2: Storage methods + tests

**Files:**
- Modify: `server/storage.ts`
- Test: `tests/integration/appAttestStorage.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/integration/appAttestStorage.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { storage } from "../../server/storage";

beforeEach(async () => { await resetDb(); });

async function seedUserId(username: string): Promise<string> {
  const [u] = await db.insert(users).values({ username, isRegistered: true }).returning();
  return u.id;
}

describe("app attest key storage", () => {
  it("creates a key and reads it back", async () => {
    const userId = await seedUserId("aa_create");
    await storage.createAppAttestKey({ userId, keyId: "k1", publicKey: "PUB", signCount: 0 });
    const key = await storage.getAppAttestKey("k1");
    expect(key?.userId).toBe(userId);
    expect(key?.publicKey).toBe("PUB");
    expect(key?.signCount).toBe(0);
  });

  it("same-user re-attest upserts publicKey/signCount", async () => {
    const userId = await seedUserId("aa_upsert");
    await storage.createAppAttestKey({ userId, keyId: "k2", publicKey: "OLD", signCount: 5 });
    await storage.createAppAttestKey({ userId, keyId: "k2", publicKey: "NEW", signCount: 0 });
    const key = await storage.getAppAttestKey("k2");
    expect(key?.publicKey).toBe("NEW");
    expect(key?.signCount).toBe(0);
  });

  it("advanceAppAttestSignCount: equal and forward succeed, rollback fails", async () => {
    const userId = await seedUserId("aa_counter");
    await storage.createAppAttestKey({ userId, keyId: "k3", publicKey: "PUB", signCount: 3 });
    expect(await storage.advanceAppAttestSignCount("k3", 3)).toBe(true);  // equal (idempotent retry)
    expect(await storage.advanceAppAttestSignCount("k3", 5)).toBe(true);  // forward
    expect(await storage.advanceAppAttestSignCount("k3", 4)).toBe(false); // rollback < 5
    expect((await storage.getAppAttestKey("k3"))?.signCount).toBe(5);
    expect(await storage.advanceAppAttestSignCount("missing", 1)).toBe(false);
  });

  it("consumeAppAttestChallenge is single-use and user-scoped and expiry-checked", async () => {
    const userId = await seedUserId("aa_chal");
    const other = await seedUserId("aa_chal_other");
    await storage.createAppAttestChallenge({ challenge: "C1", userId, expiresAt: new Date(Date.now() + 60_000) });
    expect(await storage.consumeAppAttestChallenge("C1", other)).toBe(false); // wrong user
    expect(await storage.consumeAppAttestChallenge("C1", userId)).toBe(true); // consumed
    expect(await storage.consumeAppAttestChallenge("C1", userId)).toBe(false); // already used

    await storage.createAppAttestChallenge({ challenge: "C2", userId, expiresAt: new Date(Date.now() - 1) });
    expect(await storage.consumeAppAttestChallenge("C2", userId)).toBe(false); // expired
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/integration/appAttestStorage.test.ts`
Expected: FAIL — `storage.createAppAttestKey is not a function`.

- [ ] **Step 3: Implement the storage methods**

In `server/storage.ts`: add `appAttestKeys, appAttestChallenges` to the `@shared/schema` import, and confirm `sql` is imported from `drizzle-orm` (it is). Add these methods to the `DatabaseStorage` class (near the bean-order methods):

```ts
async createAppAttestKey(input: { userId: string; keyId: string; publicKey: string; signCount: number }): Promise<void> {
  await db.insert(appAttestKeys)
    .values({ userId: input.userId, keyId: input.keyId, publicKey: input.publicKey, signCount: input.signCount })
    .onConflictDoUpdate({
      target: appAttestKeys.keyId,
      set: { publicKey: input.publicKey, signCount: input.signCount, lastUsedAt: new Date() },
    });
}

async getAppAttestKey(keyId: string): Promise<{ id: string; userId: string; keyId: string; publicKey: string; signCount: number } | undefined> {
  const [row] = await db.select().from(appAttestKeys).where(eq(appAttestKeys.keyId, keyId));
  return row || undefined;
}

// Race-safe counter advance: succeeds on equal-or-forward (idempotent retries),
// fails on a strictly-decreasing count (cloned/rolled-back key) or a missing key.
async advanceAppAttestSignCount(keyId: string, newCount: number): Promise<boolean> {
  const [row] = await db.update(appAttestKeys)
    .set({ signCount: newCount, lastUsedAt: new Date() })
    .where(and(eq(appAttestKeys.keyId, keyId), lte(appAttestKeys.signCount, newCount)))
    .returning({ id: appAttestKeys.id });
  return !!row;
}

async createAppAttestChallenge(input: { challenge: string; userId: string; expiresAt: Date }): Promise<void> {
  await db.insert(appAttestChallenges).values(input);
}

// Atomic single-use: deletes and returns true only if a live challenge for this user existed.
async consumeAppAttestChallenge(challenge: string, userId: string): Promise<boolean> {
  const [row] = await db.delete(appAttestChallenges)
    .where(and(
      eq(appAttestChallenges.challenge, challenge),
      eq(appAttestChallenges.userId, userId),
      gt(appAttestChallenges.expiresAt, new Date()),
    ))
    .returning({ id: appAttestChallenges.id });
  return !!row;
}
```

Confirm `and, eq, gt, lte` are imported from `drizzle-orm` at the top of `server/storage.ts` — add any missing (`lte`, `gt`) to the existing drizzle-orm import.

If `IStorage` interface declares the public method surface, add the five signatures there too (match the style of the existing `claimOrderPaid` declaration).

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/integration/appAttestStorage.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/appAttestStorage.test.ts
git commit -m "feat(storage): app attest key + challenge methods (Phase 2c)"
```

---

## Task 3: `AppAttestVerifier` (assertion policy, behind the seam) + tests

**Files:**
- Create: `server/appAttestVerifier.ts`
- Test: `tests/unit/appAttestVerifier.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/appAttestVerifier.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createHash } from "crypto";
import { AppAttestVerifier, type AppAttestKeyStore, type VerifyAssertion } from "../../server/appAttestVerifier";

const APP_ID = "TEAMID1234.chat.coffeeshop.app";
const USER = "user-1";
const NONCE = "noncevalue";

function tokenFor(keyId: string, assertion: string): string {
  return Buffer.from(JSON.stringify({ keyId, assertion }), "utf8").toString("base64");
}

// A keyStore stub with one registered key owned by USER.
function keyStore(over: Partial<AppAttestKeyStore> = {}): AppAttestKeyStore & { advanced: number[] } {
  const advanced: number[] = [];
  return {
    advanced,
    get: async (keyId) => (keyId === "k1" ? { userId: USER, publicKey: "PUB", signCount: 2 } : undefined),
    advanceSignCount: async (_keyId, n) => { advanced.push(n); return n >= 2; }, // mimic rollback rule vs stored 2
    ...over,
  };
}

const okAssertion: VerifyAssertion = async () => ({ signCount: 3 });

describe("AppAttestVerifier", () => {
  it("returns true for a valid ios assertion and advances the counter", async () => {
    const ks = keyStore();
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: ks, verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).toBe(true);
    expect(ks.advanced).toEqual([3]);
  });

  it("passes clientDataHash = sha256(nonce) and the configured appId to verifyAssertion", async () => {
    let seen: any = null;
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: async (a) => { seen = a; return { signCount: 3 }; } });
    await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE);
    expect(seen.expectedAppId).toBe(APP_ID);
    expect(seen.publicKey).toBe("PUB");
    expect(Buffer.isBuffer(seen.clientDataHash)).toBe(true);
    expect(seen.clientDataHash.equals(createHash("sha256").update(NONCE).digest())).toBe(true);
  });

  it("returns false for a non-ios platform", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "android", USER, NONCE)).toBe(false);
  });

  it("returns false for an unparseable token", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify("@@not-base64-json@@", "ios", USER, NONCE)).toBe(false);
  });

  it("returns false for an unknown keyId", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("nope", "ASSERT"), "ios", USER, NONCE)).toBe(false);
  });

  it("returns false when the key belongs to another user", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", "someone-else", NONCE)).toBe(false);
  });

  it("returns false when verifyAssertion throws (bad signature / app-id)", async () => {
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: keyStore(), verifyAssertion: async () => { throw new Error("bad sig"); } });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).toBe(false);
  });

  it("returns false on counter rollback (advanceSignCount false)", async () => {
    const ks = keyStore({ advanceSignCount: async () => false });
    const v = new AppAttestVerifier({ appId: APP_ID, keyStore: ks, verifyAssertion: okAssertion });
    expect(await v.verify(tokenFor("k1", "ASSERT"), "ios", USER, NONCE)).toBe(false);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/unit/appAttestVerifier.test.ts`
Expected: FAIL — cannot find module `../../server/appAttestVerifier`.

- [ ] **Step 3: Implement `server/appAttestVerifier.ts`**

```ts
import { createHash } from "crypto";
import type { AttestationVerifier, AttestationPlatform } from "./attestation";

/** The subset of a registered App Attest key the verifier needs. */
export interface AppAttestKeyStore {
  get(keyId: string): Promise<{ userId: string; publicKey: string; signCount: number } | undefined>;
  /** Advance to newCount. Returns false on rollback (new < stored) or missing key. */
  advanceSignCount(keyId: string, newCount: number): Promise<boolean>;
}

/** Library-backed, injected. Verifies the CBOR assertion's signature over
 *  clientDataHash with publicKey and checks the App ID / RP-ID. Throws on any
 *  invalid assertion; returns the assertion's signCount. */
export type VerifyAssertion = (args: {
  assertion: string;
  publicKey: string;
  clientDataHash: Buffer;
  expectedAppId: string;
}) => Promise<{ signCount: number }>;

/** Real iOS attestation (per-duel assertion). Mirrors PlayIntegrityVerifier:
 *  injected crypto, our policy, fail closed. REPLAY SAFETY note carried from 2b —
 *  the assertion binds to one (user, duel) via the nonce and earning is idempotent;
 *  the counter rollback check adds cloned-key detection. */
export class AppAttestVerifier implements AttestationVerifier {
  constructor(private readonly opts: { appId: string; keyStore: AppAttestKeyStore; verifyAssertion: VerifyAssertion }) {}

  async verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean> {
    if (platform !== "ios") return false;

    let keyId: string, assertion: string;
    try {
      const parsed = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
      keyId = parsed.keyId; assertion = parsed.assertion;
      if (typeof keyId !== "string" || typeof assertion !== "string") return false;
    } catch {
      return false; // unparseable token → fail closed
    }

    const key = await this.opts.keyStore.get(keyId);
    if (!key || key.userId !== userId) return false; // unknown key or borrowed from another user

    const clientDataHash = createHash("sha256").update(nonce).digest();
    let result: { signCount: number };
    try {
      result = await this.opts.verifyAssertion({ assertion, publicKey: key.publicKey, clientDataHash, expectedAppId: this.opts.appId });
    } catch (e) {
      console.warn("[attestation] App Attest assertion verify failed:", (e as Error).message);
      return false; // bad signature / app-id → fail closed
    }

    return this.opts.keyStore.advanceSignCount(keyId, result.signCount); // false on rollback
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/unit/appAttestVerifier.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add server/appAttestVerifier.ts tests/unit/appAttestVerifier.test.ts
git commit -m "feat(attestation): AppAttestVerifier assertion policy (Phase 2c)"
```

---

## Task 4: `appleAppAttest.ts` — library glue + settable route config

**Files:**
- Create: `server/appleAppAttest.ts`
- Modify: `package.json` (add the library)

**Note:** the library glue is the analog of `makeGooglePlayIntegrityDecode` — thin, NOT unit-tested against live Apple. It must conform to OUR injected types (`VerifyAssertion` from Task 3, `VerifyAttestation` defined here) regardless of the exact library. The settable config (`get/setAppAttestConfig`) mirrors `get/setPaymentGateway` so the routes (Task 6) are testable without env vars.

- [ ] **Step 1: Evaluate and install a vetted App Attest library**

Pick a maintained library that verifies App Attest attestations and assertions and handles the current Apple App Attest root CA. Evaluate `node-app-attest` and `appattest-checker` (check: recent maintenance, TypeScript types, exposes both attestation and assertion verification, returns the public key + counter). Install the chosen one:

```bash
npm install <chosen-app-attest-library>
```

Expected: it appears in `package.json` dependencies. If neither library meets the bar, fall back to `npm install cbor @peculiar/x509` and implement the verification in the wrapper below — but the same exported `verifyAttestation`/`verifyAssertion` shapes apply, so nothing downstream changes.

- [ ] **Step 2: Implement `server/appleAppAttest.ts`**

Adapt the library calls to the chosen package's actual API; keep the exported shapes exactly as below.

```ts
import type { VerifyAssertion } from "./appAttestVerifier";
// import { verifyAttestation as libVerifyAttestation, verifyAssertion as libVerifyAssertion } from "<chosen-app-attest-library>";

/** Library-backed, injected. Verifies the attestation cert chain to Apple's App
 *  Attest root, the nonce (derived from the challenge), the App ID / RP-ID and the
 *  keyId. Throws on any failure; returns the attested public key + initial counter. */
export type VerifyAttestation = (args: {
  attestation: string;
  keyId: string;
  challenge: string;
  expectedAppId: string;
  allowDevelopment: boolean;
}) => Promise<{ publicKey: string; signCount: number }>;

/** Build the real Apple-backed verifiers. Adapt the body to the chosen library;
 *  the returned shapes conform to VerifyAttestation / VerifyAssertion. Not
 *  unit-tested against live Apple (mirrors makeGooglePlayIntegrityDecode). */
export function makeAppleAppAttest(appId: string, opts: { allowDevelopment: boolean }): {
  verifyAttestation: VerifyAttestation;
  verifyAssertion: VerifyAssertion;
} {
  const verifyAttestation: VerifyAttestation = async ({ attestation, keyId, challenge, expectedAppId, allowDevelopment }) => {
    // EXAMPLE shape — replace with the chosen library's call. It must:
    //  - decode the CBOR attestation, validate the X.509 chain to Apple's root,
    //  - check the nonce == SHA-256(authData || SHA-256(challenge)) per Apple,
    //  - check rpIdHash == SHA-256(expectedAppId) and the credentialId == keyId,
    //  - reject the 'appattestdevelop' aaguid unless allowDevelopment,
    //  - return the leaf public key + the initial counter.
    const res = await libVerifyAttestation({
      attestation: Buffer.from(attestation, "base64"),
      keyId, challenge, appId: expectedAppId, allowDevelopment,
    });
    return { publicKey: res.publicKeyPem ?? res.publicKey, signCount: res.signCount ?? 0 };
  };

  const verifyAssertion: VerifyAssertion = async ({ assertion, publicKey, clientDataHash, expectedAppId }) => {
    const res = await libVerifyAssertion({
      assertion: Buffer.from(assertion, "base64"),
      publicKey, clientDataHash, appId: expectedAppId,
    });
    return { signCount: res.signCount };
  };

  return { verifyAttestation, verifyAssertion };
}

/** Settable App Attest config for the registration routes (mirrors get/setPaymentGateway).
 *  initAttestation() installs the real one when APP_ATTEST_APP_ID is set; tests inject a fake;
 *  null => not configured (routes return 503). */
export interface AppAttestConfig { appId: string; verifyAttestation: VerifyAttestation; }
let appAttestConfig: AppAttestConfig | null = null;
export function getAppAttestConfig(): AppAttestConfig | null { return appAttestConfig; }
export function setAppAttestConfig(c: AppAttestConfig | null): void { appAttestConfig = c; }
```

- [ ] **Step 3: Type-check**

Run: `npm run check`
Expected: PASS once the library import is wired (or the cbor/@peculiar fallback is implemented). Note: there is no unit test for this file by design.

- [ ] **Step 4: Commit**

```bash
git add server/appleAppAttest.ts package.json package-lock.json
git commit -m "feat(attestation): Apple App Attest library glue + route config seam (Phase 2c)"
```

---

## Task 5: `CompositeAttestationVerifier` + rewritten `initAttestation()` + tests

**Files:**
- Modify: `server/attestation.ts`
- Test: `tests/unit/compositeAttestation.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/compositeAttestation.test.ts`:

```ts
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/unit/compositeAttestation.test.ts`
Expected: FAIL — `CompositeAttestationVerifier` is not exported.

- [ ] **Step 3: Implement in `server/attestation.ts`**

Add the composite class (after `StubAttestationVerifier`):

```ts
/** Routes verify() by platform to the configured sub-verifier; fail-closed for a
 *  platform with no verifier. Lets the single global seam serve both platforms. */
export class CompositeAttestationVerifier implements AttestationVerifier {
  constructor(private readonly sub: { android?: AttestationVerifier; ios?: AttestationVerifier }) {}
  async verify(token: string, platform: AttestationPlatform, userId: string, nonce: string): Promise<boolean> {
    const v = platform === "android" ? this.sub.android : platform === "ios" ? this.sub.ios : undefined;
    if (!v) return false;
    return v.verify(token, platform, userId, nonce);
  }
}
```

Rewrite `initAttestation()` (replace the existing function body) to build both sub-verifiers and install the composite:

```ts
import { AppAttestVerifier, type AppAttestKeyStore } from "./appAttestVerifier";
import { makeAppleAppAttest, setAppAttestConfig } from "./appleAppAttest";
import { storage } from "./storage";
// (keep the existing PlayIntegrityVerifier / makeGooglePlayIntegrityDecode imports)

/** Wire the real per-platform verifiers from env; install a composite. Leaves the
 *  fail-closed stub if neither platform is configured. Call once at startup. */
export function initAttestation(): void {
  let android: AttestationVerifier | undefined;
  let ios: AttestationVerifier | undefined;

  const sa = process.env.PLAY_INTEGRITY_SA_JSON;
  const pkg = process.env.ANDROID_PACKAGE_NAME;
  if (sa && pkg) {
    try {
      android = new PlayIntegrityVerifier({ packageName: pkg, decode: makeGooglePlayIntegrityDecode(sa, pkg) });
      console.log("[attestation] Play Integrity verifier active for", pkg);
    } catch (e) {
      console.error("[attestation] failed to init Play Integrity verifier; android stays fail-closed:", (e as Error).message);
    }
  }

  const appId = process.env.APP_ATTEST_APP_ID;
  if (appId) {
    try {
      const allowDevelopment = process.env.APP_ATTEST_ALLOW_DEVELOPMENT === "true" && process.env.NODE_ENV !== "production";
      const { verifyAttestation, verifyAssertion } = makeAppleAppAttest(appId, { allowDevelopment });
      const keyStore: AppAttestKeyStore = {
        get: (keyId) => storage.getAppAttestKey(keyId).then((k) => k && { userId: k.userId, publicKey: k.publicKey, signCount: k.signCount }),
        advanceSignCount: (keyId, n) => storage.advanceAppAttestSignCount(keyId, n),
      };
      ios = new AppAttestVerifier({ appId, keyStore, verifyAssertion });
      setAppAttestConfig({ appId, verifyAttestation });
      console.log("[attestation] App Attest verifier active for", appId);
    } catch (e) {
      console.error("[attestation] failed to init App Attest verifier; ios stays fail-closed:", (e as Error).message);
    }
  }

  if (android || ios) {
    setAttestationVerifier(new CompositeAttestationVerifier({ android, ios }));
  } else if (process.env.NODE_ENV === "production") {
    console.warn("[attestation] no attestation verifier configured — Bean earning DISABLED.");
  }
}
```

Note: the `get` adapter returns `k && {...}` which is `false`-y `undefined`-compatible — confirm the return type matches `AppAttestKeyStore.get`'s `… | undefined` (TypeScript: `k ? {...} : undefined`). If tsc complains, write it as `.then((k) => k ? { userId: k.userId, publicKey: k.publicKey, signCount: k.signCount } : undefined)`.

- [ ] **Step 4: Run the test + full type-check**

Run: `npx vitest run tests/unit/compositeAttestation.test.ts`
Expected: PASS (3 tests).
Run: `npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/attestation.ts tests/unit/compositeAttestation.test.ts
git commit -m "feat(attestation): CompositeAttestationVerifier + dual-platform initAttestation (Phase 2c)"
```

---

## Task 6: `iosAttestationRoutes.ts` — challenge + register endpoints + tests

**Files:**
- Create: `server/iosAttestationRoutes.ts`
- Modify: `server/routes.ts` (register the routes)
- Test: `tests/integration/iosAttestation.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/integration/iosAttestation.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, appAttestKeys } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";
import { setAppAttestConfig, type VerifyAttestation } from "../../server/appleAppAttest";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });
afterEach(() => setAppAttestConfig(null));

async function seedUser(username: string, registered = true) {
  const [user] = await db.insert(users).values({ username, isRegistered: registered }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}
const okAttestation: VerifyAttestation = async () => ({ publicKey: "PUB", signCount: 0 });
function configure(verify: VerifyAttestation = okAttestation) {
  setAppAttestConfig({ appId: "TEAMID.chat.coffeeshop.app", verifyAttestation: verify });
}

async function getChallenge(token: string): Promise<string> {
  const res = await request(app).post("/api/attestation/ios/challenge")
    .set("Cookie", `sessionToken=${token}`).set("x-csrf-token", await csrf(token)).send({});
  return res.body.challenge as string;
}

describe("POST /api/attestation/ios/challenge", () => {
  it("503 when App Attest is unconfigured", async () => {
    setAppAttestConfig(null);
    const { sessionToken } = await seedUser("c_noconf");
    const res = await request(app).post("/api/attestation/ios/challenge")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({});
    expect(res.status).toBe(503);
  });
  it("issues a challenge when configured", async () => {
    configure();
    const { sessionToken } = await seedUser("c_ok");
    const res = await request(app).post("/api/attestation/ios/challenge")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({});
    expect(res.status).toBe(200);
    expect(typeof res.body.challenge).toBe("string");
    expect(res.body.challenge.length).toBeGreaterThan(20);
  });
});

describe("POST /api/attestation/ios/register", () => {
  it("registers a key for a valid attestation + challenge", async () => {
    configure();
    const { user, sessionToken } = await seedUser("r_ok");
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-1", attestation: "ATT", challenge });
    expect(res.status).toBe(200);
    expect(res.body.registered).toBe(true);
    const [row] = await db.select().from(appAttestKeys).where(eq(appAttestKeys.keyId, "key-1"));
    expect(row.userId).toBe(user.id);
    expect(row.publicKey).toBe("PUB");
  });

  it("400 when the challenge is missing/already used", async () => {
    configure();
    const { sessionToken } = await seedUser("r_badchal");
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-x", attestation: "ATT", challenge: "never-issued" });
    expect(res.status).toBe(400);
  });

  it("400 when the attestation is invalid (verifyAttestation throws)", async () => {
    configure(async () => { throw new Error("bad attestation"); });
    const { sessionToken } = await seedUser("r_badatt");
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-2", attestation: "ATT", challenge });
    expect(res.status).toBe(400);
  });

  it("409 when the keyId is already owned by another user", async () => {
    configure();
    const other = await seedUser("r_owner");
    await storage.createAppAttestKey({ userId: other.user.id, keyId: "shared-key", publicKey: "P", signCount: 0 });
    const { sessionToken } = await seedUser("r_thief");
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "shared-key", attestation: "ATT", challenge });
    expect(res.status).toBe(409);
  });

  it("same-user re-attest upserts (200)", async () => {
    configure(async () => ({ publicKey: "PUB2", signCount: 0 }));
    const { user, sessionToken } = await seedUser("r_reattest");
    await storage.createAppAttestKey({ userId: user.id, keyId: "key-3", publicKey: "OLD", signCount: 9 });
    const challenge = await getChallenge(sessionToken);
    const res = await request(app).post("/api/attestation/ios/register")
      .set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken))
      .send({ keyId: "key-3", attestation: "ATT", challenge });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(appAttestKeys).where(eq(appAttestKeys.keyId, "key-3"));
    expect(row.publicKey).toBe("PUB2");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/integration/iosAttestation.test.ts`
Expected: FAIL — the routes return 404 (not registered yet), and `setAppAttestConfig` import resolves but routes don't exist.

- [ ] **Step 3: Implement `server/iosAttestationRoutes.ts`**

```ts
import type { Express, RequestHandler } from "express";
import { randomBytes } from "crypto";
import { storage } from "./storage";
import { getAppAttestConfig } from "./appleAppAttest";
import { appAttestRegisterSchema } from "@shared/schema";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function registerIosAttestationRoutes(app: Express, deps: {
  authenticateSession: RequestHandler; csrfProtection: RequestHandler; apiLimiter: RequestHandler;
}): void {
  const { authenticateSession, csrfProtection, apiLimiter } = deps;

  // Issue a one-time challenge for App Attest key registration.
  app.post("/api/attestation/ios/challenge", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!getAppAttestConfig()) return res.status(503).json({ message: "iOS attestation is unavailable" });
      const challenge = randomBytes(32).toString("base64url");
      await storage.createAppAttestChallenge({ challenge, userId: user.id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) });
      res.json({ challenge });
    } catch (error) {
      console.error("App Attest challenge error:", error);
      res.status(500).json({ message: "Failed to issue challenge" });
    }
  });

  // Verify an App Attest attestation and register the device key.
  app.post("/api/attestation/ios/register", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const cfg = getAppAttestConfig();
      if (!cfg) return res.status(503).json({ message: "iOS attestation is unavailable" });

      const parsed = appAttestRegisterSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "keyId, attestation, challenge required" });
      const { keyId, attestation, challenge } = parsed.data;

      const consumed = await storage.consumeAppAttestChallenge(challenge, user.id);
      if (!consumed) return res.status(400).json({ message: "Invalid or expired challenge" });

      const existing = await storage.getAppAttestKey(keyId);
      if (existing && existing.userId !== user.id) return res.status(409).json({ message: "Key already registered" });

      let result: { publicKey: string; signCount: number };
      try {
        result = await cfg.verifyAttestation({ attestation, keyId, challenge, expectedAppId: cfg.appId, allowDevelopment: false });
      } catch (e) {
        console.warn("[attestation] App Attest attestation verify failed:", (e as Error).message);
        return res.status(400).json({ message: "Invalid attestation" });
      }

      await storage.createAppAttestKey({ userId: user.id, keyId, publicKey: result.publicKey, signCount: result.signCount });
      res.json({ registered: true });
    } catch (error) {
      console.error("App Attest register error:", error);
      res.status(500).json({ message: "Failed to register key" });
    }
  });
}
```

Note on `allowDevelopment`: the route passes `false` here; the *real* allow-development decision is baked into the verifier `makeAppleAppAttest` builds at init (`initAttestation`). The route-config `verifyAttestation` is the init-built one, which already closed over `allowDevelopment`. Passing `allowDevelopment: false` at the call site is therefore redundant for the real path; keep the field in the type for the fake's signature symmetry, but the init-built verifier ignores it. (If you prefer, drop `allowDevelopment` from the `VerifyAttestation` arg type and the call — it's set at construction. Choose one and keep it consistent with Task 4's type.)

- [ ] **Step 4: Register the routes in `server/routes.ts`**

Find where `registerBeanPurchaseRoutes(app, { authenticateSession, csrfProtection, apiLimiter })` is called and add immediately after it:

```ts
const { registerIosAttestationRoutes } = await import("./iosAttestationRoutes");
registerIosAttestationRoutes(app, { authenticateSession, csrfProtection, apiLimiter });
```

(Use the same import/registration style already used for `registerBeanPurchaseRoutes` in that file — if it's a top-of-file `import`, add a matching `import`; if it's a dynamic `await import`, match that.)

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run tests/integration/iosAttestation.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 6: Resolve the `allowDevelopment` type decision (consistency)**

Pick ONE: either (a) keep `allowDevelopment` in the `VerifyAttestation` arg type and pass `false` from the route (init-built verifier ignores it), or (b) remove `allowDevelopment` from the `VerifyAttestation` type + the route call (it's set at construction in `makeAppleAppAttest`). Apply consistently across `server/appleAppAttest.ts`, `server/iosAttestationRoutes.ts`, and the test's `VerifyAttestation` fake. Re-run `npm run check`.

- [ ] **Step 7: Commit**

```bash
git add server/iosAttestationRoutes.ts server/routes.ts shared/schema.ts tests/integration/iosAttestation.test.ts
git commit -m "feat(attestation): iOS App Attest challenge + register endpoints (Phase 2c)"
```

---

## Task 7: Docs + env + roadmap

**Files:**
- Modify: `.env.example`, `CLAUDE.md`, `docs/01_development/06_api_and_websocket.md`, `docs/08_security/04_privacy_and_gdpr.md`, `docs/00_overview/04_roadmap.md`, `docs/01_development/02_repo_structure.md`

- [ ] **Step 1: `.env.example`** — add under the attestation section:

```
# iOS App Attest (Phase 2c) — enables real Bean earning on iOS.
# Set APP_ATTEST_APP_ID to <TeamID>.<bundleId>. Absent => iOS earning stays OFF
# (fails closed; the iOS attestation endpoints return 503).
# APP_ATTEST_APP_ID=ABCDE12345.chat.coffeeshop.app
# APP_ATTEST_ALLOW_DEVELOPMENT=false   # true accepts dev/TestFlight attestations; forced off in production
```

- [ ] **Step 2: `CLAUDE.md`** — in Environment Variables → Optional, add `APP_ATTEST_APP_ID` and `APP_ATTEST_ALLOW_DEVELOPMENT` (registered-only, config-gated, fail-closed). In the architecture/Beans section, note the new files (`appAttestVerifier.ts`, `appleAppAttest.ts`, `iosAttestationRoutes.ts`), the two endpoints, and that the `AttestationVerifier` seam is now a `CompositeAttestationVerifier` routing android→Play Integrity, ios→App Attest. Keep edits terse, matching the existing bullet style.

- [ ] **Step 3: `docs/01_development/06_api_and_websocket.md`** — document `POST /api/attestation/ios/challenge` (auth+CSRF; 503 if unconfigured; returns `{challenge}`) and `POST /api/attestation/ios/register` (auth+CSRF; `{keyId, attestation, challenge}` → `{registered:true}`; 400 invalid/expired challenge or attestation, 409 foreign keyId). Note the iOS branch of the `x-attestation-token` (`base64(JSON{keyId, assertion})`) / `x-attestation-platform: ios` headers on `POST /api/duels/:id/answer`.

- [ ] **Step 4: `docs/08_security/04_privacy_and_gdpr.md`** — add an "iOS App Attest — attestation integrity" note under the existing attestation/Beans content: attestation chain to Apple's root + one-time challenge, per-assertion signature over `SHA-256(nonce)`, key→user binding, signCount rollback rejection, fail-closed, no secrets/PII logged.

- [ ] **Step 5: `docs/00_overview/04_roadmap.md`** — change the Phase 2c row from Planned to a Done table mirroring 2b: server-side App Attest shipped (challenge + register endpoints, key store, `AppAttestVerifier` behind the composite seam, signCount-rollback); **remaining: the RN iOS native module + live on-device/Apple-account verification** (iOS earns 0 until the RN module lands).

- [ ] **Step 6: `docs/01_development/02_repo_structure.md`** — add `server/appAttestVerifier.ts`, `server/appleAppAttest.ts`, `server/iosAttestationRoutes.ts` to the server file list.

- [ ] **Step 7: Full verification + commit**

Run: `npm run check` → 0 errors
Run: `npm test` → full suite green (existing + the new unit/integration tests)
Run: `npm run lint` → 0 errors

```bash
git add .env.example CLAUDE.md docs/
git commit -m "docs: document iOS App Attest (Phase 2c) endpoints, env, security, roadmap"
```

---

## Self-Review (completed)

**Spec coverage:** Unit 1 (key store) → Task 1+2; Unit 2 (challenge store) → Task 1+2; Unit 3 (`AppAttestVerifier`) → Task 3; Unit 4 (registration routes) → Task 6; Unit 5 (composite + init) → Task 5; library glue → Task 4; config/env → Task 7; all test buckets (verifier unit, composite unit, registration integration, storage) covered. ✓

**Type consistency:** `AppAttestKeyStore` (`get`/`advanceSignCount`) and `VerifyAssertion` defined in Task 3, consumed in Task 5's `initAttestation`. `VerifyAttestation` + `get/setAppAttestConfig` defined in Task 4, consumed in Task 5 (`setAppAttestConfig`) and Task 6 (`getAppAttestConfig`, the fake). `appAttestRegisterSchema` defined in Task 1, used in Task 6. Token shape `base64(JSON{keyId,assertion})` and `clientDataHash = SHA-256(nonce)` consistent between Task 3 impl and its test. ✓

**Open implementation decision flagged (not a placeholder):** the `allowDevelopment` arg on `VerifyAttestation` is redundant with the init-time construction — Task 6 Step 6 forces a single consistent choice. The exact App Attest library and its call signatures are finalized in Task 4 Step 1–2 (the wrapper conforms to our injected types regardless). Both are deliberate, bounded decisions, not "fill in later."
