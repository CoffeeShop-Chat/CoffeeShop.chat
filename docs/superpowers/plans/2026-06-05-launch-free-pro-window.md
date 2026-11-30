# Launch-Window Free Pro Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While a launch window is open (`FREE_PRO_UNTIL` env timestamp), give every user full Pro **feature access** for free — without writing per-user rows and without making the public Pro **badge** dishonest.

**Architecture:** Keep `isPro()` a pure real-Pro check (the badge signal). Add `isFreeProWindowActive()`, `hasProAccess()` (= real Pro OR window active), and `effectiveSelfEntitlement()` to `server/entitlements.ts`. Gate *self* Pro features (own-user payload, ghost-mode enable) on `hasProAccess`; leave other-user payloads on `isPro`. Broaden the lazy-reset so a free user who enabled ghost during the window gets un-ghosted once the window closes. Stateless → revert is automatic.

**Tech Stack:** TypeScript, Express, Drizzle ORM, Vitest + supertest. Env-driven config.

**Source spec:** `docs/superpowers/specs/2026-06-05-launch-free-pro-window-design.md`

**Working branch:** `feat/launch-free-pro-window` (already checked out).

---

## File Structure

- Modify: `server/entitlements.ts` — add 3 functions (`isFreeProWindowActive`, `hasProAccess`, `effectiveSelfEntitlement`); `isPro` unchanged.
- Modify: `server/routes.ts` — `sanitizeCurrentUser` (~129) uses `effectiveSelfEntitlement`; ghost-mode gate (~2435) uses `hasProAccess`. `sanitizeUserData` (~107) unchanged.
- Modify: `server/storage.ts` — lazy-reset (~363) broadened to `hasProAccess` + clears leftover ghost.
- Modify: `server/friendRoutes.ts` — NO change (verify it keeps pure `isPro`).
- Test: `tests/unit/entitlements.test.ts` — extend with window/access/effective tests.
- Test: `tests/integration/pro-tier.test.ts` — add ghost-during-window + post-window cleanup + own-payload tests.
- Modify docs: `.env.example`, `.env.production.example`, `CLAUDE.md`, `docs/00_overview/04_roadmap.md`.

**Test env note:** these tests set/clear `process.env.FREE_PRO_UNTIL` per-test. Always restore it in a `finally`/`afterEach` so tests don't leak state. The integration suite already uses `createAnonUser(username)` (seeds a user + anonymous session directly via the DB) and `resetDb()` in `beforeEach`.

---

## Task 1: `isFreeProWindowActive()` — env-date window check

**Files:**
- Modify: `server/entitlements.ts`
- Test: `tests/unit/entitlements.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/unit/entitlements.test.ts`:

```typescript
import { isFreeProWindowActive } from "../../server/entitlements";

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
```

`afterEach` and `NOW` (`at("2026-06-03T12:00:00Z")`) already exist at the top of the file; add `afterEach` to the existing vitest import line: `import { describe, it, expect, afterEach } from "vitest";`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: FAIL — `isFreeProWindowActive` is not exported / not a function.

- [ ] **Step 3: Implement in `server/entitlements.ts`**

Add below `isPro`:

```typescript
/**
 * Launch-window override: when FREE_PRO_UNTIL (ISO-8601) is set to a future
 * instant, every user is treated as having Pro *feature access* for free.
 * Unset / empty / unparseable / past => false (fail-safe OFF). Does NOT make
 * isPro() true (the badge stays honest) — see hasProAccess().
 */
export function isFreeProWindowActive(now: Date = new Date()): boolean {
  const raw = process.env.FREE_PRO_UNTIL;
  if (!raw) return false;
  const end = Date.parse(raw);
  if (Number.isNaN(end)) return false;
  return end > now.getTime();
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: PASS (all `isFreeProWindowActive` + existing `isPro` tests green).

- [ ] **Step 5: Commit**

```bash
git add server/entitlements.ts tests/unit/entitlements.test.ts
git commit -m "feat(pro): add isFreeProWindowActive launch-window check"
```

---

## Task 2: `hasProAccess()` — feature-access gate

**Files:**
- Modify: `server/entitlements.ts`
- Test: `tests/unit/entitlements.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/unit/entitlements.test.ts`:

```typescript
import { hasProAccess } from "../../server/entitlements";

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
```

(`isPro` is already imported at the top of the file.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: FAIL — `hasProAccess` is not exported.

- [ ] **Step 3: Implement in `server/entitlements.ts`**

Add below `isFreeProWindowActive`:

```typescript
/**
 * Does the user get Pro *features* right now? True if they are real Pro OR the
 * free-Pro launch window is active. Use this for self/feature gates (ghost mode,
 * own-user effective entitlement). Do NOT use it for the public badge — that
 * stays on isPro().
 */
export function hasProAccess(
  user: Pick<User, "tier" | "proExpiresAt">,
  now: Date = new Date(),
): boolean {
  return isPro(user, now) || isFreeProWindowActive(now);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/entitlements.ts tests/unit/entitlements.test.ts
git commit -m "feat(pro): add hasProAccess feature-access gate"
```

---

## Task 3: `effectiveSelfEntitlement()` — own-user effective view

**Files:**
- Modify: `server/entitlements.ts`
- Test: `tests/unit/entitlements.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/unit/entitlements.test.ts`:

```typescript
import { effectiveSelfEntitlement } from "../../server/entitlements";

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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: FAIL — `effectiveSelfEntitlement` is not exported.

- [ ] **Step 3: Implement in `server/entitlements.ts`**

Add below `hasProAccess`:

```typescript
/**
 * The Pro view to serialize into a user's OWN payload. While the launch window
 * is active, a non-real-Pro user is presented as Pro until the window end, so
 * clients unlock Pro UI — without mutating the DB row. Real Pro users keep their
 * real expiry. Use ONLY for own-user serialization (sanitizeCurrentUser), never
 * for other-user payloads.
 */
export function effectiveSelfEntitlement(
  user: Pick<User, "tier" | "proExpiresAt">,
  now: Date = new Date(),
): { tier: "free" | "pro"; proExpiresAt: Date | null; isPro: boolean } {
  if (isPro(user, now)) {
    return { tier: "pro", proExpiresAt: user.proExpiresAt ?? null, isPro: true };
  }
  if (isFreeProWindowActive(now)) {
    return { tier: "pro", proExpiresAt: new Date(Date.parse(process.env.FREE_PRO_UNTIL as string)), isPro: true };
  }
  return { tier: user.tier as "free" | "pro", proExpiresAt: user.proExpiresAt ?? null, isPro: false };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/entitlements.ts tests/unit/entitlements.test.ts
git commit -m "feat(pro): add effectiveSelfEntitlement for own-user payload"
```

---

## Task 4: Own-user payload reflects effective Pro (`sanitizeCurrentUser`)

**Files:**
- Modify: `server/routes.ts` (~129–151, `sanitizeCurrentUser`)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `tests/integration/pro-tier.test.ts` (inside the file, a new `describe`). It exercises the own-user payload via `GET /api/users/me` with the window on. Restore env after.

```typescript
describe("Free-Pro launch window — own payload", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("a free user sees themselves as Pro while the window is active", async () => {
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const u = (await createAnonUser("window_self")).body;
    const res = await request(app).get("/api/users/me")
      .set("Cookie", `sessionToken=${u.sessionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.isPro).toBe(true);
    expect(res.body.tier).toBe("pro");
    expect(res.body.proExpiresAt).toBeTruthy();
  });

  it("with the window off, a free user sees themselves as free", async () => {
    delete process.env.FREE_PRO_UNTIL;
    const u = (await createAnonUser("window_self_off")).body;
    const res = await request(app).get("/api/users/me")
      .set("Cookie", `sessionToken=${u.sessionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.isPro).toBe(false);
    expect(res.body.tier).toBe("free");
  });
});
```

> Route confirmed: `GET /api/users/me` (`server/routes.ts:2416`, `authenticateSession`) returns `sanitizeCurrentUser(user)`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "own payload"`
Expected: FAIL — `tier` is `"free"` / `isPro` is `false` even with the window on (sanitizeCurrentUser still uses raw fields).

- [ ] **Step 3: Implement — update `sanitizeCurrentUser`**

In `server/routes.ts`, ensure the import includes the new helper:
```typescript
import { isPro, effectiveSelfEntitlement } from "./entitlements";
```
Then in `sanitizeCurrentUser` (~129), replace the three raw lines
```typescript
    tier: user.tier,
    proExpiresAt: user.proExpiresAt,
    ...
    isPro: isPro(user),
```
by computing the effective view once at the top of the function and using it:
```typescript
function sanitizeCurrentUser(user: User): Partial<User> & { hasLocation?: boolean; isPro: boolean } {
  const eff = effectiveSelfEntitlement(user);
  return {
    id: user.id,
    username: user.username,
    avatarUrl: user.avatarUrl,
    ageRange: user.ageRange,
    gender: user.gender,
    bio: user.bio,
    city: user.city,
    country: user.country,
    latitude: user.latitude,
    longitude: user.longitude,
    lastActive: user.lastActive,
    createdAt: user.createdAt,
    averageRating: user.averageRating,
    ratingCount: user.ratingCount,
    tier: eff.tier,
    proExpiresAt: eff.proExpiresAt,
    ghostMode: user.ghostMode,
    isPro: eff.isPro,
    beanBalance: user.beanBalance,
    // hasLocation computed field unchanged below
```
Keep the rest of the function body (the `hasLocation` computation and closing) exactly as-is. Do NOT touch `sanitizeUserData` (other users keep the honest badge).

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "own payload"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): own-user payload reflects launch-window Pro access"
```

---

## Task 5: Ghost-mode enable gated on `hasProAccess`

**Files:**
- Modify: `server/routes.ts` (~2435, ghost-mode route)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `tests/integration/pro-tier.test.ts`:

```typescript
describe("Free-Pro launch window — ghost mode", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  // Established CSRF pattern (see tests/integration/friends.test.ts, gdpr.test.ts):
  // GET /api/csrf-token with the session cookie returns { csrfToken }.
  async function csrf(token: string) {
    const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
    return res.body.csrfToken as string;
  }

  it("free user can enable ghost mode while the window is active", async () => {
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const u = (await createAnonUser("ghost_window")).body;
    const res = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${u.sessionToken}`)
      .set("x-csrf-token", await csrf(u.sessionToken))
      .send({ enabled: true });
    expect(res.status).toBe(200);
    expect(res.body.ghostMode).toBe(true);
  });

  it("free user is refused ghost mode (403) when the window is off", async () => {
    delete process.env.FREE_PRO_UNTIL;
    const u = (await createAnonUser("ghost_no_window")).body;
    const res = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${u.sessionToken}`)
      .set("x-csrf-token", await csrf(u.sessionToken))
      .send({ enabled: true });
    expect(res.status).toBe(403);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "ghost mode"`
Expected: FAIL — the enable case returns `403` because the gate still uses `isPro(user)`.

- [ ] **Step 3: Implement — gate on `hasProAccess`**

In `server/routes.ts`, update the import:
```typescript
import { isPro, effectiveSelfEntitlement, hasProAccess } from "./entitlements";
```
In the ghost-mode route (~2435), change:
```typescript
      // Enabling requires Pro; disabling is always allowed.
      if (enabled && !isPro(user)) {
        return res.status(403).json({ message: 'Pro required' });
      }
```
to:
```typescript
      // Enabling requires Pro access (real Pro OR the free-Pro launch window);
      // disabling is always allowed.
      if (enabled && !hasProAccess(user)) {
        return res.status(403).json({ message: 'Pro required' });
      }
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "ghost mode"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/routes.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): allow ghost mode during the free-Pro window"
```

---

## Task 6: Lazy-reset clears leftover ghost after the window

**Files:**
- Modify: `server/storage.ts` (~358–372, `getUserBySessionToken`)
- Test: `tests/integration/pro-tier.test.ts`

The current reset only fires for `tier === "pro"`. A free user who enabled ghost during the window would stay ghosted forever after it closes. Broaden the condition to use `hasProAccess` and also catch a free+ghost row.

- [ ] **Step 1: Write the failing test**

Add to `tests/integration/pro-tier.test.ts`:

```typescript
describe("Free-Pro launch window — post-window ghost cleanup", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("un-ghosts a free user (who ghosted during the window) once the window is closed", async () => {
    // Simulate the leftover state directly: a free user with ghostMode=true.
    const u = (await createAnonUser("ghost_leftover")).body;
    await db.update(users).set({ tier: "free", proExpiresAt: null, ghostMode: true })
      .where(eq(users.id, u.user.id));

    // Window is OFF -> next session load should clean it up.
    delete process.env.FREE_PRO_UNTIL;
    const loaded = await storage.getUserBySessionToken(u.sessionToken);
    expect(loaded?.ghostMode).toBe(false);

    const [row] = await db.select().from(users).where(eq(users.id, u.user.id));
    expect(row.ghostMode).toBe(false);
    expect(row.tier).toBe("free");
  });

  it("does NOT un-ghost while the window is still active", async () => {
    const u = (await createAnonUser("ghost_active")).body;
    await db.update(users).set({ tier: "free", proExpiresAt: null, ghostMode: true })
      .where(eq(users.id, u.user.id));
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const loaded = await storage.getUserBySessionToken(u.sessionToken);
    expect(loaded?.ghostMode).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "post-window ghost cleanup"`
Expected: FAIL — the first test still sees `ghostMode === true` (current reset ignores `tier === "free"` rows).

- [ ] **Step 3: Implement — broaden the lazy-reset**

In `server/storage.ts`, confirm the import (line 122 already has `import { isPro } from './entitlements';`). Change it to also import `hasProAccess`:
```typescript
import { isPro, hasProAccess } from './entitlements';
```
Then replace the reset block (~363):
```typescript
    // Lazy expiry reset: a lapsed Pro loses tier + ghost on next session load.
    if (user.tier === "pro" && !isPro(user)) {
```
with:
```typescript
    // Lazy reset on session load: once a user has no Pro access (real Pro lapsed
    // AND the free-Pro window is closed), drop any Pro tier and any leftover ghost
    // (a free user may have enabled ghost during the free-Pro window).
    if (!hasProAccess(user) && (user.tier === "pro" || user.ghostMode)) {
```
Leave the body (`db.update(...).set({ tier: "free", proExpiresAt: null, ghostMode: false })...`) unchanged.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "post-window ghost cleanup"`
Expected: PASS (both: cleanup when off, no-op when active).

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/pro-tier.test.ts
git commit -m "fix(pro): clear leftover ghost mode after the free-Pro window closes"
```

---

## Task 7: Verify badge honesty + friendRoutes unchanged (regression guard)

**Files:**
- Test: `tests/integration/pro-tier.test.ts`
- Verify-only: `server/friendRoutes.ts`, `server/routes.ts` `sanitizeUserData`

- [ ] **Step 1: Write the failing/guard test**

Add to `tests/integration/pro-tier.test.ts` — proves other-user payloads do NOT show a free user as Pro during the window:

```typescript
describe("Free-Pro launch window — badge stays honest", () => {
  const ORIG = process.env.FREE_PRO_UNTIL;
  afterEach(() => {
    if (ORIG === undefined) delete process.env.FREE_PRO_UNTIL;
    else process.env.FREE_PRO_UNTIL = ORIG;
  });

  it("a free target is NOT isPro in another user's discovery payload during the window", async () => {
    process.env.FREE_PRO_UNTIL = "2099-01-01T00:00:00Z";
    const viewer = (await createAnonUser("badge_viewer")).body;
    const target = (await createAnonUser("badge_target")).body;
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, viewer.user.id));
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, target.user.id));

    const res = await request(app).get("/api/users/active")
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const t = res.body.users.find((u: any) => u.id === target.user.id);
    expect(t).toBeTruthy();
    expect(t.isPro).toBe(false); // window grants features, not the public badge
  });
});
```

- [ ] **Step 2: Run the test**

Run: `npx vitest run tests/integration/pro-tier.test.ts -t "badge stays honest"`
Expected: PASS immediately — `sanitizeUserData` already uses pure `isPro(user)`, which the window does not affect. (If it FAILS, something wired the window into the other-user path — fix by reverting that path to `isPro`.)

- [ ] **Step 3: Verify `friendRoutes.ts` is untouched**

Run: `grep -n "isPro\|hasProAccess\|effectiveSelfEntitlement" server/friendRoutes.ts`
Expected: only `isPro(user)` at ~line 24 (no `hasProAccess`/effective). No change needed — this confirms the friend badge stays honest.

- [ ] **Step 4: Commit**

```bash
git add tests/integration/pro-tier.test.ts
git commit -m "test(pro): guard badge honesty for other-user payloads during the window"
```

---

## Task 8: Config docs + roadmap

**Files:**
- Modify: `.env.example`, `.env.production.example`, `CLAUDE.md`, `docs/00_overview/04_roadmap.md`

- [ ] **Step 1: Add `FREE_PRO_UNTIL` to `.env.example`**

Append:
```bash
# Launch-window free Pro: while set to a FUTURE ISO-8601 instant, every user gets
# Pro *feature* access for free (the public Pro badge still reflects only real Pro).
# Unset/empty/past = OFF (default). Example: 2026-12-12T00:00:00Z
# FREE_PRO_UNTIL=
```

- [ ] **Step 2: Add the same block to `.env.production.example`**

Append the identical commented block (so production operators see it).

- [ ] **Step 3: Document in `CLAUDE.md`**

In the **Environment Variables → Optional** list, add:
```
- `FREE_PRO_UNTIL` - ISO-8601 instant; while in the future, all users get Pro *feature access* for free (launch-window stand-in for monetization). Unset/empty/past = off. `server/entitlements.ts#hasProAccess()` is the feature gate; `isPro()` stays the real-Pro **badge** signal; `effectiveSelfEntitlement()` drives the own-user payload. The lazy-reset in `getUserBySessionToken` clears leftover ghost mode once the window closes.
```
Also, in the **Pro Tier (Phase 1)** section near the `isPro` description, add one sentence: "A launch-window override (`FREE_PRO_UNTIL`) grants Pro *feature access* to everyone via `hasProAccess()` without touching `tier` rows; `isPro()` remains the honest badge."

- [ ] **Step 4: Note it in the roadmap**

In `docs/00_overview/04_roadmap.md`, under the **Pro Tier** section, add a row noting the launch-window free-Pro mechanism (`FREE_PRO_UNTIL`, `hasProAccess`) as Done once merged.

- [ ] **Step 5: Verify references resolve**

Run: `grep -rn "FREE_PRO_UNTIL" .env.example .env.production.example CLAUDE.md docs/00_overview/04_roadmap.md`
Expected: at least one match in each file.

- [ ] **Step 6: Commit**

```bash
git add .env.example .env.production.example CLAUDE.md docs/00_overview/04_roadmap.md
git commit -m "docs(pro): document FREE_PRO_UNTIL launch-window override"
```

---

## Task 9: Full suite + typecheck

**Files:** none (verification)

- [ ] **Step 1: Typecheck**

Run: `npm run check`
Expected: clean (no errors). Fixes any type mismatch in the `effectiveSelfEntitlement` return or imports.

- [ ] **Step 2: Run the full unit + integration suite**

Run: `npm test`
Expected: all green, including the pre-existing `isPro`, `pro-tier`, and ghost-mode tests (no regressions). The integration suite needs the `geowhisper_test` DB — if it's missing, run `bash scripts/setup-test-db.sh` first.

- [ ] **Step 3: Confirm env hygiene**

Run: `grep -rn "process.env.FREE_PRO_UNTIL" tests/`
Expected: every test that sets it also restores it (each describe has an `afterEach`). Spot-check no test leaves it set.

- [ ] **Step 4 (no commit needed if clean).** If Step 1/2 required fixes, commit them:

```bash
git add -A
git commit -m "chore(pro): typecheck + full-suite green for the free-Pro window"
```

---

## Notes for the executor

- **Order matters:** Tasks 1→3 build the entitlements unit (pure, fully unit-tested) before any route touches it. Tasks 4→6 wire it in. Task 7 is a regression guard. Don't reorder 1–3.
- **Don't make the window affect `isPro()` or `sanitizeUserData`/`friendRoutes`.** The whole point of the chosen design is that the *badge* stays honest; only *self* gates use `hasProAccess`/`effectiveSelfEntitlement`.
- **Route/CSRF specifics (resolved):** own-user route is `GET /api/users/me`; CSRF is `GET /api/csrf-token` → `{ csrfToken }` → `x-csrf-token` header (matches `tests/integration/friends.test.ts`). The plan's test code already uses these — no need to re-derive.
- **No DB migration:** this feature writes no new columns and no per-user grant rows. `FREE_PRO_UNTIL` is pure config.
