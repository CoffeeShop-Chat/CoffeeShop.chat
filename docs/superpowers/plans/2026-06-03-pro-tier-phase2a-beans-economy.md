# Pro Tier — Phase 2a: Beans Economy Core — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Earn Beans from attested human duels (capped 50/day), spend Beans to extend Pro, every change a transactional idempotent ledger entry — built on Phase 1's `tier`/`proExpiresAt`.

**Architecture:** A `bean_transactions` ledger (source of truth) + a cached `users.beanBalance` in centibeans (1 Bean = 100), mutated only through one transactional, idempotent `applyBeanDelta(tx, …)` primitive. Earning is credited inside the duel finalize path (gated on the race-safe `claimDuelCompletion` win); spending is a redeem endpoint that debits + extends Pro. Earning is gated by an `AttestationVerifier` interface (stub now; Play Integrity/App Attest in Phase 2b).

**Tech Stack:** TypeScript, Express, Drizzle ORM + PostgreSQL, Zod, Vitest + supertest (`geowhisper_test` DB).

**Spec:** `docs/superpowers/specs/2026-06-03-pro-tier-phase2a-beans-economy-design.md`
**Branch:** `feature/pro-tier-phase2a-beans` (exists, spec committed).
**Out of scope:** Friends, Gift Pro, Bean purchase (Phase 3), real Play Integrity/App Attest (Phase 2b).

---

## File Structure
- **Create** `server/beanLedger.ts` — economy constants, the pure `clampEarn()`, and the `applyBeanDelta(tx, …)` ledger primitive + `getBalance`/`recomputeBalance`.
- **Create** `server/attestation.ts` — `AttestationVerifier` interface, `StubAttestationVerifier`, `getAttestationVerifier()`.
- **Create** `server/beanEarning.ts` — `creditDuelEarnings(duel, participants)` (computes attempts+win, applies cap, writes ledger), called from the duel finalize path.
- **Create** `tests/unit/beanLedger.test.ts`, `tests/unit/attestation.test.ts`, `tests/integration/beans.test.ts`.
- **Modify** `shared/schema.ts` — `users.beanBalance`, `bean_transactions` table, `duelParticipants.earnAttested`, enums, redeem Zod schema.
- **Modify** `server/storage.ts` — ledger insert + balance update (used by `applyBeanDelta`), `getBeanBalance`, `sumRecentDuelEarn`, `markParticipantAttested`, `redeemPro`, interface additions.
- **Modify** `server/duelEngine.ts` — call `creditDuelEarnings` after a human duel is claimed/settled.
- **Modify** `server/duelRoutes.ts` — verify an attestation token on answer-submit and mark the participant attested (before `submitAnswer`).
- **Modify** `server/routes.ts` — `POST /api/me/pro/redeem`; expose `beanBalance` in `sanitizeCurrentUser`.

---

## Task 1: Schema — ledger, balance, attestation flag

**Files:** Modify `shared/schema.ts`; Test `tests/integration/beans.test.ts`.

- [ ] **Step 1: Add columns, table, and enums to `shared/schema.ts`**

In the `users` table, after `ghostMode` (added in Phase 1) add:
```ts
  beanBalance: integer("bean_balance").notNull().default(0), // cached balance in centibeans (1 Bean = 100); ledger is source of truth
```
In the `duelParticipants` table, after `ratingAfter` add:
```ts
  earnAttested: boolean("earn_attested").notNull().default(false), // set true when this participant submitted an answer with a valid attestation token
```
Near the other enums add:
```ts
export const BEAN_REASONS = ['duel_earn', 'spend_pro'] as const;
export const BEAN_REF_TYPES = ['duel', 'pro'] as const;
```
Add the new table (near the duel tables); `unique` and `index` are already imported:
```ts
export const beanTransactions = pgTable("bean_transactions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),                 // signed centibeans (+earn, −spend)
  reason: varchar("reason", { length: 20 }).notNull(),  // BEAN_REASONS
  refType: varchar("ref_type", { length: 20 }).notNull(), // BEAN_REF_TYPES
  refId: varchar("ref_id", { length: 64 }).notNull(),     // duelId | redeem idempotency key
  balanceAfter: integer("balance_after").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("bean_tx_user_idx").on(t.userId),
  index("bean_tx_user_reason_created_idx").on(t.userId, t.reason, t.createdAt),
  unique("bean_tx_idem_uq").on(t.refType, t.refId, t.reason, t.userId),
]);
```
Add the redeem request schema near the other request schemas:
```ts
export const redeemProSchema = z.object({
  plan: z.enum(['day', 'month', 'year']),
  idempotencyKey: z.string().min(1).max(64),
});
```
Add a type export near the others:
```ts
export type BeanTransaction = typeof beanTransactions.$inferSelect;
```

- [ ] **Step 2: Push schema to the test DB**

Run: `bash scripts/setup-test-db.sh`
Expected: completes without prompts (new columns are defaulted; the new table + unique index are on an empty table).

- [ ] **Step 3: Add the non-negative balance CHECK constraint**

`db:push` does not emit a raw CHECK here, so append it to the test-DB setup. In `scripts/setup-test-db.sh`, after the `db:push` step, add (idempotent):
```bash
psql "$DATABASE_URL" -c "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_bean_balance_nonneg; ALTER TABLE users ADD CONSTRAINT users_bean_balance_nonneg CHECK (bean_balance >= 0);" 2>/dev/null || true
```
Re-run `bash scripts/setup-test-db.sh`. (The app-level guard in Task 3 is the primary correctness mechanism; this constraint is defense-in-depth.)

- [ ] **Step 4: Write the failing defaults test**

Create `tests/integration/beans.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { storage } from "../../server/storage";
import { randomUUID } from "crypto";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

// Direct DB seed (avoids the createUserLimiter; see pro-tier.test.ts rationale).
async function seedUser(username: string) {
  const [user] = await db.insert(users).values({ username }).returning();
  const sessionToken = randomUUID();
  await storage.createAnonymousSession({ userId: user.id, sessionToken, expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  return { user, sessionToken };
}

describe("beans — schema defaults", () => {
  it("new users start with a zero bean balance", async () => {
    const { user } = await seedUser("bean_default");
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.beanBalance).toBe(0);
  });
});
```

- [ ] **Step 5: Run the test**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: PASS (default 0). Also `npm run check` → 0 errors.

- [ ] **Step 6: Commit**

```bash
git add shared/schema.ts scripts/setup-test-db.sh tests/integration/beans.test.ts
git commit -m "feat(beans): ledger table + beanBalance + earnAttested schema"
```

**Dev-DB note (not run here):** apply the same columns/table + the CHECK on the populated dev DB via `db:push` (answer No to truncate) + the `ALTER TABLE … ADD CONSTRAINT` SQL; all are additive/defaulted.

---

## Task 2: Economy constants + pure cap math

**Files:** Create `server/beanLedger.ts` (constants + `clampEarn` only this task); Test `tests/unit/beanLedger.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/beanLedger.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { clampEarn, DAILY_EARN_CAP_CB, EARN_PER_ATTEMPT_CB, EARN_PER_WIN_CB, PRO_PLAN_COST_CB, PRO_PLAN_DAYS } from "../../server/beanLedger";

describe("economy constants", () => {
  it("uses centibeans: 25/attempt, 100/win, 5000 daily cap", () => {
    expect(EARN_PER_ATTEMPT_CB).toBe(25);
    expect(EARN_PER_WIN_CB).toBe(100);
    expect(DAILY_EARN_CAP_CB).toBe(5000);
  });
  it("plan costs and durations", () => {
    expect(PRO_PLAN_COST_CB).toEqual({ day: 10000, month: 300000, year: 3600000 });
    expect(PRO_PLAN_DAYS).toEqual({ day: 1, month: 30, year: 365 });
  });
});

describe("clampEarn", () => {
  it("returns raw when under the cap", () => {
    expect(clampEarn(200, 0)).toBe(200);
  });
  it("clamps to the remaining cap room", () => {
    expect(clampEarn(200, 4900)).toBe(100); // 5000 - 4900
  });
  it("returns 0 when the cap is already met or raw is 0", () => {
    expect(clampEarn(200, 5000)).toBe(0);
    expect(clampEarn(200, 6000)).toBe(0);
    expect(clampEarn(0, 0)).toBe(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/beanLedger.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/beanLedger.ts` (constants + clampEarn)**

```ts
// Beans economy: internal unit is "centibeans" (1 Bean = 100). Integer minor
// units (like cents) represent ¼ Bean exactly (25) and avoid float rounding.
export const BEAN_UNIT_CB = 100;

export const EARN_PER_ATTEMPT_CB = 25;  // ¼ Bean per question attempted
export const EARN_PER_WIN_CB = 100;     // 1 Bean per duel win
export const DAILY_EARN_CAP_CB = 5000;  // 50 Beans / rolling 24h

export const PRO_PLAN_COST_CB = { day: 10_000, month: 300_000, year: 3_600_000 } as const; // 100 / 3,000 / 36,000 Beans
export const PRO_PLAN_DAYS = { day: 1, month: 30, year: 365 } as const;
export type ProPlan = keyof typeof PRO_PLAN_COST_CB;

/** Earn to credit given the raw amount and how much was already earned in the
 *  rolling window: never negative, never pushes the window total past the cap. */
export function clampEarn(rawCb: number, earnedWindowCb: number, capCb: number = DAILY_EARN_CAP_CB): number {
  return Math.max(0, Math.min(rawCb, capCb - earnedWindowCb));
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/unit/beanLedger.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/beanLedger.ts tests/unit/beanLedger.test.ts
git commit -m "feat(beans): economy constants + pure clampEarn"
```

---

## Task 3: `applyBeanDelta` ledger primitive + balance reads

**Files:** Modify `server/beanLedger.ts` (add `applyBeanDelta`, `getBalance`, `recomputeBalance`); Modify `server/storage.ts` (export `db`/tables already available; add `getBeanBalance`, `sumRecentDuelEarn` interface+impl); Test `tests/integration/beans.test.ts`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/beans.test.ts`:
```ts
import { applyBeanDelta, getBalance } from "../../server/beanLedger";
import { beanTransactions } from "@shared/schema";

describe("applyBeanDelta (idempotent ledger)", () => {
  it("credits, updates the cached balance, and is idempotent on the same ref", async () => {
    const { user } = await seedUser("ledger_user");
    const r1 = await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 200, reason: "duel_earn", refType: "duel", refId: "duel-1" }));
    expect(r1).toEqual({ applied: true, balanceAfter: 200 });
    // same ref again → no-op
    const r2 = await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 200, reason: "duel_earn", refType: "duel", refId: "duel-1" }));
    expect(r2.applied).toBe(false);
    expect(await getBalance(user.id)).toBe(200);
    const rows = await db.select().from(beanTransactions).where(eq(beanTransactions.userId, user.id));
    expect(rows.length).toBe(1);
  });

  it("rejects a debit that would make the balance negative", async () => {
    const { user } = await seedUser("ledger_neg");
    await expect(
      db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: -100, reason: "spend_pro", refType: "pro", refId: "k1" }))
    ).rejects.toThrow(/insufficient/i);
    expect(await getBalance(user.id)).toBe(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: FAIL — `applyBeanDelta` not exported.

- [ ] **Step 3: Add to `server/beanLedger.ts`**

Add imports + functions:
```ts
import { db } from "./db";
import { users, beanTransactions } from "@shared/schema";
import { eq, and, gt, sql } from "drizzle-orm";

export class InsufficientBeansError extends Error {
  constructor() { super("Insufficient Beans"); this.name = "InsufficientBeansError"; }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface BeanDelta {
  userId: string; amount: number;
  reason: (typeof import("@shared/schema").BEAN_REASONS)[number];
  refType: (typeof import("@shared/schema").BEAN_REF_TYPES)[number];
  refId: string;
}

/** Insert a ledger row + update users.beanBalance, atomically inside `tx`.
 *  Idempotent: a duplicate (refType,refId,reason,userId) is swallowed and the
 *  balance is NOT touched again. Throws InsufficientBeansError if a debit would
 *  drive the balance below 0. Locks the user row to serialize concurrent applies. */
export async function applyBeanDelta(tx: Tx, d: BeanDelta): Promise<{ applied: boolean; balanceAfter: number }> {
  const [u] = await tx.select({ balance: users.beanBalance }).from(users).where(eq(users.id, d.userId)).for("update");
  if (!u) throw new Error("applyBeanDelta: user not found");
  const newBalance = u.balance + d.amount;
  if (newBalance < 0) throw new InsufficientBeansError();
  const inserted = await tx.insert(beanTransactions)
    .values({ userId: d.userId, amount: d.amount, reason: d.reason, refType: d.refType, refId: d.refId, balanceAfter: newBalance })
    .onConflictDoNothing({ target: [beanTransactions.refType, beanTransactions.refId, beanTransactions.reason, beanTransactions.userId] })
    .returning({ id: beanTransactions.id });
  if (inserted.length === 0) return { applied: false, balanceAfter: u.balance }; // idempotent hit
  await tx.update(users).set({ beanBalance: newBalance }).where(eq(users.id, d.userId));
  return { applied: true, balanceAfter: newBalance };
}

export async function getBalance(userId: string): Promise<number> {
  const [u] = await db.select({ balance: users.beanBalance }).from(users).where(eq(users.id, userId));
  return u?.balance ?? 0;
}

/** Sum of earn within the rolling window — used by the daily cap. */
export async function sumRecentDuelEarn(userId: string, since: Date): Promise<number> {
  const [r] = await db.select({ total: sql<number>`COALESCE(SUM(${beanTransactions.amount}), 0)` })
    .from(beanTransactions)
    .where(and(eq(beanTransactions.userId, userId), eq(beanTransactions.reason, "duel_earn"), gt(beanTransactions.createdAt, since)));
  return Number(r?.total ?? 0);
}

/** Audit/repair: recompute balance from the ledger (not on the hot path). */
export async function recomputeBalance(userId: string): Promise<number> {
  const [r] = await db.select({ total: sql<number>`COALESCE(SUM(${beanTransactions.amount}), 0)` })
    .from(beanTransactions).where(eq(beanTransactions.userId, userId));
  return Number(r?.total ?? 0);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- tests/integration/beans.test.ts` and `npm run check`
Expected: PASS, 0 type errors. (If `.for("update")` typing is awkward, the `Tx` type alias above gives the right transaction type.)

- [ ] **Step 5: Commit**

```bash
git add server/beanLedger.ts tests/integration/beans.test.ts
git commit -m "feat(beans): idempotent applyBeanDelta + balance reads + rolling-earn sum"
```

---

## Task 4: Attestation seam

**Files:** Create `server/attestation.ts`; Test `tests/unit/attestation.test.ts`.

- [ ] **Step 1: Write the failing test**

Create `tests/unit/attestation.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { StubAttestationVerifier } from "../../server/attestation";

describe("StubAttestationVerifier", () => {
  const v = new StubAttestationVerifier();
  it("accepts a non-empty token with a valid platform", async () => {
    expect(await v.verify("tok", "android", "u1")).toBe(true);
    expect(await v.verify("tok", "ios", "u1")).toBe(true);
  });
  it("rejects an empty token or invalid platform", async () => {
    expect(await v.verify("", "android", "u1")).toBe(false);
    expect(await v.verify("tok", "web" as any, "u1")).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/attestation.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/attestation.ts`**

```ts
// Device-attestation seam. Phase 2a ships a stub; Phase 2b swaps in real
// Play Integrity (Android) + App Attest (iOS) verifiers with no economy changes.
export type AttestationPlatform = "android" | "ios";

export interface AttestationVerifier {
  verify(token: string, platform: AttestationPlatform, userId: string): Promise<boolean>;
}

/** Accepts any non-empty token with a valid platform. NOT a real check — earning
 *  effectively trusts the client until Phase 2b lands. */
export class StubAttestationVerifier implements AttestationVerifier {
  async verify(token: string, platform: AttestationPlatform, _userId: string): Promise<boolean> {
    return typeof token === "string" && token.length > 0 && (platform === "android" || platform === "ios");
  }
}

let verifier: AttestationVerifier = new StubAttestationVerifier();
export function getAttestationVerifier(): AttestationVerifier { return verifier; }
export function setAttestationVerifier(v: AttestationVerifier): void { verifier = v; } // Phase 2b / tests

if (process.env.NODE_ENV === "production") {
  console.warn("[attestation] Using StubAttestationVerifier in production — Bean earning trusts any token until Phase 2b ships a real verifier.");
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/unit/attestation.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/attestation.ts tests/unit/attestation.test.ts
git commit -m "feat(beans): attestation verifier interface + stub (Phase-2b seam)"
```

---

## Task 5: Mark participant attested on answer-submit

**Files:** Modify `server/storage.ts` (`markParticipantAttested`); Modify `server/duelRoutes.ts` (verify token before `submitAnswer`); Test `tests/integration/beans.test.ts`.

- [ ] **Step 1: Write the failing test**

Append to `tests/integration/beans.test.ts`:
```ts
import { duelParticipants } from "@shared/schema";

describe("earnAttested marking", () => {
  it("setParticipantAttested flips the flag idempotently", async () => {
    const { user } = await seedUser("attest_user");
    const other = await seedUser("attest_other");
    // minimal duel + participant row
    const duel = await storage.createDuelWithParticipants({
      duel: { challengerId: user.id, opponentId: other.user.id, questionIds: ["q1"], isBotOpponent: false, expiresAt: new Date(Date.now() + 3600000) } as any,
      participants: [{ userId: user.id, ratingBefore: 1500 }, { userId: other.user.id, ratingBefore: 1500 }],
    });
    await storage.markParticipantAttested(duel.id, user.id);
    await storage.markParticipantAttested(duel.id, user.id); // idempotent
    const [p] = await db.select().from(duelParticipants).where(eq(duelParticipants.duelId, duel.id));
    const mine = (await db.select().from(duelParticipants).where(eq(duelParticipants.duelId, duel.id))).find(r => r.userId === user.id);
    expect(mine!.earnAttested).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: FAIL — `storage.markParticipantAttested` is not a function.

- [ ] **Step 3: Add the storage method**

In `server/storage.ts` IStorage interface (near the duel methods):
```ts
  markParticipantAttested(duelId: string, userId: string): Promise<void>;
```
In `DatabaseStorage`:
```ts
  async markParticipantAttested(duelId: string, userId: string): Promise<void> {
    await db.update(duelParticipants).set({ earnAttested: true })
      .where(and(eq(duelParticipants.duelId, duelId), eq(duelParticipants.userId, userId)));
  }
```
(`duelParticipants`, `and`, `eq` are already imported in storage.ts.)

- [ ] **Step 4: Thread the attestation token in the answer route**

In `server/duelRoutes.ts`, add the import:
```ts
import { getAttestationVerifier, type AttestationPlatform } from "./attestation";
```
In `POST /api/duels/:id/answer`, AFTER the ownership check (`Not your duel`) and BEFORE `const result = await submitAnswer(...)` (submitAnswer auto-finalizes on the last answer, so attestation must be recorded first), add:
```ts
      // Record attestation for earning (mobile app sends a device-attestation token).
      const attToken = req.header("x-attestation-token");
      const attPlatform = req.header("x-attestation-platform") as AttestationPlatform | undefined;
      if (attToken && attPlatform && await getAttestationVerifier().verify(attToken, attPlatform, user.id)) {
        await storage.markParticipantAttested(req.params.id, user.id);
      }
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- tests/integration/beans.test.ts` and `npm run check`
Expected: PASS, 0 errors.

- [ ] **Step 6: Commit**

```bash
git add server/storage.ts server/duelRoutes.ts tests/integration/beans.test.ts
git commit -m "feat(beans): mark duel participant attested on token'd answer-submit"
```

---

## Task 6: Credit Bean earnings on human-duel finalize

**Files:** Create `server/beanEarning.ts`; Modify `server/duelEngine.ts` (call it after a claimed human duel); Test `tests/integration/beans.test.ts`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/beans.test.ts`:
```ts
import { creditDuelEarnings } from "../../server/beanEarning";

// Helper: build a completed human duel with given attempts/winner, then credit.
async function playableDuel(aId: string, bId: string, isBot = false) {
  return storage.createDuelWithParticipants({
    duel: { challengerId: aId, opponentId: bId, questionIds: ["q1","q2","q3","q4","q5"], isBotOpponent: isBot, expiresAt: new Date(Date.now()+3600000) } as any,
    participants: [{ userId: aId, ratingBefore: 1500 }, { userId: bId, ratingBefore: 1500 }],
  });
}

describe("creditDuelEarnings", () => {
  it("credits 25/attempt + 100/win to attested human players; nothing to unattested", async () => {
    const a = await seedUser("earn_a"); const b = await seedUser("earn_b");
    const duel = await playableDuel(a.user.id, b.user.id);
    // a attempted 5 (attested) and won; b attempted 3 (NOT attested)
    for (const q of ["q1","q2","q3","q4","q5"]) await db.insert((await import("@shared/schema")).duelAnswers).values({ duelId: duel.id, userId: a.user.id, questionId: q, serverRevealedAt: new Date(), isCorrect: true } as any);
    for (const q of ["q1","q2","q3"]) await db.insert((await import("@shared/schema")).duelAnswers).values({ duelId: duel.id, userId: b.user.id, questionId: q, serverRevealedAt: new Date(), isCorrect: false } as any);
    await storage.markParticipantAttested(duel.id, a.user.id); // b stays unattested
    await creditDuelEarnings(duel.id, a.user.id); // winnerId = a
    expect(await getBalance(a.user.id)).toBe(5 * 25 + 100); // 225
    expect(await getBalance(b.user.id)).toBe(0); // unattested earns nothing
  });

  it("credits 0 for a bot duel and is idempotent on re-credit", async () => {
    const a = await seedUser("earn_bot_a"); const bot = await seedUser("earn_bot_b");
    const duel = await playableDuel(a.user.id, bot.user.id, true); // isBotOpponent
    await db.insert((await import("@shared/schema")).duelAnswers).values({ duelId: duel.id, userId: a.user.id, questionId: "q1", serverRevealedAt: new Date(), isCorrect: true } as any);
    await storage.markParticipantAttested(duel.id, a.user.id);
    await creditDuelEarnings(duel.id, a.user.id);
    expect(await getBalance(a.user.id)).toBe(0); // bot duel earns nothing
  });

  it("clamps to the rolling daily cap", async () => {
    const a = await seedUser("earn_cap_a"); const b = await seedUser("earn_cap_b");
    // Pre-seed 4900cb earned in the last 24h
    await db.transaction((tx) => applyBeanDelta(tx, { userId: a.user.id, amount: 4900, reason: "duel_earn", refType: "duel", refId: "prev" }));
    const duel = await playableDuel(a.user.id, b.user.id);
    for (const q of ["q1","q2","q3","q4","q5"]) await db.insert((await import("@shared/schema")).duelAnswers).values({ duelId: duel.id, userId: a.user.id, questionId: q, serverRevealedAt: new Date(), isCorrect: true } as any);
    await storage.markParticipantAttested(duel.id, a.user.id);
    await creditDuelEarnings(duel.id, a.user.id); // raw would be 225, but only 100 room left
    expect(await getBalance(a.user.id)).toBe(5000); // 4900 + clamp(225, 4900) = 4900 + 100
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: FAIL — `creditDuelEarnings` not found.

- [ ] **Step 3: Create `server/beanEarning.ts`**

```ts
import { db } from "./db";
import { storage } from "./storage";
import { applyBeanDelta, sumRecentDuelEarn, clampEarn, EARN_PER_ATTEMPT_CB, EARN_PER_WIN_CB } from "./beanLedger";

const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Credit Beans for a settled HUMAN duel. Bot duels and unattested participants
 *  earn nothing. Gated upstream by the race-safe claimDuelCompletion (only the
 *  finalize winner calls this); the ledger's unique key is the backstop, so a
 *  re-credit is a no-op. Each attested human earns clamp(attempts*25 + win*100). */
export async function creditDuelEarnings(duelId: string, winnerId: string | null): Promise<void> {
  const duel = await storage.getDuel(duelId);
  if (!duel || duel.isBotOpponent) return;
  const participants = await storage.getDuelParticipants(duelId);
  for (const p of participants) {
    if (!p.earnAttested) continue;
    if (await storage.isBotUser(p.userId)) continue; // belt-and-suspenders
    const attempts = (await storage.getDuelAnswers(duelId, p.userId)).length;
    const raw = attempts * EARN_PER_ATTEMPT_CB + (p.userId === winnerId ? EARN_PER_WIN_CB : 0);
    if (raw <= 0) continue;
    await db.transaction(async (tx) => {
      const earned = await sumRecentDuelEarn(p.userId, new Date(Date.now() - WINDOW_MS));
      const credit = clampEarn(raw, earned);
      if (credit <= 0) return;
      await applyBeanDelta(tx, { userId: p.userId, amount: credit, reason: "duel_earn", refType: "duel", refId: duelId });
    });
  }
}
```
(Note: `sumRecentDuelEarn` reads outside the row lock; the unique ledger key guarantees a duel credits once even under a race, so a slightly stale window read can at most under-credit by a hair near the cap edge — acceptable and safe.)

- [ ] **Step 4: Hook it into the finalize path**

In `server/duelEngine.ts`, add the import near the top:
```ts
import { creditDuelEarnings } from "./beanEarning";
```
In `finalizeDuelIfReady`, after the human-settlement block (right after the `if (!duel.isBotOpponent) { await settleAndPersistRatings(...); }` call and before `return { finalized: true, winnerId };`), add:
```ts
  if (!duel.isBotOpponent) {
    await creditDuelEarnings(duelId, winnerId);
  }
```
This runs only when THIS call won `claimDuelCompletion` (the `if (!claimed) return ...` guard above ensures exactly-once).

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- tests/integration/beans.test.ts` and `npm run check`
Expected: PASS, 0 errors.

- [ ] **Step 6: Commit**

```bash
git add server/beanEarning.ts server/duelEngine.ts tests/integration/beans.test.ts
git commit -m "feat(beans): credit attested human-duel earnings on finalize (capped, idempotent)"
```

---

## Task 7: Redeem Beans to extend Pro

**Files:** Modify `server/storage.ts` (`redeemPro`); Modify `server/routes.ts` (`POST /api/me/pro/redeem`); Test `tests/integration/beans.test.ts`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/beans.test.ts`:
```ts
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("redeem Beans → extend Pro", () => {
  it("debits the cost and extends proExpiresAt; idempotent on the same key", async () => {
    const { user, sessionToken } = await seedUser("redeem_user");
    await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 300000, reason: "duel_earn", refType: "duel", refId: "seed" }));
    const body = { plan: "month", idempotencyKey: "key-1" };
    const r1 = await request(app).post("/api/me/pro/redeem").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send(body);
    expect(r1.status).toBe(200);
    expect(r1.body.tier).toBe("pro");
    const [after1] = await db.select().from(users).where(eq(users.id, user.id));
    expect(after1.beanBalance).toBe(0);
    expect(after1.proExpiresAt).toBeTruthy();
    // same key again → no double charge (balance already 0 would 402 otherwise)
    const r2 = await request(app).post("/api/me/pro/redeem").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send(body);
    expect(r2.status).toBe(200);
    const [after2] = await db.select().from(users).where(eq(users.id, user.id));
    expect(after2.beanBalance).toBe(0);
  });

  it("returns 402 when the balance is insufficient", async () => {
    const { sessionToken } = await seedUser("redeem_poor");
    const res = await request(app).post("/api/me/pro/redeem").set("Cookie", `sessionToken=${sessionToken}`).set("x-csrf-token", await csrf(sessionToken)).send({ plan: "day", idempotencyKey: "k" });
    expect(res.status).toBe(402);
  });

  it("EXTENDS remaining Pro time rather than resetting it", async () => {
    const { user } = await seedUser("redeem_extend");
    const fiveDays = new Date(Date.now() + 5 * 86400000);
    await db.update(users).set({ tier: "pro", proExpiresAt: fiveDays }).where(eq(users.id, user.id));
    await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 300000, reason: "duel_earn", refType: "duel", refId: "seed2" }));
    const out = await storage.redeemPro(user.id, "month", "ext-key");
    // ~35 days from now (5 remaining + 30)
    const days = (out!.proExpiresAt!.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(34);
    expect(days).toBeLessThan(36);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: FAIL — route 404 / `storage.redeemPro` missing.

- [ ] **Step 3: Add `redeemPro` to storage**

In `server/storage.ts`, add the imports if missing (`PRO_PLAN_COST_CB`, `PRO_PLAN_DAYS`, `applyBeanDelta`, `InsufficientBeansError` from `./beanLedger`) and the interface entry:
```ts
  redeemPro(userId: string, plan: 'day'|'month'|'year', idempotencyKey: string): Promise<User | undefined>;
```
Implementation in `DatabaseStorage`:
```ts
  async redeemPro(userId: string, plan: 'day'|'month'|'year', idempotencyKey: string): Promise<User | undefined> {
    const cost = PRO_PLAN_COST_CB[plan];
    const days = PRO_PLAN_DAYS[plan];
    return db.transaction(async (tx) => {
      const res = await applyBeanDelta(tx, { userId, amount: -cost, reason: "spend_pro", refType: "pro", refId: idempotencyKey });
      if (!res.applied) {
        // Idempotent replay: the spend already happened; return current user unchanged.
        const [u] = await tx.select().from(users).where(eq(users.id, userId));
        return u || undefined;
      }
      const [u] = await tx.select().from(users).where(eq(users.id, userId));
      const base = u?.proExpiresAt && u.proExpiresAt.getTime() > Date.now() ? u.proExpiresAt.getTime() : Date.now();
      const proExpiresAt = new Date(base + days * 24 * 60 * 60 * 1000);
      const [updated] = await tx.update(users).set({ tier: "pro", proExpiresAt }).where(eq(users.id, userId)).returning();
      return updated || undefined;
    });
  }
```
(`InsufficientBeansError` from `applyBeanDelta` propagates out of the transaction; the route maps it to 402.)

- [ ] **Step 4: Add the redeem route**

In `server/routes.ts`, extend the `@shared/schema` import to include `redeemProSchema`, and add `import { InsufficientBeansError } from "./beanLedger";`. Add the route near the other `/api/users/me` / ghost-mode routes:
```ts
  app.post('/api/me/pro/redeem', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = redeemProSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: 'plan (day|month|year) and idempotencyKey required' });
      const updated = await storage.redeemPro(user.id, parsed.data.plan, parsed.data.idempotencyKey);
      if (!updated) return res.status(404).json({ message: 'User not found' });
      res.json({ tier: updated.tier, proExpiresAt: updated.proExpiresAt, beanBalance: updated.beanBalance });
    } catch (error) {
      if (error instanceof InsufficientBeansError) return res.status(402).json({ message: 'Insufficient Beans' });
      console.error('Redeem Pro error:', error);
      res.status(500).json({ message: 'Failed to redeem Pro' });
    }
  });
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test -- tests/integration/beans.test.ts` and `npm run check`
Expected: PASS, 0 errors.

- [ ] **Step 6: Commit**

```bash
git add server/storage.ts server/routes.ts tests/integration/beans.test.ts
git commit -m "feat(beans): redeem Beans to extend Pro (idempotent, 402 on insufficient)"
```

---

## Task 8: Expose beanBalance on the own-user payload

**Files:** Modify `server/routes.ts` (`sanitizeCurrentUser`); Test `tests/integration/beans.test.ts`.

- [ ] **Step 1: Write the failing test**

Append to `tests/integration/beans.test.ts`:
```ts
describe("beanBalance exposure", () => {
  it("own-user payload includes beanBalance; other users' does not", async () => {
    const { user, sessionToken } = await seedUser("balance_me");
    await db.transaction((tx) => applyBeanDelta(tx, { userId: user.id, amount: 150, reason: "duel_earn", refType: "duel", refId: "x" }));
    const me = await request(app).get("/api/users/me").set("Cookie", `sessionToken=${sessionToken}`);
    expect(me.body.beanBalance).toBe(150);
  });
});
```
(If `/api/users/me` isn't the exact own-user route, use the route that returns `sanitizeCurrentUser` — confirm via `grep "sanitizeCurrentUser" server/routes.ts`.)

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/integration/beans.test.ts`
Expected: FAIL — `beanBalance` undefined on the payload.

- [ ] **Step 3: Add `beanBalance` to `sanitizeCurrentUser`**

In `server/routes.ts`, in `sanitizeCurrentUser` (the own-user serializer that already returns `tier`/`proExpiresAt`/`ghostMode`/`isPro`), add:
```ts
    beanBalance: user.beanBalance,
```
Do NOT add it to `sanitizeUserData` (other users must not see balances).

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- tests/integration/beans.test.ts` and `npm run check`
Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/beans.test.ts
git commit -m "feat(beans): expose beanBalance on the own-user payload"
```

---

## Task 9: Full suite + documentation

**Files:** Modify docs.

- [ ] **Step 1: Run the full verification**

Run: `npm run check` (0 errors), `npm run lint` (0 errors), `npm test` (all pass — includes the new `tests/integration/beans.test.ts`, `tests/unit/beanLedger.test.ts`, `tests/unit/attestation.test.ts`).
If anything fails, STOP and report (do not paper over).

- [ ] **Step 2: Update docs (accurate, surgical)**

- `docs/01_development/06_api_and_websocket.md` — `POST /api/me/pro/redeem` (`{plan, idempotencyKey}` → `{tier, proExpiresAt, beanBalance}`, 402 on insufficient); the `x-attestation-token` / `x-attestation-platform` headers on `POST /api/duels/:id/answer` (gate earning); `beanBalance` on the own-user payload.
- `docs/08_security/` (the privacy/abuse doc) — the Beans anti-abuse model: human-duels-only earning, 25/100 centibean amounts, 50/24h rolling cap, attestation gate (stub now / Phase 2b real), ledger idempotency, why Beans are non-transferable (Gift-Pro deferral rationale).
- `docs/00_overview/04_roadmap.md` — Phase 2a done; Phase 2b (attestation), Phase 3 (purchase), Friends, Gift Pro queued.
- `CLAUDE.md` — `users.beanBalance` (centibeans), `bean_transactions` ledger + `server/beanLedger.ts#applyBeanDelta` (idempotent), the duel-finalize earn hook (`server/beanEarning.ts`), `POST /api/me/pro/redeem`, `server/attestation.ts` seam, and the `setup-test-db.sh` CHECK constraint.

- [ ] **Step 3: Commit**

```bash
git add docs CLAUDE.md
git commit -m "docs(beans): Phase 2a API, security, roadmap + CLAUDE.md"
```

---

## Self-Review (completed)
- **Spec coverage:** ledger+balance → Tasks 1–3; earning (human/attested/cap/idempotent) → Tasks 5–6; spending (extend/402/idempotent) → Task 7; attestation seam → Task 4; balance exposure → Task 8; docs → Task 9. Carry-over is implicit (immutable `users.id`) — no task needed. ✓
- **Type consistency:** `applyBeanDelta(tx, {userId, amount, reason, refType, refId})`, `clampEarn(raw, earnedWindow, cap?)`, `creditDuelEarnings(duelId, winnerId)`, `redeemPro(userId, plan, idempotencyKey)`, `markParticipantAttested(duelId, userId)`, `PRO_PLAN_COST_CB`/`PRO_PLAN_DAYS`, centibean amounts (25/100/5000, 10000/300000/3600000) consistent across tasks. ✓
- **Idempotency:** duel earn keyed `(duel, duelId, duel_earn, userId)`; redeem keyed `(pro, idempotencyKey, spend_pro, userId)`; both via the one `UNIQUE` index. ✓
- **Out of scope respected:** no Friends, Gift Pro, purchase, or real attestation. ✓
- **Assumption to verify in Task 8:** the exact own-user route returning `sanitizeCurrentUser` (grep included in the task).
