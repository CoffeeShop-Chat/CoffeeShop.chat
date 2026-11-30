# Invite Gate (Closed Beta) — Design Spec

**Date:** 2026-06-13
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)

---

## 1. Goal & Context

The app launches as an **invitation-only closed beta** (per the just-published TOS/Privacy/Child
Safety docs, which state invitations are "personal and non-transferable" and that access is
issued only to people the Operator personally knows to be 18+). Today, account creation
(`POST /api/users/anonymous`) is **wide open** — anyone with the URL can join. This spec adds a
**single-use, per-invitee invite gate** so the closed-beta and age/child-safety claims are real
rather than aspirational.

### Success criteria
- With the gate **on**, a new account can only be created with a valid, unused, non-revoked
  invite code; the code is consumed exactly once and bound to the account it created.
- With the gate **off** (default), signup behaves exactly as today (existing behavior + the full
  test suite unchanged).
- The Operator can mint, list (with who used each code), and revoke codes from a CLI.
- Code→account binding is recorded, supporting the child-safety "personally known invitee" story.
- Brute-forcing codes is infeasible (entropy + rate limiting).

### Founder decisions (recorded)
- **Code model:** single-use, per-invitee (one code → one account). Matches the policy; revocable
  and traceable.
- **Management:** a CLI script now (admin-panel surface deferred — YAGNI).
- **Gate default:** OFF; enabled only via a prod env flag.
- **UX:** the code-entry screen is the **first** onboarding step.

### Out of scope (YAGNI)
- Admin-panel UI for codes (the CLI covers it; can be added later).
- Code expiry, per-code usage limits (single-use covers it), batch/multi-use codes.
- Email/phone-tied invites and phone/age verification (deferred to public launch per the policy).
- Retroactively gating accounts created before the gate (the gate applies only to new signups).

---

## 2. Architecture

Five small units:

1. **`invite_codes` table** (`shared/schema.ts`) — the source of truth for codes + their claim state.
2. **Invite module** (`server/inviteCodes.ts`) — pure-ish helpers: code generation, normalization,
   atomic claim, validate, mint, list, revoke. The single place that knows the table.
3. **Gate flag** (`server/inviteCodes.ts#isInviteGateEnabled()`) — reads `INVITE_GATE_ENABLED`;
   default off.
4. **HTTP surface** (`server/routes.ts`) — the claim inside `POST /api/users/anonymous`, plus
   `POST /api/invite/validate` and `GET /api/invite/required`.
5. **Onboarding step** (`client/src/components/onboarding/OnboardingFlow.tsx` + a small input) —
   a new first `'invite'` step, shown only when the gate is required.
6. **CLI** (`scripts/mintInviteCodes.ts`) — mint / list / revoke.

---

## 3. Data model

`invite_codes` (Drizzle, `shared/schema.ts`):

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | `gen_random_uuid()` |
| `code` | varchar(16), unique, not null | normalized uppercase, stored without the display hyphen |
| `label` | text, nullable | operator note, e.g. "june-friends" |
| `usedByUserId` | uuid, nullable, FK → users(id) ON DELETE SET NULL | the account this code created |
| `usedAt` | timestamp, nullable | when claimed |
| `revoked` | boolean, not null, default false | operator-disabled |
| `createdAt` | timestamp, not null, default now() | |

- **Valid for use** ⇔ `revoked = false AND usedByUserId IS NULL`.
- `ON DELETE SET NULL` on `usedByUserId`: if the created account is later deleted (GDPR erasure),
  the code row survives as a spent/auditable record without dangling FK or re-enabling the code
  (it stays spent because `usedAt` remains set — see §4 claim predicate uses `usedByUserId IS NULL`,
  so a deletion would technically re-open it; to avoid that, the claim predicate also checks
  `usedAt IS NULL`). **Claim predicate: `revoked = false AND usedByUserId IS NULL AND usedAt IS NULL`.**

---

## 4. Server logic (`server/inviteCodes.ts`)

- **`isInviteGateEnabled(): boolean`** — `process.env.INVITE_GATE_ENABLED === 'true'`. Default off.
- **`normalizeCode(raw: string): string`** — uppercase, strip non-alphanumerics (removes the
  display hyphen and spaces). Used on every input + at mint time.
- **`generateCode(): string`** — 8 chars from the ambiguity-free alphabet
  `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no `0 O 1 I L`), via `crypto.randomInt`. Displayed as
  `XXXX-XXXX`; stored normalized (no hyphen).
- **`claimInviteCode(tx, normalizedCode, userId): Promise<boolean>`** — atomic:
  `UPDATE invite_codes SET usedByUserId=$userId, usedAt=now() WHERE code=$code AND revoked=false
  AND usedByUserId IS NULL AND usedAt IS NULL RETURNING id`. Returns true iff a row was claimed.
  Runs **inside the same transaction** as user creation so a failed claim rolls back the user, and
  concurrent claims of one code race-safely (only one UPDATE matches).
- **`isCodeValid(normalizedCode): Promise<boolean>`** — read-only check (for the validate
  endpoint): a row exists with `revoked=false AND usedByUserId IS NULL AND usedAt IS NULL`.
- **`mintCodes(count, label?): Promise<string[]>`**, **`listCodes()`**, **`revokeCode(code)`** — for the CLI.

---

## 5. HTTP surface (`server/routes.ts`)

- **`GET /api/invite/required`** → `{ required: boolean }` = `isInviteGateEnabled()`. Public, no
  auth. Lets the client decide whether to show the invite step.
- **`POST /api/invite/validate`** (body `{ code }`) → `{ valid: boolean }`. Public,
  **rate-limited** with a dedicated limiter (e.g. 20/min/IP) to block brute-forcing. When the gate
  is off, returns `{ valid: true }` (the step won't be shown anyway). UX-only; never consumes.
- **`POST /api/users/anonymous`** (existing) — modified: when `isInviteGateEnabled()`, read
  `inviteCode` from the body, `normalizeCode` it, and perform `claimInviteCode` **inside the
  user-creation transaction**, passing the new user's id. If the gate is on and the claim fails
  (missing / invalid / used / revoked) → **`403 { message: 'A valid invite code is required.' }`**
  and **no account is created**. When the gate is off, the field is ignored and behavior is
  unchanged.
  - Note: this requires user creation to run in a transaction that also does the claim. If the
    current handler creates the user without an explicit transaction, wrap the create + claim in
    one `db.transaction`. The claim must reference the just-created user's id, so order is: begin tx
    → insert user → claim code with that id (rollback the whole tx if the claim returns 0 rows).

---

## 6. Onboarding UX (`OnboardingFlow.tsx`)

- Extend the step machine `'terms' | 'location'` → add `'invite'` as the **first** step.
- On mount, fetch `GET /api/invite/required`. If `required === false`, **start at `'terms'`** (skip
  invite entirely — preserves today's flow). If `true`, start at `'invite'`.
- The `'invite'` screen: a single text input ("Enter your invite code"), an explanatory line
  ("CoffeeShop is invite-only during the beta"), and a Continue button. On Continue: call
  `POST /api/invite/validate`; on `valid:false` show an inline error and stay; on `valid:true`
  store the code in component state and advance to `'terms'`.
- The stored code is passed to the account-creation call (`POST /api/users/anonymous`) as
  `inviteCode`, alongside the existing fields. (Find the existing account-creation call site — it
  happens after the location step — and thread the code through.)
- **Style:** match the existing onboarding screens (Café Quotidien). It's a single input following
  current patterns, so no separate Claude Design prompt is needed.
- **Re-validation safety:** because the code is only *validated* (not consumed) at the invite step,
  the authoritative consume happens atomically at account creation. If the code was claimed by
  someone else between the two calls, account creation returns 403 and the client shows the invite
  error again.

---

## 7. CLI (`scripts/mintInviteCodes.ts`)

Run via `tsx` (needs `DATABASE_URL` prefixed, like the other scripts):
- `--count N [--label "june-friends"]` → mints N codes, prints them in `XXXX-XXXX` display form.
- `--list` → prints `code | status (unused/used/revoked) | used-by (username) | created`.
- `--revoke CODE` → sets `revoked=true` for an unused code (no-op/notice if already used).

Mirrors the existing `scripts/createAdmin.ts` conventions (argument parsing, DB access, exit codes).

---

## 8. Error handling

- Gate on + missing/blank `inviteCode` at signup → 403 (no account).
- Gate on + invalid/used/revoked code → 403 (no account).
- Validate endpoint malformed body → 400.
- Brute-force: validate endpoint rate-limited; code entropy (~32⁸) makes guessing infeasible.
- Race: atomic claim guarantees one winner; the loser gets a 403 with the invite error.

---

## 9. Testing

Integration (`tests/integration/inviteGate.test.ts`), toggling `INVITE_GATE_ENABLED` per-case:
- **Gate off (default):** `POST /api/users/anonymous` with no code → 200 (unchanged).
- **Gate on, valid code:** mint a code, signup with it → 200; the code row is now
  `usedByUserId = <new user>`, `usedAt` set.
- **Gate on, used code:** reusing a claimed code → 403, no second account.
- **Gate on, revoked code:** → 403.
- **Gate on, missing code:** → 403.
- **Race:** two concurrent signups with the same code → exactly one 200, one 403; the code is
  claimed once.
- **Validate endpoint:** valid/used/revoked/missing → correct `{valid}`; `GET /api/invite/required`
  reflects the flag.
- **CLI:** a thin unit test of `generateCode` (format/alphabet) and `mintCodes`/`claimInviteCode`
  via the module (the script wrapper is exercised manually).

The existing 373-test suite must stay green (the gate defaults off, so all current anon-signup
tests are unaffected).

---

## 10. Docs to update on implementation

- `CLAUDE.md` — `INVITE_GATE_ENABLED` env var + the `scripts/mintInviteCodes.ts` command.
- `.env.production.example` — `INVITE_GATE_ENABLED=true` (with a note: required for the closed beta).
- `docs/01_development/06_api_and_websocket.md` — the new invite endpoints + the `inviteCode` field.
- `docs/03_hosting/07_go_live_checklist.md` — "set `INVITE_GATE_ENABLED=true` + mint codes" as a
  beta launch step.

---

## 11. Open assumptions (confirmed with founder)

- Single-use per-invitee codes; CLI management; gate off by default / on via prod env; invite step
  is the first onboarding screen. ✅
