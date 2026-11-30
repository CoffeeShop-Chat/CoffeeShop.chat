# Pro Tier — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the entitlement core (`tier`/`proExpiresAt`/`ghostMode` + `isPro()` gate), an admin grant-for-testing, Ghost Mode (consent-based discovery hiding with anti-stalking invariants), and server-side location grid-snapping — the foundation a later Beans economy will plug into.

**Architecture:** Add three nullable/defaulted columns to `users` (no unique constraints → `db:push` is non-destructive). A pure `server/entitlements.ts#isPro()` is the single gate, consumed by `sanitizeUserData` (exposes a computed `isPro` boolean, never raw billing fields) and the Ghost Mode toggle. Ghost users are excluded from the four discovery queries via a plain `ghost_mode = false` predicate; conversation paths are deliberately untouched. A `server/locationPrivacy.ts#snapCoord()` quantizes coordinates to a ~1 km grid before any distance is computed or returned.

**Tech Stack:** TypeScript, Express, Drizzle ORM + PostgreSQL, Zod, Vitest + supertest (`geowhisper_test` DB).

**Spec:** `docs/superpowers/specs/2026-06-02-pro-tier-phase1-entitlement-ghost-mode-design.md`
**Branch:** `feature/pro-tier-phase1` (already exists, spec committed).
**Out of scope:** Beans economy/ledger/earning, local-gateway purchase, presence control, advanced filters, higher limits, ad-free, cosmetics (later phases).

---

## File Structure

- **Create** `server/entitlements.ts` — pure `isPro(user, now?)`. One responsibility: "is this user currently Pro."
- **Create** `server/locationPrivacy.ts` — `snapCoord()` / grid quantization for discovery distances.
- **Create** `tests/unit/entitlements.test.ts`, `tests/unit/locationPrivacy.test.ts`.
- **Create** `tests/integration/pro-tier.test.ts` — entitlement exposure, admin grant, ghost mode, anti-stalking, grid-snapped distance.
- **Modify** `shared/schema.ts` — `users` columns + `TIERS` const + ghost-mode Zod body schema.
- **Modify** `server/storage.ts` — lazy expiry reset in `getUserBySessionToken`; `grantPro`/`revokePro`/`setGhostMode`; `ghost_mode = false` in `getUsersWithinRadius`/`getMatchCandidates`/`getUsersByDistrict`/`getUsersByCity`; snap coords in distance calcs; `IStorage` interface additions.
- **Modify** `server/routes.ts` — `isPro` in `sanitizeUserData`; `tier`/`proExpiresAt`/`ghostMode`/`isPro` in `sanitizeCurrentUser`; `POST /api/users/me/ghost-mode`.
- **Modify** `server/adminRoutes.ts` — `POST`/`DELETE /api/admin/users/:id/pro`.
- **Modify** docs (final task).

---

## Task 1: Schema — entitlement + ghost fields

**Files:**
- Modify: `shared/schema.ts:6-32` (users table), after line 28 (`ratingCount`)
- Modify: `shared/schema.ts` near the other enums (e.g. after `INTERESTS`/`DIFFICULTIES`)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Add the columns + enum to `shared/schema.ts`**

In the `users` table object, after `ratingCount: integer("rating_count").default(0),` (line 28) add:

```ts
  tier: varchar("tier", { length: 10 }).notNull().default("free"),       // 'free' | 'pro'
  proExpiresAt: timestamp("pro_expires_at"),                              // null unless Pro
  ghostMode: boolean("ghost_mode").notNull().default(false),             // hide from discovery
```

Near the other shared enums add:

```ts
export const TIERS = ['free', 'pro'] as const;
```

- [ ] **Step 2: Push schema to the test DB**

Run: `bash scripts/setup-test-db.sh`
Expected: completes without prompts (new columns are nullable/defaulted, no unique constraint → no truncate question). The test DB is always clean.

- [ ] **Step 3: Write the failing test (defaults)**

Create `tests/integration/pro-tier.test.ts`:

```ts
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function createAnonUser(username: string) {
  return request(app).post("/api/users/anonymous").send({ username, interests: ["coffee"] });
}

describe("Pro entitlement — schema defaults", () => {
  it("new users default to free / no expiry / not ghost", async () => {
    const { body } = await createAnonUser("defaults_user");
    const [row] = await db.select().from(users).where(eq(users.id, body.user.id));
    expect(row.tier).toBe("free");
    expect(row.proExpiresAt).toBeNull();
    expect(row.ghostMode).toBe(false);
  });
});
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: PASS (the defaults come from the schema). If the columns are missing it FAILS with a DB column error — that confirms the push is required.

- [ ] **Step 5: Commit**

```bash
git add shared/schema.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): add tier/proExpiresAt/ghostMode user columns + TIERS"
```

**Dev-DB migration note (not run by this task):** on the populated dev DB, apply the same three columns via `npm run db:push` (answer **No** to any truncate prompt) or `ALTER TABLE users ADD COLUMN ... ` — all three are nullable/defaulted, so it is non-destructive and needs no backfill.

---

## Task 2: `isPro()` entitlement gate (pure)

**Files:**
- Create: `server/entitlements.ts`
- Test: `tests/unit/entitlements.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/entitlements.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { isPro } from "../../server/entitlements";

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
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: FAIL — `Cannot find module '../../server/entitlements'`.

- [ ] **Step 3: Implement `server/entitlements.ts`**

```ts
import type { User } from "@shared/schema";

/** Is the user currently a paying Pro? Tier must be 'pro' AND not expired. */
export function isPro(
  user: Pick<User, "tier" | "proExpiresAt">,
  now: Date = new Date(),
): boolean {
  return user.tier === "pro" && !!user.proExpiresAt && user.proExpiresAt.getTime() > now.getTime();
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/unit/entitlements.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add server/entitlements.ts tests/unit/entitlements.test.ts
git commit -m "feat(pro): pure isPro() entitlement gate"
```

---

## Task 3: Expose `isPro` + lazy expiry reset

**Files:**
- Modify: `server/routes.ts:102-118` (`sanitizeUserData`) and `:122-144` (`sanitizeCurrentUser`)
- Modify: `server/storage.ts:301-311` (`getUserBySessionToken`)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/pro-tier.test.ts`:

```ts
describe("Pro entitlement — exposure & lazy reset", () => {
  it("sanitizeUserData exposes isPro but never raw billing fields to others", async () => {
    // viewer + a Pro target in the same city so the target shows in /active
    const viewer = (await createAnonUser("viewer_a")).body;
    const target = (await createAnonUser("target_a")).body;
    await db.update(users)
      .set({ city: "Dhaka", country: "Bangladesh", tier: "pro", proExpiresAt: new Date(Date.now() + 86400000) })
      .where(eq(users.id, target.user.id));
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, viewer.user.id));

    const res = await request(app).get("/api/users/active")
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const t = res.body.users.find((u: any) => u.id === target.user.id);
    expect(t).toBeTruthy();
    expect(t.isPro).toBe(true);
    expect(t.tier).toBeUndefined();
    expect(t.proExpiresAt).toBeUndefined();
    expect(t.ghostMode).toBeUndefined();
  });

  it("lazy reset clears expired Pro + ghostMode on session load", async () => {
    const { body } = await createAnonUser("expired_pro");
    await db.update(users)
      .set({ tier: "pro", proExpiresAt: new Date(Date.now() - 1000), ghostMode: true })
      .where(eq(users.id, body.user.id));
    // any authenticated call loads the session → triggers reset
    await request(app).get("/api/users/active").set("Cookie", `sessionToken=${body.sessionToken}`);
    const [row] = await db.select().from(users).where(eq(users.id, body.user.id));
    expect(row.tier).toBe("free");
    expect(row.proExpiresAt).toBeNull();
    expect(row.ghostMode).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: FAIL — `t.isPro` is `undefined`; the expired row is not reset.

- [ ] **Step 3: Implement — sanitizers**

In `server/routes.ts`, add the import near the top with the other server imports:

```ts
import { isPro } from "./entitlements";
```

In `sanitizeUserData` (line 102), add to the returned object (after `ratingCount`):

```ts
    isPro: isPro(user),
    // Do NOT include: tier, proExpiresAt, ghostMode (private billing/state)
```

In `sanitizeCurrentUser` (line 122), add to the returned object (after `ratingCount`):

```ts
    tier: user.tier,
    proExpiresAt: user.proExpiresAt,
    ghostMode: user.ghostMode,
    isPro: isPro(user),
```

- [ ] **Step 4: Implement — lazy reset in `getUserBySessionToken`**

In `server/storage.ts`, add the import alongside the existing imports:

```ts
import { isPro } from "./entitlements";
```

Replace `getUserBySessionToken` (lines 301-311) with:

```ts
  async getUserBySessionToken(token: string): Promise<User | undefined> {
    const [session] = await db
      .select({ user: users })
      .from(anonymousSessions)
      .innerJoin(users, eq(anonymousSessions.userId, users.id))
      .where(and(
        eq(anonymousSessions.sessionToken, token),
        gt(anonymousSessions.expiresAt, new Date())
      ));
    const user = session?.user;
    if (!user) return undefined;
    // Lazy expiry reset: a lapsed Pro loses tier + ghost on next session load.
    if (user.tier === "pro" && !isPro(user)) {
      const [reset] = await db.update(users)
        .set({ tier: "free", proExpiresAt: null, ghostMode: false })
        .where(eq(users.id, user.id))
        .returning();
      return reset ?? user;
    }
    return user;
  }
```

- [ ] **Step 5: Run to verify they pass**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: PASS (both new tests + Task 1's).

- [ ] **Step 6: Commit**

```bash
git add server/routes.ts server/storage.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): expose computed isPro; lazy-reset expired Pro on session load"
```

---

## Task 4: Admin grant / revoke Pro (billing stand-in)

**Files:**
- Modify: `server/storage.ts` — `IStorage` interface + `DatabaseStorage` methods
- Modify: `server/adminRoutes.ts:539-612` (after the ban/unban routes)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing tests (storage-level + auth guard)**

Append to `tests/integration/pro-tier.test.ts`:

```ts
import { storage } from "../../server/storage";

describe("admin grant/revoke Pro", () => {
  it("grantPro sets tier+expiry; revokePro clears tier/expiry/ghost", async () => {
    const { body } = await createAnonUser("grant_target");
    const granted = await storage.grantPro(body.user.id, 30);
    expect(granted?.tier).toBe("pro");
    expect(granted?.proExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
    await db.update(users).set({ ghostMode: true }).where(eq(users.id, body.user.id));
    const revoked = await storage.revokePro(body.user.id);
    expect(revoked?.tier).toBe("free");
    expect(revoked?.proExpiresAt).toBeNull();
    expect(revoked?.ghostMode).toBe(false);
  });

  it("the admin grant route rejects non-admins", async () => {
    const { body } = await createAnonUser("not_admin");
    const res = await request(app)
      .post(`/api/admin/users/${body.user.id}/pro`)
      .send({ days: 30 });
    expect([401, 403]).toContain(res.status);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: FAIL — `storage.grantPro is not a function`.

- [ ] **Step 3: Implement storage methods**

In `server/storage.ts`, add to the `IStorage` interface (near the other user methods):

```ts
  grantPro(userId: string, days: number): Promise<User | undefined>;
  revokePro(userId: string): Promise<User | undefined>;
  setGhostMode(userId: string, enabled: boolean): Promise<User | undefined>;
```

Add to `DatabaseStorage` (near `updateUser`):

```ts
  async grantPro(userId: string, days: number): Promise<User | undefined> {
    const proExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const [user] = await db.update(users)
      .set({ tier: "pro", proExpiresAt })
      .where(eq(users.id, userId))
      .returning();
    return user || undefined;
  }

  async revokePro(userId: string): Promise<User | undefined> {
    const [user] = await db.update(users)
      .set({ tier: "free", proExpiresAt: null, ghostMode: false })
      .where(eq(users.id, userId))
      .returning();
    return user || undefined;
  }

  async setGhostMode(userId: string, enabled: boolean): Promise<User | undefined> {
    const [user] = await db.update(users)
      .set({ ghostMode: enabled })
      .where(eq(users.id, userId))
      .returning();
    return user || undefined;
  }
```

- [ ] **Step 4: Implement admin routes**

In `server/adminRoutes.ts`, after the unban route (line 612), add:

```ts
  // Grant Pro (Phase-1 billing stand-in; replaced by the Beans economy later)
  app.post('/api/admin/users/:id/pro', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const { days } = req.body;
      const admin = (req as any).admin;
      if (typeof days !== 'number' || days <= 0 || days > 3650) {
        return res.status(400).json({ message: 'days must be a number between 1 and 3650' });
      }
      const user = await storage.grantPro(id, days);
      if (!user) return res.status(404).json({ message: 'User not found' });
      await storage.logAdminAction({
        adminId: admin.userId, action: 'grant_pro', targetType: 'user', targetId: id,
        details: { days, proExpiresAt: user.proExpiresAt }, ipAddress: (req as any).hashedIp,
      });
      res.json({ success: true, proExpiresAt: user.proExpiresAt });
    } catch (error) {
      console.error('Grant Pro error:', error);
      res.status(500).json({ message: 'Failed to grant Pro' });
    }
  });

  // Revoke Pro
  app.delete('/api/admin/users/:id/pro', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const { id } = req.params;
      const admin = (req as any).admin;
      const user = await storage.revokePro(id);
      if (!user) return res.status(404).json({ message: 'User not found' });
      await storage.logAdminAction({
        adminId: admin.userId, action: 'revoke_pro', targetType: 'user', targetId: id,
        details: {}, ipAddress: (req as any).hashedIp,
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Revoke Pro error:', error);
      res.status(500).json({ message: 'Failed to revoke Pro' });
    }
  });
```

- [ ] **Step 5: Run to verify they pass**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/storage.ts server/adminRoutes.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): admin grant/revoke Pro endpoints + storage (audit-logged)"
```

---

## Task 5: Ghost Mode toggle endpoint

**Files:**
- Modify: `shared/schema.ts` (add a Zod body schema near the other request schemas)
- Modify: `server/routes.ts` (add the route near the other `/api/users/me` routes, ~line 2260)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/pro-tier.test.ts`:

```ts
async function csrf(token: string) {
  const res = await request(app).get("/api/csrf-token").set("Cookie", `sessionToken=${token}`);
  return res.body.csrfToken as string;
}

describe("ghost mode toggle", () => {
  it("free user cannot enable ghost mode (403)", async () => {
    const { body } = await createAnonUser("ghost_free");
    const res = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .set("x-csrf-token", await csrf(body.sessionToken))
      .send({ enabled: true });
    expect(res.status).toBe(403);
  });

  it("pro user can enable and disable ghost mode", async () => {
    const { body } = await createAnonUser("ghost_pro");
    await storage.grantPro(body.user.id, 30);
    const on = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .set("x-csrf-token", await csrf(body.sessionToken))
      .send({ enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.ghostMode).toBe(true);

    const off = await request(app).post("/api/users/me/ghost-mode")
      .set("Cookie", `sessionToken=${body.sessionToken}`)
      .set("x-csrf-token", await csrf(body.sessionToken))
      .send({ enabled: false });
    expect(off.body.ghostMode).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: FAIL — route returns 404 (not defined).

- [ ] **Step 3: Add the Zod body schema**

In `shared/schema.ts`, near the other request validation schemas, add:

```ts
export const ghostModeSchema = z.object({ enabled: z.boolean() });
```

- [ ] **Step 4: Implement the route**

In `server/routes.ts`, near the other `/api/users/me` routes (around line 2260), add. Match the existing middleware order used by state-changing user routes (`authenticateSession`, `csrfProtection`, `apiLimiter`); confirm the exact CSRF middleware name from a nearby `PATCH /api/users/me`:

```ts
  app.post('/api/users/me/ghost-mode', authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const parsed = ghostModeSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: 'enabled (boolean) required' });
      const { enabled } = parsed.data;
      // Enabling requires Pro; disabling is always allowed.
      if (enabled && !isPro(user)) {
        return res.status(403).json({ message: 'Pro required' });
      }
      const updated = await storage.setGhostMode(user.id, enabled);
      res.json({ ghostMode: updated?.ghostMode ?? enabled });
    } catch (error) {
      console.error('Ghost mode toggle error:', error);
      res.status(500).json({ message: 'Failed to update ghost mode' });
    }
  });
```

Add the import if not already present from Task 3: `import { ghostModeSchema } from "@shared/schema";` (extend the existing `@shared/schema` import).

- [ ] **Step 5: Run to verify they pass**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add shared/schema.ts server/routes.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): ghost-mode toggle endpoint gated on isPro()"
```

---

## Task 6: Ghost Mode discovery exclusion

**Files:**
- Modify: `server/storage.ts` — `getUsersWithinRadius` (367-381), `getMatchCandidates` (430-441), `getUsersByDistrict` (497-502), `getUsersByCity` (540-546)
- Test: `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/integration/pro-tier.test.ts`:

```ts
describe("ghost mode discovery exclusion", () => {
  async function seedCity(username: string) {
    const { body } = await createAnonUser(username);
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, body.user.id));
    return body;
  }

  it("a ghost Pro user is absent from another user's active list", async () => {
    const viewer = await seedCity("ghost_viewer");
    const ghost = await seedCity("ghost_hidden");
    await storage.grantPro(ghost.user.id, 30);
    await storage.setGhostMode(ghost.user.id, true);

    const res = await request(app).get("/api/users/active")
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const ids = res.body.users.map((u: any) => u.id);
    expect(ids).not.toContain(ghost.user.id);
  });

  it("but the ghost user still appears in a conversation they started", async () => {
    const viewer = await seedCity("ghost_viewer2");
    const ghost = await seedCity("ghost_hidden2");
    await storage.grantPro(ghost.user.id, 30);
    await storage.setGhostMode(ghost.user.id, true);
    // ghost messages the viewer → conversation exists
    await request(app).post("/api/messages")
      .set("Cookie", `sessionToken=${ghost.sessionToken}`)
      .set("x-csrf-token", await csrf(ghost.sessionToken))
      .send({ receiverId: viewer.user.id, content: "hello" });

    const convo = await request(app).get(`/api/messages/${ghost.user.id}`)
      .set("Cookie", `sessionToken=${viewer.sessionToken}`);
    expect(convo.status).toBe(200); // viewer can load the conversation with the ghost
  });
});
```

- [ ] **Step 2: Run to verify the first test fails**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: FAIL — the ghost user is still present in the active list.

- [ ] **Step 3: Add `ghost_mode = false` to the four discovery queries**

In `server/storage.ts`:

`getUsersWithinRadius` — inside the `.where(and(...))` (lines 367-381), add `eq(users.ghostMode, false),` as the first condition:

```ts
      .where(
        and(
          eq(users.ghostMode, false),
          gt(users.lastActive, oneHourAgo),
          isGlobalRequest
            ? and(isNull(users.latitude), isNull(users.longitude), isNull(users.city), isNull(users.country))
            : and(sql`${users.latitude} IS NOT NULL`, sql`${users.longitude} IS NOT NULL`)
        )
      );
```

`getMatchCandidates` — add to the `conditions` array (after line 432 `ne(users.id, userId),`):

```ts
      eq(users.ghostMode, false),
```

`getUsersByDistrict` — `.where(and(...))` (497-502):

```ts
      .where(and(eq(users.ghostMode, false), eq(users.district, district), gt(users.lastActive, oneHourAgo)));
```

`getUsersByCity` — `.where(and(...))` (540-546):

```ts
      .where(and(eq(users.ghostMode, false), eq(users.country, country), eq(users.city, city), gt(users.lastActive, oneHourAgo)));
```

(`eq` is already imported in storage.ts.) **Do NOT** add any ghost filter to `getConversations` or the message/conversation lookups — the conversation carve-out is intentional.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: PASS (ghost absent from discovery; still reachable in conversation).

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): exclude ghost users from the four discovery queries"
```

---

## Task 7: Anti-stalking invariants (tests)

**Files:**
- Test: `tests/integration/pro-tier.test.ts`

These assert the spec's hard guarantees hold against the implementation built in Tasks 5-6 (consent model + sanitize). No new production code is expected; if an assertion fails, fix the relevant path.

- [ ] **Step 1: Write the invariant tests**

Append to `tests/integration/pro-tier.test.ts`:

```ts
describe("ghost mode — anti-stalking invariants", () => {
  async function seedCity(username: string) {
    const { body } = await createAnonUser(username);
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, body.user.id));
    return body;
  }

  it("invariant 1 — ghost never bypasses block: an ignored ghost cannot message the blocker", async () => {
    const blocker = await seedCity("inv_blocker");
    const ghost = await seedCity("inv_ghost");
    await storage.grantPro(ghost.user.id, 30);
    await storage.setGhostMode(ghost.user.id, true);
    // blocker ignores ghost
    await request(app).post("/api/users/ignore")
      .set("Cookie", `sessionToken=${blocker.sessionToken}`)
      .set("x-csrf-token", await csrf(blocker.sessionToken))
      .send({ userId: ghost.user.id });
    const res = await request(app).post("/api/messages")
      .set("Cookie", `sessionToken=${ghost.sessionToken}`)
      .set("x-csrf-token", await csrf(ghost.sessionToken))
      .send({ receiverId: blocker.user.id, content: "let me in" });
    expect(res.status).toBe(403); // ignored sender is blocked regardless of ghost
  });

  it("invariant 2 — no asymmetric surveillance: a ghost user's active-list payload has no extra fields", async () => {
    const viewer = await seedCity("inv_viewer");
    const free = await seedCity("inv_free");
    const ghostViewer = await seedCity("inv_ghostviewer");
    await storage.grantPro(ghostViewer.user.id, 30);
    await storage.setGhostMode(ghostViewer.user.id, true);

    const asFree = await request(app).get("/api/users/active").set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const asGhost = await request(app).get("/api/users/active").set("Cookie", `sessionToken=${ghostViewer.sessionToken}`);
    const keysFree = Object.keys(asFree.body.users.find((u: any) => u.id === free.user.id) ?? {}).sort();
    const keysGhost = Object.keys(asGhost.body.users.find((u: any) => u.id === free.user.id) ?? {}).sort();
    expect(keysGhost).toEqual(keysFree); // ghost sees exactly the same shape — no extra precision/fields
  });
});
```

- [ ] **Step 2: Run the tests**

Run: `npm test -- tests/integration/pro-tier.test.ts`
Expected: PASS. If invariant 1 fails, verify the message-send path checks `isUserIgnored` for the sender (it does at `server/routes.ts:~3069`); if invariant 2 fails, the active-list payload differs by viewer — remove the discrepancy so Pro/ghost viewers get the identical shape.

- [ ] **Step 3: Commit**

```bash
git add tests/integration/pro-tier.test.ts
git commit -m "test(pro): anti-stalking invariants (no block bypass, no asymmetric surveillance)"
```

---

## Task 8: Location grid-snapping (Unit 4)

**Files:**
- Create: `server/locationPrivacy.ts`
- Modify: `server/storage.ts` — `getUsersWithinRadius` distance calc (398-400), `getMatchCandidates` distance calc (467)
- Test: `tests/unit/locationPrivacy.test.ts`, `tests/integration/pro-tier.test.ts`

- [ ] **Step 1: Write the failing unit test**

Create `tests/unit/locationPrivacy.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { snapCoord, GRID_CELL_DEG } from "../../server/locationPrivacy";

describe("snapCoord", () => {
  it("snaps two coordinates in the same ~1km cell to the identical center", () => {
    // 0.001° apart (~111m) → same cell at 0.01° granularity
    expect(snapCoord(23.8103)).toBe(snapCoord(23.8112));
  });
  it("coordinates in adjacent cells differ", () => {
    expect(snapCoord(23.805)).not.toBe(snapCoord(23.815));
  });
  it("snaps to a multiple of the cell size", () => {
    const s = snapCoord(90.4125);
    expect(Math.round((s / GRID_CELL_DEG)) * GRID_CELL_DEG).toBeCloseTo(s, 9);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/unit/locationPrivacy.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `server/locationPrivacy.ts`**

```ts
// Server-side location grid-snapping. Quantizes coordinates to the center of a
// fixed grid cell BEFORE any distance is computed or returned, so all users in a
// cell are indistinguishable by distance — defeating the distance-sorted
// trilateration documented in USENIX Security 2024 (KU Leuven). ~1.1 km cells.
export const GRID_CELL_DEG = 0.01; // ~1.11 km of latitude

export function snapCoord(coord: number, cell: number = GRID_CELL_DEG): number {
  return Math.round(coord / cell) * cell;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/unit/locationPrivacy.test.ts`
Expected: PASS.

- [ ] **Step 5: Apply snapping in the distance calculations**

In `server/storage.ts`, add the import:

```ts
import { snapCoord } from "./locationPrivacy";
```

In `getUsersWithinRadius`, replace the distance calc (lines 398-400):

```ts
        const distance = (!isGlobalRequest && userHasCoords && requestHasCoords)
          ? this.calculateDistance(snapCoord(lat!), snapCoord(lng!), snapCoord(user.latitude!), snapCoord(user.longitude!))
          : 0;
```

In `getMatchCandidates`, replace the distance calc (line 467):

```ts
        const distance = this.calculateDistance(snapCoord(lat), snapCoord(lng), snapCoord(user.latitude!), snapCoord(user.longitude!));
```

(The `ST_DWithin` radius pre-filter keeps precise coords server-side — never exposed; only the **returned** distance is snapped, which is the trilateration surface.)

- [ ] **Step 6: Write the failing integration test (snapped distance)**

Append to `tests/integration/pro-tier.test.ts`:

```ts
describe("location grid-snapping", () => {
  it("two targets within the same cell report an identical snapped distance", async () => {
    const viewer = (await createAnonUser("snap_viewer")).body;
    await db.update(users).set({ latitude: 23.8103, longitude: 90.4125 }).where(eq(users.id, viewer.user.id));
    const a = (await createAnonUser("snap_a")).body;
    const b = (await createAnonUser("snap_b")).body;
    // a and b are ~100m apart (same 0.01° cell), both near the viewer
    await db.update(users).set({ latitude: 23.8203, longitude: 90.4125 }).where(eq(users.id, a.user.id));
    await db.update(users).set({ latitude: 23.8212, longitude: 90.4125 }).where(eq(users.id, b.user.id));

    const res = await request(app).get("/api/users/active").set("Cookie", `sessionToken=${viewer.sessionToken}`);
    const da = res.body.users.find((u: any) => u.id === a.user.id)?.distance;
    const dbv = res.body.users.find((u: any) => u.id === b.user.id)?.distance;
    expect(da).toBeDefined();
    expect(da).toBe(dbv); // quantized to the same cell → identical distance, no sub-cell precision
  });
});
```

Note: coordinates are rounded to 0.001° on write (`createUser`/`updateUser`), but the test sets them directly via `db.update` and asserts the *snapped* (0.01°) distances match.

- [ ] **Step 7: Run to verify all pass**

Run: `npm test -- tests/integration/pro-tier.test.ts && npx vitest run tests/unit/locationPrivacy.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add server/locationPrivacy.ts server/storage.ts tests/unit/locationPrivacy.test.ts tests/integration/pro-tier.test.ts
git commit -m "feat(pro): server-side location grid-snapping for discovery distances"
```

---

## Task 9: Full suite + documentation

**Files:**
- Modify: `docs/01_development/06_api_and_websocket.md`, `docs/08_security/` (relevant section), `docs/00_overview/03_feature_overview.md`, `docs/00_overview/04_roadmap.md`, `CLAUDE.md`

- [ ] **Step 1: Run the full suite + typecheck + lint**

Run: `npm run check && npm run lint && npm test`
Expected: tsc clean, lint 0 errors, all tests pass (existing + the new Pro tests).

- [ ] **Step 2: Update API docs**

In `docs/01_development/06_api_and_websocket.md`, document:
- `POST /api/users/me/ghost-mode` — body `{ enabled: boolean }`; 403 unless Pro to enable; returns `{ ghostMode }`.
- `POST /api/admin/users/:id/pro` (body `{ days }`) and `DELETE /api/admin/users/:id/pro` — admin-only, audit-logged.
- User payloads now include a computed `isPro` boolean (other users); the own-user payload (`/api/users/me`) also includes `tier`, `proExpiresAt`, `ghostMode`.

- [ ] **Step 3: Update security docs**

In the relevant `docs/08_security/` section, document the Ghost Mode consent model and the five anti-stalking invariants, and the new server-side location grid-snapping (~1 km cell) for discovery distances (with the USENIX 2024 rationale).

- [ ] **Step 4: Update overview/roadmap + CLAUDE.md**

- `docs/00_overview/03_feature_overview.md` + `04_roadmap.md`: Pro tier introduced (Phase 1 — entitlement + Ghost Mode + grid-snapping; Beans economy/billing later).
- `CLAUDE.md`: note the new `users.tier`/`proExpiresAt`/`ghostMode` fields, the `isPro()` gate (`server/entitlements.ts`), grid-snapping (`server/locationPrivacy.ts`), and the admin Pro endpoints.

- [ ] **Step 5: Commit**

```bash
git add docs CLAUDE.md
git commit -m "docs(pro): Phase 1 API, security, overview/roadmap + CLAUDE.md"
```

---

## Self-Review (completed)

- **Spec coverage:** Unit 1 (entitlement) → Tasks 1-3; admin grant → Task 4; Ghost Mode toggle → Task 5; discovery exclusion + conversation carve-out → Task 6; anti-stalking invariants → Task 7; Unit 4 grid-snapping → Task 8; docs impact → Task 9. ✓
- **Type consistency:** `isPro(user)`, `grantPro(userId, days)`, `revokePro(userId)`, `setGhostMode(userId, enabled)`, `snapCoord(coord, cell?)`, `GRID_CELL_DEG`, `ghostModeSchema`, `TIERS` used identically across tasks. ✓
- **Out of scope respected:** no Beans, billing, or other Pro features. ✓
- **One known assumption to verify during Task 5:** the exact CSRF middleware identifier (`csrfProtection`) and the auth middleware (`authenticateSession`) — confirm against a neighboring `PATCH /api/users/me` and match it; the integration tests fetch a CSRF token via `/api/csrf-token` exactly as the existing suite does.
