# Launch-Window Free Pro — Design Spec

**Date:** 2026-06-05
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (single founder)
**Origin:** Item **A1** of the web launch pre-flight checklist.

---

## 1. Goal & Context

For the first ~6 months after the web launch, **every user is treated as Pro for free** — the
product's monetization stand-in while we validate traction (no payments are enabled).
Today this is **not implemented**: `users.tier` defaults to `'free'` and Pro is only ever
set by the admin-grant endpoint (`storage.ts:407`) or Bean redeem. `server/entitlements.ts#isPro()`
is a pure per-user check with no notion of a launch window.

This feature adds a **launch-window override** so that, while the window is open, all users
(registered and anonymous) get full Pro **feature access** without per-user grants, and the
system **reverts cleanly** to real entitlements when the window closes.

### Key product decision (made during brainstorming)
**Features for all, but the badge stays honest.** During the window everyone gets Pro
*features* (e.g. Ghost Mode), but the public **ProMark badge** other users see reflects only
*genuinely-granted* Pro (≈ nobody at launch). This keeps the badge meaningful for the paid
era. Consequence: `isPro()` stays the pure "real Pro" check (badge signal); a separate
`hasProAccess()` gates features.

### Success criteria
- With `FREE_PRO_UNTIL` set to a future time, any user (incl. a fresh anonymous user) has Pro
  feature access and the client sees them as Pro (`tier`/`proExpiresAt`/`isPro` in their own
  payload reflect Pro).
- Other users do **not** show a ProMark badge unless they hold real granted Pro.
- With `FREE_PRO_UNTIL` unset/empty/past/malformed, behaviour is exactly today's (feature off,
  fail-safe).
- When the window ends, no per-user cleanup migration is required for the override itself;
  the only residue handled explicitly is leftover Ghost Mode (see §3.3).

---

## 2. Approach

**Chosen: env-date window + a feature-access helper.** Stateless — the override never writes
user rows, so revert is automatic. One focused change to `server/entitlements.ts` plus three
surgical wire-ups.

**Rejected alternatives:**
- **Auto-grant Pro on registration** (write `tier='pro'` per new row): doesn't cover existing
  users, pollutes rows, messy to un-grant later, collides with real admin grants.
- **DB-backed global flag** (runtime toggle): over-built for a one-time launch window (YAGNI);
  env is simpler. Can be revisited if runtime toggling is ever needed.

---

## 3. Design

### 3.1 `server/entitlements.ts` (the focused unit)

- **`isPro(user, now)` — UNCHANGED, stays pure.** Real check: `tier==='pro'` AND `proExpiresAt`
  in the future. This remains the **public badge** signal used by other-user payloads.
- **`isFreeProWindowActive(now = new Date())`** — reads `process.env.FREE_PRO_UNTIL`.
  - Unset / empty / unparseable / in the past → `false` (fail-safe OFF).
  - A valid ISO-8601 timestamp in the future → `true`.
  - Parse defensively (wrap `new Date(...)`/`Date.parse`); `NaN` → `false`.
- **`hasProAccess(user, now = new Date())`** = `isPro(user, now) || isFreeProWindowActive(now)`.
  The **feature-access gate** — use this wherever a *self* Pro capability is gated.
- **`effectiveSelfEntitlement(user, now = new Date())`** → `{ tier, proExpiresAt, isPro }` for
  **own-user** serialization:
  - Window active and user is not already real-Pro → `tier:'pro'`,
    `proExpiresAt: <window end Date from FREE_PRO_UNTIL>`, `isPro:true`.
  - Otherwise → the user's raw `tier`/`proExpiresAt` and `isPro(user, now)`.
  - The DB row is never mutated.

### 3.2 Wire-ups (surgical)

- **`sanitizeCurrentUser`** (`server/routes.ts:129`, own-user payload) → derive `tier`,
  `proExpiresAt`, and `isPro` from `effectiveSelfEntitlement(user)` instead of raw fields +
  `isPro(user)`. This is what makes the client see Pro during the window.
- **`sanitizeUserData`** (`server/routes.ts:107`, other-user payload) and
  **`friendRoutes`** (`server/friendRoutes.ts:24`) → **keep pure `isPro(user)`** (honest badge).
  No change.
- **Ghost-mode enable gate** (`server/routes.ts:2435`) → change `!isPro(user)` to
  `!hasProAccess(user)`, so anyone can enable Ghost Mode during the window.

### 3.3 Edge case — leftover Ghost Mode after the window

A free user who enables Ghost Mode during the window has `ghostMode=true` on a `tier='free'`
row. The current lazy-reset in `getUserBySessionToken` (`storage.ts:363`) only fires for
`tier==='pro'`, so it would leave such a user **ghosted forever** after the window ends.

**Fix:** broaden the lazy-reset condition to:
```
if (!hasProAccess(user) && (user.tier === 'pro' || user.ghostMode)) {
  // reset tier:'free', proExpiresAt:null, ghostMode:false
}
```
- Idempotent (a plain free user with no ghost → condition false → no write).
- Never fires while the window is active (`hasProAccess` is true).
- After the window: clears both genuinely-lapsed real Pro **and** window-leftover ghost.

> The lazy-reset must import/use `hasProAccess` (not bare `isPro`) for this condition, while
> the real-Pro-lapse semantics it already had are preserved (a lapsed real-Pro user has
> `hasProAccess===false` once the window is also closed).

### 3.4 Configuration & docs

- New env var **`FREE_PRO_UNTIL`** — ISO-8601 timestamp (e.g. `2026-12-12T00:00:00Z`). Unset =
  feature OFF (default, safe).
- Document in `.env.example`, `.env.production.example`, and `CLAUDE.md` (Environment Variables
  / Pro Tier sections).

---

## 4. Testing

**Unit (`server/entitlements.ts`):**
- `isFreeProWindowActive`: unset → false; empty → false; malformed (`"soon"`) → false; past
  timestamp → false; future timestamp → true.
- `hasProAccess`: free user + window active → true; free user + window off → false; real-Pro
  user + window off → true (unchanged).
- `isPro` is **unaffected** by the window (a free user is not `isPro` even mid-window — guards
  the badge).
- `effectiveSelfEntitlement`: free user mid-window → `tier:'pro'`, `proExpiresAt` = window end,
  `isPro:true`; window off → raw values; real-Pro user mid-window → keeps their real
  `proExpiresAt` (not overwritten by the window end).

**Integration (supertest):**
- Ghost-mode enable succeeds for a free user while the window is active (was `403`).
- Own-user payload (`GET /api/users/me` or equivalent) reports Pro fields during the window.
- Other-user/friend payload does **not** report `isPro:true` for a free user during the window
  (badge honesty).
- Post-window lazy-reset clears `ghostMode` for a free user who had enabled it during the
  window (simulate by loading the session with the window closed).

---

## 5. Out of scope (YAGNI)

- No DB flag / admin runtime toggle.
- No per-user Pro grants on registration.
- No UI changes (web already keys off `isPro`/`tier`; effective payload covers it).
- No Beans/redeem changes (redeem still works; pointless-but-harmless during the window).
- Mobile UI is unaffected by the web launch but benefits automatically (server-side override).

---

## 6. Launch decisions log (A2 / A3 / A4)

Recorded here for traceability. **A2 and A3 are now their own pre-launch build items** and will
each need a separate brainstorm/spec; this spec implements only A1.

| Item | Decision (2026-06-05) | Implication |
|------|----------------------|-------------|
| **A2 — Web push** | **Build minimal Web Push before the web launch** (rather than accept the gap). | New feature: Web Push API + service worker + server wiring. Needs its own spec. Adds pre-launch scope; note BD low/mid Android OEMs aggressively throttle background work, so delivery will be imperfect even when built. |
| **A3 — Moderation** | **Build extra moderation tooling before launch** (rather than only verifying existing report/block/ignore). | New work: auto-flagging / keyword filters / queue improvements atop the existing report→admin flow. Needs its own spec. Mitigates solo-founder moderation load for an anonymous app. |
| **A4 — Seed/demo users** | **Keep a small seeded floor** of believable users so the micro-market isn't empty on day one (plus the functional trivia/support/duel bots). | Seed-config choice, not a build. Risk to manage: in a tight micro-market, obvious fakes erode trust — keep the floor small and believable, and retire it as real density grows. |

> Scope note: choosing to build A2 + A3 before launch meaningfully expands pre-launch work
> beyond A1. Sequence them as separate specs after this one.

---

## 7. Documentation to update on implementation

Per `CLAUDE.md` (docs-as-code):
- `CLAUDE.md` — add `FREE_PRO_UNTIL` to Environment Variables; note the launch-window override
  in the Pro Tier section (and that `isPro()` is the badge signal vs `hasProAccess()` the
  feature gate).
- `.env.example` / `.env.production.example` — add `FREE_PRO_UNTIL` (commented, off by default).
- `docs/00_overview/04_roadmap.md` — note the launch-window free-Pro mechanism under Pro Tier.
