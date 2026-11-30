# Pro Tier — Phase 2a: Beans Economy Core — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-03
**Builds on:** Phase 1 (entitlement `users.tier`/`proExpiresAt`/`ghostMode`, `isPro()`, admin grant) — shipped (PR #26).
**Spec parent:** `docs/superpowers/specs/2026-06-02-pro-tier-phase1-entitlement-ghost-mode-design.md`

## Context

Pro is monetized through a virtual currency, **Beans**. Phase 2a builds the **economy core**: a Beans ledger + balance, **earning** Beans from human trivia duels, and **spending** Beans to extend Pro. Buying Beans with real money (local gateway) is **Phase 3**. Device attestation is split out as **Phase 2b** (this phase ships an attestation *interface* + stub so earning is gated from day one and 2b is a drop-in).

### Decisions locked during brainstorming
- **Earning is human-duels-only:** ¼ Bean per question *attempted* + 1 Bean per *win*. Bot duels (`isBotOpponent`) and solo trivia earn **0**.
- **Daily earn cap: 50 Beans per rolling 24h** (summed from the ledger; excess forfeited).
- **Spend extends, not sets:** redeeming Beans for Pro adds the plan duration to the *remaining* time.
- **Attestation gates earning** via an interface; Phase 2a ships a stub, Phase 2b the real Play Integrity / App Attest verifiers.
- **Internal unit = "centibeans" (1 Bean = 100 units),** integer minor-units (like cents) — represents ¼ Bean exactly (25) and avoids float rounding.

### Explicitly OUT of scope (separate future specs)
- **Buying Beans** via bKash/Nagad local gateway (**Phase 3**).
- **Real device attestation** — Play Integrity (Android) + App Attest (iOS) verifier (**Phase 2b**).
- **Friends** — a mutual consent-based social graph (request/accept/unfriend). Its own spec; prerequisite for the next item.
- **Gift Pro** — spend your Beans to extend a *friend's* `proExpiresAt`. Deliberately **NOT** raw Bean transfer: transferring an earnable+purchasable currency would defeat the per-account earn cap (multi-account pooling), create a real-money cash-out / laundering channel once Phase 3 lands, enable chargeback laundering, and likely violate app-store policy. Gifting consumes value into a non-transferable entitlement (Pro time) instead. After Friends.

## Goal

A user earns Beans by playing attested human duels (capped 50/day), sees their balance, and spends Beans to extend their Pro membership. Every balance change is a transactional, idempotent, auditable ledger entry. Beans carry over automatically through anonymous→registered upgrade.

## Architecture

Four units with clear seams:
1. **Ledger + balance** (`shared/schema.ts` + `server/beanLedger.ts`) — the source of truth and the only writer of `users.beanBalance`.
2. **Earning** (hook in the duel-completion path) — credits attested human duel play, capped.
3. **Spending** (`POST /api/me/pro/redeem`) — debit Beans, extend Pro.
4. **Attestation seam** (`server/attestation.ts`) — the interface earning calls; stub now, real verifiers in 2b.

### Unit 1 — Ledger + balance

**Schema (`shared/schema.ts`):**
- `users.beanBalance` — `integer("bean_balance").notNull().default(0)`; cached balance in **centibeans**. A DB check constraint `CHECK (bean_balance >= 0)` (added in the same migration) guarantees non-negativity.
- New table `bean_transactions` (append-only ledger; source of truth, balance is re-derivable):
  ```ts
  export const beanTransactions = pgTable("bean_transactions", {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").notNull().references(() => users.id),
    amount: integer("amount").notNull(),              // signed centibeans (+earn/purchase, −spend)
    reason: varchar("reason", { length: 20 }).notNull(), // 'duel_earn' | 'spend_pro' (| 'purchase' later)
    refType: varchar("ref_type", { length: 20 }).notNull(), // 'duel' | 'pro' (| 'gateway' later)
    refId: varchar("ref_id", { length: 64 }).notNull(),     // duelId, or the redeem idempotency key
    balanceAfter: integer("balance_after").notNull(),  // snapshot after applying this row
    createdAt: timestamp("created_at").notNull().defaultNow(),
  }, (t) => [
    index("bean_tx_user_idx").on(t.userId),
    index("bean_tx_user_created_idx").on(t.userId, t.createdAt), // rolling-24h cap query
    unique("bean_tx_idem_uq").on(t.refType, t.refId, t.reason, t.userId), // idempotency
  ]);
  ```
- `BEAN_REASONS`/`BEAN_REF_TYPES` `as const` enums + Zod alongside the existing enums.

**`server/beanLedger.ts` — the only module that mutates balances.** A single internal primitive both earning and spending use, run inside a caller-provided transaction so callers can compose it atomically with their own writes (e.g. duel settlement):
```ts
// Applies a signed delta: inserts a ledger row + updates users.beanBalance,
// inside tx. Idempotent via the unique (refType,refId,reason,userId) constraint —
// a duplicate insert is swallowed (onConflictDoNothing) and the balance is NOT
// touched again. Returns { applied: boolean, balanceAfter }.
async function applyBeanDelta(tx, { userId, amount, reason, refType, refId }): Promise<{applied: boolean; balanceAfter: number}>
```
(Pure-ish: takes a `tx`; balance read + write + ledger insert are one atomic unit. A negative result that would breach 0 throws — the DB check is the backstop, the app check gives a clean error.)

`getBalance(userId)` reads the cached `users.beanBalance`. A `recomputeBalance(userId)` (sum of ledger) exists for audits/repair but is not on the hot path.

### Unit 2 — Earning (human duels only, attested, capped)

**Where:** the duel-completion path. `storage.claimDuelCompletion(duelId, winnerId)` is the existing **race-safe single-winner transition** (only flips a non-terminal duel to completed, returns the row to the one caller that won). Earning is credited in the **same DB transaction** as completion + settlement, so it commits exactly once with the result.

**Who earns:** for a duel with `isBotOpponent = false`, each **human** participant whose play was **attested** (see Unit 4). Bot opponents, and any participant without attestation, earn 0. Solo trivia is never hooked.

**How much (per earning participant):**
- attempts = number of questions that participant answered (from `duelAnswers`/participant tally).
- raw = `attempts * 25 + (isWinner ? 100 : 0)` centibeans.
- **Daily cap:** `earnedLast24h = sum(amount) from bean_transactions where userId=? and reason='duel_earn' and createdAt > now-24h`. `credit = clamp(raw, 0, 5000 - earnedLast24h)`. If `credit < raw`, the difference is forfeited and logged (not owed). If `credit <= 0`, no ledger row is written.
- The credit is applied via `applyBeanDelta(tx, { userId, amount: credit, reason: 'duel_earn', refType: 'duel', refId: duelId })`. The unique key makes re-settlement (retry) a no-op.

**Attestation flag:** `duelParticipants.earnAttested boolean default false`. Set `true` when that participant submits a duel answer with a valid attestation token (verified via Unit 4) from the mobile app. Web/no-token submissions leave it false → that participant earns 0 but plays normally.

### Unit 3 — Spending (Beans → extend Pro)

**Endpoint:** `POST /api/me/pro/redeem` (authenticateSession + csrfProtection + apiLimiter), body `{ plan: 'day'|'month'|'year', idempotencyKey: string }`.

**Cost table** (centibeans): `day = 10_000` (100 Beans), `month = 300_000` (3,000), `year = 3_600_000` (36,000). Durations: 1 / 30 / 365 days.

**Transaction (atomic):**
1. Validate `plan`; require a non-empty `idempotencyKey` (≤64 chars).
2. In a `db.transaction`: `applyBeanDelta(tx, { userId, amount: -cost, reason: 'spend_pro', refType: 'pro', refId: idempotencyKey })`.
   - If the idempotency key was already used → `applied=false` → return the prior result (no double charge).
   - If balance < cost → throw → `402 { message: 'Insufficient Beans' }`.
3. **Extend Pro** in the same tx: `proExpiresAt = max(now, current proExpiresAt) + planDuration`, `tier = 'pro'`. (Extends remaining time; never erases it.)
4. Return `{ beanBalance, tier, proExpiresAt }` (own-user shape; Beans exposed as whole Beans = centibeans/100 for display, plus raw if useful).

Note: this differs from Phase-1 admin `grantPro` which *sets* expiry — `grantPro` stays the admin stand-in; the bean-redeem path is the user-facing **extend** path.

### Unit 4 — Attestation seam (Phase-2b hook)

`server/attestation.ts`:
```ts
export interface AttestationVerifier {
  verify(token: string, platform: 'android' | 'ios', userId: string): Promise<boolean>;
}
```
- Phase 2a ships `StubAttestationVerifier` — returns `true` when a non-empty token + valid platform are present (so the earn path is exercised in dev/test), `false` otherwise.
- **Production guard:** if `NODE_ENV==='production'` and the stub is the active verifier, log a loud warning (mirrors the `IP_HASH_SECRET`-unset warning) — earning effectively trusts any token until 2b lands. (Optionally gate earning off entirely in prod until a real verifier is configured — decide in 2b.)
- Earning (Unit 2) calls `verifier.verify(...)` on duel-answer submission to set `earnAttested`. Phase 2b drops in Play Integrity + App Attest implementations with **no changes to Units 1–3**.

## Data flow (happy path)
1. Mobile user plays a human duel; each answer-submit carries an attestation token → server verifies (stub) → `duelParticipants.earnAttested = true`.
2. Duel completes → `claimDuelCompletion` wins the race → in the same tx, each attested human participant is credited `clamp(attempts*25 + win*100, 0, 5000 − earned24h)` via the ledger; `users.beanBalance` updated.
3. User calls `POST /api/me/pro/redeem {plan:'month', idempotencyKey}` → tx debits 300,000 cb, extends `proExpiresAt` by 30 days, sets `tier='pro'`.
4. Anonymous user later registers → same `users.id` → balance + ledger carry over with zero migration.

## Error handling & edge cases
- **Re-settlement / retry:** unique ledger key → duplicate `duel_earn` insert is a no-op; balance never double-credited.
- **Double-tap redeem:** same `idempotencyKey` → second call returns the first result; charged once.
- **Insufficient balance:** `402`; no ledger row, no Pro change (whole tx rolls back).
- **Cap fully consumed:** `credit=0` → no ledger row written for that duel/user.
- **Negative balance:** app-level check throws before write; DB `CHECK (bean_balance >= 0)` is the backstop.
- **Bot/unattested/solo:** simply never credited (no row).
- **Web players:** play normally, `earnAttested=false`, earn 0.

## Testing
Unit (vitest, pure): cost table; cap clamp math (`raw`, `earned24h` → `credit`); extend-vs-set date math (`max(now, expiry)+duration`).
Integration (supertest + `geowhisper_test` DB):
- Idempotent earn: settling the same duel twice credits once (balance unchanged on the 2nd).
- Human attested duel credits `attempts*25 + win*100`; bot duel and solo credit 0; unattested participant credits 0 (toggle the stub).
- Daily cap: a second same-day duel is clamped so 24h total ≤ 5000; excess forfeited.
- Balance cache equals `recomputeBalance` (ledger sum) after a mix of earns/spends.
- Redeem: debits cost + extends `proExpiresAt` (35 days when 5 remained + month bought); insufficient balance → 402 (no change); idempotent redeem charges once.
- Carry-over is implicit (same userId) — covered by the immutable-id model; no separate migration.

## Documentation impact (on implementation)
- `docs/01_development/06_api_and_websocket.md` — `POST /api/me/pro/redeem`; the duel answer-submit attestation token; `beanBalance` on the own-user payload.
- `docs/08_security/` — the earn/cap/attestation anti-abuse model; why Beans are not transferable (deferred Gift-Pro rationale).
- `docs/00_overview/04_roadmap.md` — Phase 2a done; Phase 2b (attestation), Phase 3 (purchase), Friends, Gift Pro queued.
- `CLAUDE.md` — `users.beanBalance` (centibeans), `bean_transactions` ledger, `server/beanLedger.ts`, the duel-earn hook, redeem endpoint, attestation seam.
