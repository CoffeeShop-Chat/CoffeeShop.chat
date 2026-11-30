# Post Location Snapshot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every post permanently anchored to the locale it was created in (snapshot model), and make account location honestly switchable (GPS / City / Anywhere) from both clients — fixing five client bugs including web's Null Island writer.

**Architecture:** `posts` gains nullable `city`/`country` snapshot columns set once at creation; the two feed queries reroute onto the post's snapshot instead of the author's live account row; a one-shot startup migration (gated by a new `app_migrations` marker table) cleans `(0,0)` sentinels and backfills existing posts. Mobile loses the decorative CreatePost toggle and gains a working three-state Edit Profile save via `PATCH /api/users/me`; web's profile toggle is replaced by the same three-state control.

**Tech Stack:** Drizzle ORM + PostgreSQL (PostGIS for radius), Express, Vitest + supertest, React Native + react-native-paper, React + wouter + shadcn/ui.

**Spec (read first):** `docs/superpowers/specs/2026-07-15-post-location-snapshot-design.md`

## Global Constraints

- **Branch:** all tasks commit to `feat/post-location-snapshot` (exists, contains the spec). Run `git branch --show-current` before starting AND before every commit — a concurrent Claude session shares this checkout and has switched branches mid-run before. If it prints anything else, STOP and report.
- **NEVER `git add <directory>`, `git add -A`, or `git add .`** — stage explicit file paths only. `docs/10_governance/legal-review-package_2026-07-07.md` is the founder's untracked file and must never be staged.
- **Snapshot semantics are binding:** a post's locale is set once at creation and never updated; switching account location never moves existing posts. Going Anywhere no longer retro-hides located posts from local feeds (deliberate, recorded in the spec).
- **PATCH payload table (verbatim, both clients):** `gps` → `{ latitude, longitude, city: null, country: null }`; `city` → `{ city, country }` with latitude/longitude keys **omitted** (absent, not null — the handler's coord branches run after its city branch and explicit nulls would clobber the server-filled spoofed city coords); `none` → `{ latitude: null, longitude: null, city: null, country: null }`.
- **Privacy:** no post payload may carry `latitude`, `longitude`, `city`, or `country` at the post level; `sanitizePostData` is the gate. Author-level city/country (already public via `sanitizeUserData`) still flow on the author object.
- **API shape:** success `res.json({ data })`, error `res.status(4xx).json({ message })`.
- **Anonymous-first:** `PATCH /api/users/me` uses `authenticateUser` (any session, anonymous included) — do NOT add a registration gate anywhere.
- **Startup-migration rules:** any new CLI-run guard must be `if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === ...)` (esbuild self-exec trap, see CLAUDE.md); advisory-lock keys `8472013001`–`8472013004` are taken — this migration uses **`8472013005`**; migrations are fail-soft at startup (try/catch, log, continue boot).
- **Mobile theme:** all color via `useAppTheme()`; `grep -nE '#[0-9A-Fa-f]{3,8}'` on any touched mobile file must return nothing NEW (CreatePostScreen has pre-existing hex outside the removed region — do not add more; the removal deletes `#4CAF50`).
- **Web:** no component-test infra — verification is `npm run check` + `npm run lint` + the browser walkthrough. Reuse existing designed components (`LocationSelectionModal`, shadcn `Button`/`Card`); no new visual invention.
- **Test commands:** root `npm test` (needs `geowhisper_test` DB; `bash scripts/setup-test-db.sh` after schema changes); `cd mobile && npm test` (the single `__tests__/App.test.tsx` AsyncStorage suite failure is pre-existing and the ONLY acceptable one); `npm run check`; `npm run lint`; `cd mobile && npx tsc --noEmit` (3 pre-existing errors: 2× react-native-vector-icons d.ts, MessageBubble.tsx:99 — none may be added).
- **Baseline at branch start:** root suite 96 files / 595 tests, all green.

---

### Task 1: Snapshot columns + feed rerouting (server core)

**Files:**
- Modify: `shared/schema.ts` (posts columns ~line 78-89; new `appMigrations` table)
- Modify: `server/storage.ts` (IStorage line ~171; `getLocalPosts` ~874-1157; `getGlobalPosts` ~1159-1214; four post select-lists)
- Modify: `server/routes.ts` (`POST /api/posts` call site ~2885; `sanitizePostData` ~193; `/api/posts/local` call site ~2920)
- Test: `tests/integration/postLocationSnapshot.test.ts` (create)

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces (later tasks rely on): `posts.city`/`posts.country` columns; `appMigrations` table in `shared/schema.ts` exported as `appMigrations`; `storage.getLocalPosts(lat?: number, lng?: number, radiusKm?: number, limit?: number, country?: string, city?: string)` (the old 5th param `onlyUsersWithLocation` is GONE); `storage.getGlobalPosts(limit?: number, onlyPostsWithoutLocation?: boolean)`; `sanitizePostData` strips `city`/`country`.

- [ ] **Step 1: Schema.** In `shared/schema.ts`, add to the `posts` table after `longitude`:

```typescript
  // Locale snapshot, set once at creation from the author's account location and
  // never updated — a post belongs to the locale it was created in (snapshot model).
  city: varchar("city"),
  country: varchar("country"),
```

And add near the other table definitions (e.g. after `posts`):

```typescript
// One-shot data-migration markers. A row means the named migration has fully
// applied; startup migrations that must never re-run (e.g. backfills that would
// mis-stamp later data) check this before doing anything.
export const appMigrations = pgTable("app_migrations", {
  name: varchar("name").primaryKey(),
  appliedAt: timestamp("applied_at").defaultNow().notNull(),
});
```

- [ ] **Step 2: Push schema to the test DB.** Run: `bash scripts/setup-test-db.sh` — both columns and the marker table are new/nullable, so no interactive truncate prompt. Expected: completes cleanly.

- [ ] **Step 3: Fix the type fallout FIRST.** Adding columns to `posts` extends the `Post` type, and the four feed queries build post rows from explicit select lists — `npm run check` will fail until each list carries the new fields (this exact fallout happened when `likeCount` was added). In `server/storage.ts`, add to ALL FOUR post select lists (city branch ~line 887, GPS-with-city branch ~line 944, GPS-only branch ~line 1071, global ~line 1165), right after `longitude: posts.longitude,`:

```typescript
            city: posts.city,
            country: posts.country,
```

Run `npm run check` → clean before proceeding.

- [ ] **Step 4: Write the failing tests** — `tests/integration/postLocationSnapshot.test.ts`. Follow the setup pattern of `tests/integration/postDetails.test.ts` (same imports: `createApp`, `resetDb`/`db`, `users`/`posts` from `@shared/schema`, `storage`, `createAuthedUser`/`cookie`). Copy the local `csrf(u)` helper from `tests/integration/postLikes.test.ts:248-250` for state-changing requests.

```typescript
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../server/app";
import { resetDb, db } from "../helpers/testDb";
import { users, posts } from "@shared/schema";
import { createAuthedUser, cookie, type TestUser } from "../helpers/auth";
import { eq } from "drizzle-orm";

let app: Express;
beforeAll(async () => { ({ app } = await createApp()); });
beforeEach(async () => { await resetDb(); });

async function csrf(u: TestUser): Promise<string> {
  const res = await request(app).get("/api/csrf-token").set("Cookie", cookie(u));
  return res.body.csrfToken as string;
}

// Dhaka and a point ~5km away; California GPS far outside Dhaka's 50km radius.
const DHAKA = { latitude: 23.8103, longitude: 90.4125 };
const NEAR_DHAKA = { latitude: 23.85, longitude: 90.45 };
const CALIFORNIA = { latitude: 36.7783, longitude: -119.4179 };

describe("post creation snapshots the author's locale", () => {
  it("a city user's post carries their city/country", async () => {
    const me = await createAuthedUser({ username: "snap_city" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, me.id));
    const res = await request(app).post("/api/posts")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ content: "hello dhaka" });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(posts).where(eq(posts.userId, me.id));
    expect(row.city).toBe("Dhaka");
    expect(row.country).toBe("Bangladesh");
    expect(row.latitude).toBeCloseTo(DHAKA.latitude, 3);
  });

  it("an Anywhere user's post carries no location at all", async () => {
    const me = await createAuthedUser({ username: "snap_none" });
    await db.update(users).set({ city: null, country: null, latitude: null, longitude: null }).where(eq(users.id, me.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ content: "hello world" }).expect(200);
    const [row] = await db.select().from(posts).where(eq(posts.userId, me.id));
    expect(row.city).toBeNull(); expect(row.country).toBeNull();
    expect(row.latitude).toBeNull(); expect(row.longitude).toBeNull();
  });
});

describe("feeds route on the post's snapshot, not the author's live account", () => {
  it("a city post stays in that city's feed after the author moves away", async () => {
    const author = await createAuthedUser({ username: "snap_mover" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, author.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "made in dhaka" }).expect(200);

    // Author relocates: different city, then Anywhere — the post must not move.
    for (const move of [
      { city: "Chittagong", country: "Bangladesh" },
      { city: null, country: null, latitude: null, longitude: null },
    ]) {
      await db.update(users).set(move as any).where(eq(users.id, author.id));
      const viewer = await createAuthedUser({ username: `snap_dhk_${move.city ?? "none"}` });
      await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, viewer.id));
      const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(viewer)).expect(200);
      expect(feed.body.map((p: any) => p.content)).toContain("made in dhaka");
    }
  });

  it("a located (GPS) post stays in local feeds after the author goes Anywhere", async () => {
    const author = await createAuthedUser({ username: "snap_gps" });
    await db.update(users).set({ ...DHAKA, city: null, country: null }).where(eq(users.id, author.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "gps anchored" }).expect(200);
    await db.update(users).set({ latitude: null, longitude: null }).where(eq(users.id, author.id));

    const viewer = await createAuthedUser({ username: "snap_gps_viewer" });
    await db.update(users).set({ ...NEAR_DHAKA }).where(eq(users.id, viewer.id));
    const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(viewer)).expect(200);
    expect(feed.body.map((p: any) => p.content)).toContain("gps anchored");
    // And it must NOT drift into global.
    const global = await request(app).get("/api/posts/global").set("Cookie", cookie(viewer)).expect(200);
    expect(global.body.map((p: any) => p.content)).not.toContain("gps anchored");
  });

  it("an Anywhere post stays global after the author later picks a city; global contains exactly the no-location posts", async () => {
    const author = await createAuthedUser({ username: "snap_glb" });
    await db.update(users).set({ city: null, country: null, latitude: null, longitude: null }).where(eq(users.id, author.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(author)).set("x-csrf-token", await csrf(author))
      .send({ content: "global forever" }).expect(200);
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, author.id));
    // A located post that must NOT appear in global:
    const located = await createAuthedUser({ username: "snap_glb2" });
    await db.update(users).set({ ...CALIFORNIA }).where(eq(users.id, located.id));
    await request(app).post("/api/posts")
      .set("Cookie", cookie(located)).set("x-csrf-token", await csrf(located))
      .send({ content: "california local" }).expect(200);

    const viewer = await createAuthedUser({ username: "snap_glb_v" });
    const global = await request(app).get("/api/posts/global").set("Cookie", cookie(viewer)).expect(200);
    const contents = global.body.map((p: any) => p.content);
    expect(contents).toContain("global forever");
    expect(contents).not.toContain("california local");
  });

  it("the diaspora scenario: Dhaka post, California post, and a global post coexist", async () => {
    const x = await createAuthedUser({ username: "snap_diaspora" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, x.id));
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for dhaka" }).expect(200);
    await db.update(users).set({ city: null, country: null, ...CALIFORNIA }).where(eq(users.id, x.id));
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for california" }).expect(200);
    await db.update(users).set({ latitude: null, longitude: null }).where(eq(users.id, x.id));
    await request(app).post("/api/posts").set("Cookie", cookie(x)).set("x-csrf-token", await csrf(x)).send({ content: "for the world" }).expect(200);

    const dhakaViewer = await createAuthedUser({ username: "snap_dv" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, dhakaViewer.id));
    const caliViewer = await createAuthedUser({ username: "snap_cv" });
    await db.update(users).set({ ...CALIFORNIA }).where(eq(users.id, caliViewer.id));

    const dhakaFeed = (await request(app).get("/api/posts/local").set("Cookie", cookie(dhakaViewer)).expect(200)).body.map((p: any) => p.content);
    expect(dhakaFeed).toContain("for dhaka");
    expect(dhakaFeed).not.toContain("for california");
    const caliFeed = (await request(app).get("/api/posts/local").set("Cookie", cookie(caliViewer)).expect(200)).body.map((p: any) => p.content);
    expect(caliFeed).toContain("for california");
    expect(caliFeed).not.toContain("for dhaka");
    const globalFeed = (await request(app).get("/api/posts/global").set("Cookie", cookie(dhakaViewer)).expect(200)).body.map((p: any) => p.content);
    expect(globalFeed).toContain("for the world");
  });
});

describe("no post payload carries post-level location fields", () => {
  it("strips latitude/longitude/city/country on create, /local, /global, and /:id", async () => {
    const me = await createAuthedUser({ username: "snap_priv" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, me.id));
    const created = await request(app).post("/api/posts")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ content: "private locale" }).expect(200);
    for (const k of ["latitude", "longitude", "city", "country"]) expect(created.body[k]).toBeUndefined();
    // Author city (public, city-level) still flows on the author object:
    expect(created.body.author.city).toBe("Dhaka");

    const feed = await request(app).get("/api/posts/local").set("Cookie", cookie(me)).expect(200);
    const mine = feed.body.find((p: any) => p.content === "private locale");
    for (const k of ["latitude", "longitude", "city", "country"]) expect(mine[k]).toBeUndefined();

    const details = await request(app).get(`/api/posts/${created.body.id}`).set("Cookie", cookie(me)).expect(200);
    for (const k of ["latitude", "longitude", "city", "country"]) expect(details.body.post[k]).toBeUndefined();
  });
});

describe("PATCH /api/users/me — the three location payloads both clients send", () => {
  it("gps payload sets coords and clears city", async () => {
    const me = await createAuthedUser({ username: "patch_gps" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, me.id));
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ ...CALIFORNIA, city: null, country: null }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    // Precision 1 (±0.05°), not 3: storage.updateUser re-rounds coords to 0.01°
    // (pre-existing double-rounding — routes.ts rounds to 3 decimals, storage.ts
    // to 2). The assertion pins "California landed", not the rounding policy.
    expect(row.city).toBeNull(); expect(row.latitude).toBeCloseTo(CALIFORNIA.latitude, 1);
  });

  it("city payload (coords omitted) sets city and the server's spoofed coords", async () => {
    const me = await createAuthedUser({ username: "patch_city" });
    await db.update(users).set({ ...CALIFORNIA }).where(eq(users.id, me.id));
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ city: "Dhaka", country: "Bangladesh" }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBe("Dhaka");
    expect(row.latitude).not.toBeCloseTo(CALIFORNIA.latitude, 1); // spoofed to Dhaka, not stale California
  });

  it("none payload clears all four fields (a true global user)", async () => {
    const me = await createAuthedUser({ username: "patch_none" });
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh", ...DHAKA }).where(eq(users.id, me.id));
    await request(app).patch("/api/users/me")
      .set("Cookie", cookie(me)).set("x-csrf-token", await csrf(me))
      .send({ latitude: null, longitude: null, city: null, country: null }).expect(200);
    const [row] = await db.select().from(users).where(eq(users.id, me.id));
    expect(row.city).toBeNull(); expect(row.country).toBeNull();
    expect(row.latitude).toBeNull(); expect(row.longitude).toBeNull();
  });
});
```

- [ ] **Step 5: Run and watch them fail for the right reason.** `npx vitest run tests/integration/postLocationSnapshot.test.ts` — the snapshot-creation tests fail (`row.city` is null: the create route doesn't snapshot yet); the routing tests fail (city feed still keyed on the author's live city). The three PATCH tests should already PASS (no server change needed) — if one fails, the payload table is wrong: stop and report.

- [ ] **Step 6: Implement.** Four changes:

(a) `server/routes.ts` `POST /api/posts` (~line 2885) — snapshot the full locale:

```typescript
      const post = await storage.createPost({
        userId: user.id,
        content: sanitizedContent,
        latitude: user.latitude,
        longitude: user.longitude,
        city: user.city,
        country: user.country
      });
```

(b) `server/routes.ts` `sanitizePostData` (~line 193) — strip the snapshot too; replace the function body's delete lines and update its comment:

```typescript
// Sanitize a post before sending it to a client. The `posts` table carries its
// own location snapshot (latitude/longitude/city/country, copied from the author
// at creation for feed routing) — a second location channel next to the author
// object. Strip all of it: clients render only the server-computed `distance`
// and the author's public city-level fields.
function sanitizePostData(post: any): any {
  const sanitized = { ...post };
  delete sanitized.latitude;
  delete sanitized.longitude;
  delete sanitized.city;
  delete sanitized.country;
  if (sanitized.author) {
    sanitized.author = sanitizeUserData(sanitized.author);
  }
  return sanitized;
}
```

(Read the current function first — keep whatever else it already does, e.g. the author handling, changing only the deletes and comment.)

(c) `server/storage.ts` `getLocalPosts`: change the signature (and `IStorage` at ~line 171) to drop the 5th parameter:

```typescript
  async getLocalPosts(lat?: number, lng?: number, radiusKm: number = 50, limit = 100, country?: string, city?: string): Promise<PostWithAuthor[]> {
```

City branch WHERE (~line 921): match the post's snapshot:

```typescript
          .where(
            and(
              eq(posts.country, country),
              eq(posts.city, city)
            )
          )
```

Both GPS branches (~line 978 and the GPS-only branch ~line 1105): delete the entire `onlyUsersWithLocation ? sql\`...\` : sql\`1=1\`` condition from the `and(...)` — the remaining criteria (`posts.latitude/longitude IS NOT NULL` + `ST_DWithin`) are the whole rule. Both tail fallbacks (~lines 1148, 1156) become `return this.getGlobalPosts(limit, false);` — this preserves today's behavior exactly (the route always passed `true`, so `!onlyUsersWithLocation` was always `false`).

(d) `server/storage.ts` `getGlobalPosts` (~line 1159) — route on the post:

```typescript
  async getGlobalPosts(limit = 100, onlyPostsWithoutLocation = false): Promise<PostWithAuthor[]> {
```

and the WHERE:

```typescript
      .where(
        // Only posts created while the author had no location at all (the
        // snapshot, not the author's live account — snapshot model).
        onlyPostsWithoutLocation
          ? and(
              isNull(posts.latitude),
              isNull(posts.longitude),
              isNull(posts.city),
              isNull(posts.country)
            )
          : sql`1=1`
      )
```

Update `IStorage` (~line 172) to match, and the `/api/posts/local` call site (`server/routes.ts` ~2920) to drop the removed `true,` argument:

```typescript
      const allPosts = await storage.getLocalPosts(
        user.latitude !== null && user.latitude !== undefined ? user.latitude : undefined,
        user.longitude !== null && user.longitude !== undefined ? user.longitude : undefined,
        50, // Fixed 50km radius
        Number(limit),
        user.country !== null && user.country !== undefined ? user.country : undefined,
        user.city !== null && user.city !== undefined ? user.city : undefined
      );
```

Then `grep -n "getLocalPosts\|getGlobalPosts" server/ tests/ -r` and update any other caller to the new signatures (the `/api/posts/global` call `getGlobalPosts(Number(limit), true)` keeps its shape — only the parameter's *meaning* changed).

- [ ] **Step 7: Green.** `npx vitest run tests/integration/postLocationSnapshot.test.ts` → all pass. Then `npm run check` → clean.

- [ ] **Step 8: Full suite.** `npm test` → all green (baseline 96 files / 595 tests + this file). The existing `postDetails`/`postLikes`/`commentsIgnoreFilter` suites pin that visibility/ignore semantics didn't change. `npm run lint` → 0 errors.

- [ ] **Step 9: Commit** (explicit paths):

```bash
git add shared/schema.ts server/storage.ts server/routes.ts tests/integration/postLocationSnapshot.test.ts
git commit -m "feat(posts): snapshot the author's locale onto each post and route feeds on it"
```

---

### Task 2: One-shot migration — Null Island cleanup + snapshot backfill

**Files:**
- Create: `server/migrations/backfillPostLocationSnapshot.ts`
- Modify: `server/index.ts` (~line 60, after the `addBeanBalanceCheck` block)
- Test: `tests/integration/postLocationSnapshotMigration.test.ts` (create)

**Interfaces:**
- Consumes: `posts.city`/`posts.country` and the `app_migrations` table from Task 1 (in the test DB via `setup-test-db.sh`; on deployed DBs the migration self-heals them).
- Produces: `backfillPostLocationSnapshot(): Promise<void>` — exported, idempotent-via-marker, advisory lock `8472013005`, marker name `'post_location_snapshot_backfill'`.

- [ ] **Step 1: Write the failing tests** — `tests/integration/postLocationSnapshotMigration.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db } from "../helpers/testDb";
import { users, posts, appMigrations } from "@shared/schema";
import { eq } from "drizzle-orm";
import { backfillPostLocationSnapshot } from "../../server/migrations/backfillPostLocationSnapshot";

beforeEach(async () => { await resetDb(); });

async function seedUser(fields: Partial<typeof users.$inferInsert> = {}) {
  const [u] = await db.insert(users).values({ username: `mig_${Math.random().toString(36).slice(2, 8)}`, ...fields }).returning();
  return u;
}
async function seedBarePost(userId: string, fields: Partial<typeof posts.$inferInsert> = {}) {
  const [p] = await db.insert(posts).values({ userId, content: "pre-migration post", ...fields }).returning();
  return p;
}

describe("backfillPostLocationSnapshot", () => {
  it("cleans (0,0) Null Island sentinels on users and posts, then backfills city snapshots", async () => {
    // A web user who 'turned location off' — the old toggle wrote (0,0):
    const nullIslander = await seedUser({ latitude: 0, longitude: 0 });
    const niPost = await seedBarePost(nullIslander.id, { latitude: 0, longitude: 0 });
    // A city user whose old posts predate the snapshot columns:
    const dhakan = await seedUser({ city: "Dhaka", country: "Bangladesh", latitude: 23.8103, longitude: 90.4125 });
    const dhakaPost = await seedBarePost(dhakan.id, { latitude: 23.8103, longitude: 90.4125 });
    // A legitimate located user who must be untouched:
    const cali = await seedUser({ latitude: 36.7783, longitude: -119.4179 });
    const caliPost = await seedBarePost(cali.id, { latitude: 36.7783, longitude: -119.4179 });

    await backfillPostLocationSnapshot();

    const [ni] = await db.select().from(users).where(eq(users.id, nullIslander.id));
    expect(ni.latitude).toBeNull(); expect(ni.longitude).toBeNull();
    const [nip] = await db.select().from(posts).where(eq(posts.id, niPost.id));
    expect(nip.latitude).toBeNull(); expect(nip.longitude).toBeNull();
    expect(nip.city).toBeNull(); // cleanup ran BEFORE backfill → correctly global

    const [dp] = await db.select().from(posts).where(eq(posts.id, dhakaPost.id));
    expect(dp.city).toBe("Dhaka"); expect(dp.country).toBe("Bangladesh");

    const [cp] = await db.select().from(posts).where(eq(posts.id, caliPost.id));
    expect(cp.latitude).toBeCloseTo(36.7783, 3); expect(cp.city).toBeNull();

    const markers = await db.select().from(appMigrations);
    expect(markers.map(m => m.name)).toContain("post_location_snapshot_backfill");
  });

  it("is one-shot: a second run does not re-stamp posts made after an author changed city", async () => {
    const author = await seedUser({ city: null, country: null });
    const globalPost = await seedBarePost(author.id); // legitimately all-null → global
    await backfillPostLocationSnapshot();
    // Author later picks a city; a re-run must NOT stamp the old global post.
    await db.update(users).set({ city: "Dhaka", country: "Bangladesh" }).where(eq(users.id, author.id));
    await backfillPostLocationSnapshot();
    const [gp] = await db.select().from(posts).where(eq(posts.id, globalPost.id));
    expect(gp.city).toBeNull(); expect(gp.country).toBeNull();
  });
});
```

- [ ] **Step 2: Run and watch them fail.** `npx vitest run tests/integration/postLocationSnapshotMigration.test.ts` — module not found.

- [ ] **Step 3: Implement** `server/migrations/backfillPostLocationSnapshot.ts`, following the `renameUserRatingsConstraints.ts` pattern (header comment explaining why + when it is safe to delete; advisory xact lock; CLI runner):

```typescript
/**
 * One-shot migration for the post-location snapshot model (spec:
 * docs/superpowers/specs/2026-07-15-post-location-snapshot-design.md).
 *
 * 1. Self-heals the schema pieces on deployed DBs (ADD COLUMN IF NOT EXISTS /
 *    CREATE TABLE IF NOT EXISTS) — fresh/test DBs already have them via db:push.
 * 2. Null Island cleanup: the old web location toggle wrote (0,0) for "off";
 *    those accounts meant "no location", so exact-(0,0) coords are nulled on
 *    users and posts. Runs BEFORE the backfill so those users' posts backfill
 *    as location-less → global feed.
 * 3. Backfill: stamps each existing post with its author's CURRENT city/country
 *    (best available approximation of "where it was posted").
 *
 * UNLIKE the other startup migrations this is NOT naturally idempotent — a
 * re-run after an author changes city would wrongly re-stamp their old posts.
 * It is gated by the app_migrations marker table and runs exactly once.
 * Advisory lock key 8472013005 (0001-0004 are taken by earlier migrations).
 */

import { db } from '../db';
import { sql } from 'drizzle-orm';

export async function backfillPostLocationSnapshot(): Promise<void> {
  // Schema self-heal — safe every boot, prompt-free, no-ops when present.
  await db.execute(sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS city varchar`);
  await db.execute(sql`ALTER TABLE posts ADD COLUMN IF NOT EXISTS country varchar`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS app_migrations (
      name varchar PRIMARY KEY,
      applied_at timestamp NOT NULL DEFAULT now()
    )
  `);

  // One-shot body: marker-guarded, serialised by a transaction-scoped advisory
  // lock (single DO block = single implicit transaction on both drivers).
  await db.execute(sql`
    DO $$
    BEGIN
      PERFORM pg_advisory_xact_lock(8472013005);

      IF EXISTS (SELECT 1 FROM app_migrations WHERE name = 'post_location_snapshot_backfill') THEN
        RETURN;
      END IF;

      -- Null Island cleanup FIRST (see header).
      UPDATE users SET latitude = NULL, longitude = NULL
        WHERE latitude = 0 AND longitude = 0;
      UPDATE posts SET latitude = NULL, longitude = NULL
        WHERE latitude = 0 AND longitude = 0;

      -- Snapshot backfill from the author's current locale.
      UPDATE posts SET city = u.city, country = u.country
        FROM users u
        WHERE posts.user_id = u.id AND u.city IS NOT NULL;

      INSERT INTO app_migrations (name) VALUES ('post_location_snapshot_backfill');
    END $$;
  `);
}

// Run migration if executed directly
if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`) {
  backfillPostLocationSnapshot()
    .then(() => {
      console.log('\n✓ post location snapshot backfill completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n✗ post location snapshot backfill failed:', error);
      process.exit(1);
    });
}
```

- [ ] **Step 4: Wire into startup.** In `server/index.ts`, after the `addBeanBalanceCheck` try/catch block, add:

```typescript
  // One-shot (app_migrations-gated): Null Island cleanup + post locale snapshot
  // backfill for the snapshot feed-routing model. Self-heals its columns/table;
  // never re-runs once the marker row exists; never blocks startup if it fails
  // (the marker is only written on success, so the next boot retries).
  try {
    const { backfillPostLocationSnapshot } = await import("./migrations/backfillPostLocationSnapshot");
    await backfillPostLocationSnapshot();
  } catch (error) {
    console.error("[startup] post location snapshot backfill skipped:", error);
  }
```

- [ ] **Step 5: Green.** `npx vitest run tests/integration/postLocationSnapshotMigration.test.ts` → both pass. `npm run check` → clean.

- [ ] **Step 6: Full suite + lint.** `npm test` → green. `npm run lint` → 0 errors.

- [ ] **Step 7: Commit:**

```bash
git add server/migrations/backfillPostLocationSnapshot.ts server/index.ts tests/integration/postLocationSnapshotMigration.test.ts
git commit -m "feat(posts): one-shot Null Island cleanup + locale snapshot backfill (app_migrations-gated)"
```

---

### Task 3: Mobile — remove the CreatePost toggle, make Edit Profile actually switch location

**Files:**
- Modify: `mobile/src/screens/main/CreatePostScreen.tsx`
- Modify: `mobile/src/screens/main/EditProfileScreen.tsx`
- Test: `mobile/src/screens/main/locationEditing.test.tsx` (create)

**Interfaces:**
- Consumes: `PATCH /api/users/me` with the Global Constraints payload table (server unchanged — Task 1's tests pin the semantics). `LocationData` from `@components/LocationSelector`: `{ type: 'gps'|'city'|'none', latitude?, longitude?, city?, country? }`. `apiClient.patch(path, body)` exists.
- Produces: nothing later tasks consume.

- [ ] **Step 1: Strip CreatePostScreen.** Remove: the `includeLocation`/`location`/`gettingLocation` state, `getCurrentLocation`, `handleLocationToggle`, the entire "Location Toggle" `<View>` block and its conditional `HelperText`, the `Switch`/`ActivityIndicator` imports if now unused, the `latitude`/`longitude` fields from the mutation's `postData` type and from `handlePublish` (the mutation body becomes exactly `{content: trimmedContent}`), the `gettingLocation` term in `canPublish`, and the now-dead styles `locationToggle`, `locationInfo`, `locationStatus` (kills the `#4CAF50` hex), `spinner`. Replace the conditional helper text with one static line:

```tsx
          <HelperText type="info" visible>
            Your post is shared based on your profile location — change it any time in Edit Profile.
          </HelperText>
```

- [ ] **Step 2: Fix EditProfileScreen init + canSave.** Replace the `location` state initializer (~line 40) — carry `country`, and a no-location user is a valid `{type:'none'}`, never `null`:

```typescript
  const [location, setLocation] = useState<LocationData>(() => {
    if (user?.city) {
      return {type: 'city', city: user.city, country: user.country ?? undefined};
    }
    if (user?.latitude && user?.longitude) {
      return {type: 'gps', latitude: user.latitude, longitude: user.longitude};
    }
    // A global user is a valid state, not a missing one — this is what
    // un-bricks Edit Profile for location-less accounts.
    return {type: 'none'};
  });
  // Snapshot of the persisted state, for change detection at save time.
  const initialLocationRef = useRef<LocationData>(location);
```

(add `useRef` to the React import). In `canSave` (~line 64), delete the `location !== null &&` line — the state is never null now.

- [ ] **Step 3: Fix the save.** Replace the location block inside the mutation (~lines 89-96) with the payload table, sent via PATCH and only on change:

```typescript
      // Location: PATCH /api/users/me is the one endpoint that models all three
      // states (POST /api/users/location can only set GPS and rejects nulls —
      // the old code silently dropped 'city' and no-op'd on 'none').
      const patch = buildLocationPatch(location, initialLocationRef.current);
      if (patch) {
        await apiClient.patch('/api/users/me', patch);
      }
```

And add (module scope, exported for the test):

```typescript
/**
 * The exact payload PATCH /api/users/me expects per selector state. The 'city'
 * payload must OMIT the latitude/longitude keys (absent, not null): the
 * handler's coord branches run after its city branch, so explicit nulls would
 * clobber the server-filled spoofed city coordinates.
 * Returns null when the selection hasn't changed (don't rewrite identical
 * values on every unrelated profile edit).
 */
export function buildLocationPatch(
  loc: LocationData,
  initial: LocationData,
): Record<string, number | string | null> | null {
  const unchanged =
    loc.type === initial.type &&
    (loc.type !== 'city' || (loc.city === initial.city && loc.country === initial.country)) &&
    (loc.type !== 'gps' ||
      (loc.latitude === initial.latitude && loc.longitude === initial.longitude));
  if (unchanged) {
    return null;
  }
  if (loc.type === 'gps' && loc.latitude != null && loc.longitude != null) {
    return {latitude: loc.latitude, longitude: loc.longitude, city: null, country: null};
  }
  if (loc.type === 'city' && loc.city && loc.country) {
    return {city: loc.city, country: loc.country};
  }
  return {latitude: null, longitude: null, city: null, country: null};
}
```

- [ ] **Step 4: Write the mobile tests** — `mobile/src/screens/main/locationEditing.test.tsx`. Unit-test `buildLocationPatch` (pure function — no rendering needed for the payload table) plus a render test for the un-bricking and the toggle removal:

```tsx
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, Switch} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {CreatePostScreen} from './CreatePostScreen';
import {buildLocationPatch} from './EditProfileScreen';
import type {LocationData} from '@components/LocationSelector';

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPut = jest.fn();
const mockPatch = jest.fn();
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => mockGet(...a),
    post: (...a: unknown[]) => mockPost(...a),
    put: (...a: unknown[]) => mockPut(...a),
    patch: (...a: unknown[]) => mockPatch(...a),
  },
}));
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'u1', username: 'me'}, setUser: jest.fn()}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
}));

const gps: LocationData = {type: 'gps', latitude: 36.77, longitude: -119.41};
const dhaka: LocationData = {type: 'city', city: 'Dhaka', country: 'Bangladesh'};
const none: LocationData = {type: 'none'};

describe('buildLocationPatch — the exact PATCH /api/users/me payloads', () => {
  it('gps sets coords and clears city/country', () => {
    expect(buildLocationPatch(gps, dhaka)).toEqual({
      latitude: 36.77, longitude: -119.41, city: null, country: null,
    });
  });
  it('city OMITS the coordinate keys entirely', () => {
    const patch = buildLocationPatch(dhaka, gps)!;
    expect(patch).toEqual({city: 'Dhaka', country: 'Bangladesh'});
    expect('latitude' in patch).toBe(false);
    expect('longitude' in patch).toBe(false);
  });
  it('none nulls all four fields', () => {
    expect(buildLocationPatch(none, dhaka)).toEqual({
      latitude: null, longitude: null, city: null, country: null,
    });
  });
  it('returns null when unchanged — no redundant write on unrelated edits', () => {
    expect(buildLocationPatch({...dhaka}, dhaka)).toBeNull();
    expect(buildLocationPatch({...gps}, gps)).toBeNull();
    expect(buildLocationPatch({type: 'none'}, none)).toBeNull();
  });
});

describe('CreatePostScreen has no location UI', () => {
  it('renders no Switch and publishes content only', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}})}>
          <PaperProvider theme={cafeLightTheme}>
            <CreatePostScreen />
          </PaperProvider>
        </QueryClientProvider>,
      );
    });
    expect(tree.root.findAllByType(Switch)).toHaveLength(0);
  });
});
```

- [ ] **Step 5: Run mobile checks.** `cd mobile && npx jest src/screens/main/locationEditing.test.tsx` → all pass. Then the full `npm test` (only the pre-existing AsyncStorage suite may fail), `npx tsc --noEmit` (exactly the 3 pre-existing errors), `npm run lint` (0 errors), and `grep -nE '#[0-9A-Fa-f]{3,8}' src/screens/main/CreatePostScreen.tsx src/screens/main/EditProfileScreen.tsx` — no NEW hex (CreatePostScreen's pre-existing `#F5F5F5`/`#FFFFFF` container hex is the theme-pass sub-project's problem; `#4CAF50` must be gone).

- [ ] **Step 6: Emulator walkthrough** (spec success criteria). Flip `mobile/src/config/devServer.ts` `USE_PRODUCTION_SERVER` to `false`, run the dev server + Metro + emulator. Cycle Edit Profile GPS → city → Anywhere → back **keeping the same username**; after each save verify the `users` row in the dev DB (`psql`: `SELECT city, country, latitude, longitude FROM users WHERE username = ...`) and create one post per state, verifying each lands in the matching feed tab and the `posts` row carries the right snapshot. **REVERT `USE_PRODUCTION_SERVER` to `true` before committing.** Record the evidence (DB rows) in the task report.

- [ ] **Step 7: Commit:**

```bash
git add mobile/src/screens/main/CreatePostScreen.tsx mobile/src/screens/main/EditProfileScreen.tsx mobile/src/screens/main/locationEditing.test.tsx
git commit -m "fix(mobile): real three-state location switching; drop the decorative post toggle"
```

---

### Task 4: Web three-state control + docs

**Files:**
- Modify: `client/src/components/profile/ProfileTab.tsx` (~lines 69-80, 175-228, 477-511)
- Modify: `docs/01_development/06_api_and_websocket.md`, `CLAUDE.md`, `docs/08_security/04_privacy_and_gdpr.md`, `docs/00_overview/04_roadmap.md`
- Test: none new (web has no component-test infra) — typecheck + lint + browser walkthrough.

**Interfaces:**
- Consumes: `PATCH /api/users/me` payload table (verbatim): `gps` → `{ latitude, longitude, city: null, country: null }`; `city` → `{ city, country }` coords omitted; `none` → all four null. Response is the sanitized current user. Existing pieces: `useGeolocation` (`requestLocation`, `hasLocation`, `latitude`, `longitude`), `LocationSelectionModal` (`isOpen`, `onClose`, `onSelect(country, city)`), shadcn `Button`.

- [ ] **Step 1: Replace the mutation.** Remove `updateLocationMutation` (~lines 175-196, the `POST /api/users/location` one) and `handleLocationToggle` (~lines 217-228, the Null Island writer), and the `locationEnabled` field of `settings` (~line 80). Add:

```tsx
  const [cityModalOpen, setCityModalOpen] = useState(false);
  // Which of the three states the ACCOUNT is currently in (server truth, not local UI state).
  const locationChoice: 'gps' | 'city' | 'none' =
    user?.city ? 'city' : (user?.latitude && user?.longitude) ? 'gps' : 'none';

  const locationPatchMutation = useMutation({
    mutationFn: async (patch: Record<string, number | string | null>) => {
      const response = await apiRequest('PATCH', '/api/users/me', patch);
      return response.json();
    },
    onSuccess: (updatedUser) => {
      setUser({ ...user!, ...updatedUser });
      queryClient.invalidateQueries({ queryKey: ['/api/users/active'] });
      queryClient.invalidateQueries({ queryKey: ['/api/posts'] });
      toast({ title: "Location updated", description: "Your location has been updated successfully." });
    },
    onError: (error: any) => {
      toast({ title: "Location update failed", description: error.message, variant: "destructive" });
    }
  });

  const chooseGps = async () => {
    await requestLocation();
    if (hasLocation && latitude && longitude) {
      locationPatchMutation.mutate({ latitude, longitude, city: null, country: null });
    }
  };
  const chooseCity = (country: string, city: string) => {
    setCityModalOpen(false);
    // Coords OMITTED on purpose — the server fills the city's spoofed
    // coordinates only when the body carries none (explicit nulls would
    // clobber them: the handler's coord branches run after its city branch).
    locationPatchMutation.mutate({ city, country });
  };
  const chooseAnywhere = () => {
    locationPatchMutation.mutate({ latitude: null, longitude: null, city: null, country: null });
  };
```

(`requestLocation`'s post-await state read mirrors the existing pattern at the old line 219-221 — keep that shape.)

- [ ] **Step 2: Replace the UI** (~lines 477-511, the "Location Settings" card's inner `space-y-4` div). Keep `SectionHead eyebrow="03 · privacy" title="Location"` and the card; the toggle row becomes a three-button chooser plus the (updated) current-location box:

```tsx
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Where your posts live and who you meet nearby. Your existing posts stay in
              the location they were posted from — only future posts and discovery change.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Button
                variant={locationChoice === 'gps' ? 'default' : 'outline'}
                disabled={locationPatchMutation.isPending}
                onClick={chooseGps}
              >
                GPS
              </Button>
              <Button
                variant={locationChoice === 'city' ? 'default' : 'outline'}
                disabled={locationPatchMutation.isPending}
                onClick={() => setCityModalOpen(true)}
              >
                City
              </Button>
              <Button
                variant={locationChoice === 'none' ? 'default' : 'outline'}
                disabled={locationPatchMutation.isPending}
                onClick={chooseAnywhere}
              >
                Anywhere
              </Button>
            </div>

            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="flex items-center space-x-2">
                <MapPin className="w-4 h-4 text-primary" />
                <span className="font-medium text-foreground">Current Location</span>
              </div>
              <p className="text-sm text-muted-foreground mt-1">
                {locationChoice === 'city'
                  ? `Discoverable in ${user?.city}${user?.country ? `, ${user.country}` : ''}`
                  : locationChoice === 'gps'
                    ? "Discoverable to people within 50km"
                    : "Anywhere on earth — your posts go to the global feed"}
              </p>
            </div>
          </div>
```

And mount the modal next to the card (import `LocationSelectionModal` from `@/components/onboarding/LocationSelectionModal`):

```tsx
      <LocationSelectionModal
        isOpen={cityModalOpen}
        onClose={() => setCityModalOpen(false)}
        onSelect={chooseCity}
      />
```

Remove the now-unused `Switch` import if nothing else in the file uses it; `grep -n "latitude: 0" client/src` must return nothing afterwards (the Null Island writer is gone).

- [ ] **Step 3: Typecheck + lint.** `npm run check` → clean. `npm run lint` → 0 errors.

- [ ] **Step 4: Browser walkthrough** (spec success criteria). Run `npm run dev`; in the browser: cycle GPS → City (pick one via the modal) → Anywhere → back from the ProfileTab, same username throughout; verify the `users` row in the dev DB after each; create a post in each state and check it lands in the right feed; confirm the feed tab itself flips local↔global with the account state (FeedTab derives `feedMode` from the user context — it should be automatic). Record DB evidence in the task report.

- [ ] **Step 5: Docs** (surgical edits, preserve each file's style):
  - `docs/01_development/06_api_and_websocket.md`: in the Feed/Posts section — feeds route on the **post's** location snapshot (`posts.latitude/longitude/city/country`, set once at creation, never updated; switching account location never moves existing posts); `POST /api/posts` snapshots all four fields; `sanitizePostData` now strips post-level `city`/`country` too (no post payload carries any location field); `PATCH /api/users/me` documents the three-state payload table incl. the omit-coords-for-city rule; note clients no longer call `POST /api/users/location` for profile switching.
  - `CLAUDE.md`: posts key-table line mentions the locale snapshot; add a gotcha bullet: one-shot migrations that must never re-run are gated by the `app_migrations` marker table (`backfillPostLocationSnapshot` is the exemplar; naturally-idempotent migrations don't need it); advisory keys 001–005 now taken.
  - `docs/08_security/04_privacy_and_gdpr.md`: post rows store a location snapshot (city-level + ~0.001°-rounded coords) that outlives account location changes; deleting the post deletes it; never sent to clients; the `(0,0)` Null Island sentinel cleanup.
  - `docs/00_overview/04_roadmap.md`: snapshot model shipped on both platforms (incl. the web Null Island fix); `POST /api/users/location` retirement logged as follow-up.

- [ ] **Step 6: Commit:**

```bash
git add client/src/components/profile/ProfileTab.tsx docs/01_development/06_api_and_websocket.md CLAUDE.md docs/08_security/04_privacy_and_gdpr.md docs/00_overview/04_roadmap.md
git commit -m "feat(web): three-state profile location control; retire the Null Island toggle"
```
