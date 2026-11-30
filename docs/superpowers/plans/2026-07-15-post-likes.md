# Post Likes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Build the missing post-likes feature (table, storage, routes, notification) and wire the existing mobile heart icon to it.

**Architecture:** A `post_likes` table with a `UNIQUE(post_id, user_id)` constraint is the source of truth; `posts.like_count` is a denormalised cache maintained transactionally alongside it (mirroring the existing `posts.comment_count`). Two routes (`POST`/`DELETE /api/posts/:id/like`) toggle a like idempotently. The already-written-but-never-called `sendPostLikeNotification` is finally wired in, fail-soft.

**Tech Stack:** Drizzle ORM + PostgreSQL, Express, Vitest + supertest, React Native + react-query.

**Spec:** `docs/superpowers/specs/2026-07-15-post-likes-design.md` — read it first.

## Global Constraints

- **Branch:** `feat/post-likes`, **stacked on `fix/mobile-beta-feedback`** (PR #91), because this builds directly on that PR's `sanitizePostData`, `POST_ID_RE`, and `hiddenUserIds` work. PR #91 merges first; this PR targets `main` and will rebase cleanly once it does.
- **One checkout, one session:** a concurrent Claude session has previously switched branches under this checkout. Before every commit, re-check `git branch --show-current`.
- **NEVER `git add <directory>` / `git add -A` / `git add .`** — stage explicit file paths only. `docs/10_governance/legal-review-package_2026-07-07.md` is the founder's untracked file and must never be staged.
- **API shape:** success `res.json({ data })`, error `res.status(4xx).json({ message })`.
- **Privacy:** no coordinates and no liker identities in any client payload. Everything goes through `sanitizePostData`.
- **Anonymous-first:** anonymous sessions can like. Do NOT add a registration gate.
- **Idempotency is a database guarantee, not an application one:** the counter moves only when a row actually moves.
- **Mobile:** all color via `useAppTheme()`; no hardcoded hex.
- **Docs are part of "done"** (CLAUDE.md rule), not a follow-up.

---

### Task 1: Schema + storage

**Files:**
- Modify: `shared/schema.ts` (add `postLikes`; add `likeCount` to `posts`)
- Modify: `server/storage.ts` (add `likePost`, `unlikePost`, `getLikedPostIds`)
- Test: `tests/integration/postLikes.test.ts` (storage-level cases; the route cases come in Task 2)

**Interfaces produced (Task 2 and 3 depend on these exact names):**
- `postLikes` table export from `shared/schema.ts`
- `storage.likePost(postId: string, userId: string): Promise<{ liked: boolean; likeCount: number }>`
- `storage.unlikePost(postId: string, userId: string): Promise<{ liked: boolean; likeCount: number }>`
- `storage.getLikedPostIds(userId: string, postIds: string[]): Promise<Set<string>>`

- [ ] **Step 1: Add the schema.** In `shared/schema.ts`, add `likeCount: integer("like_count").default(0)` to `posts` (next to the existing `commentCount`), and add the table below, modelled on `postComments` directly above it:

```typescript
export const postLikes = pgTable("post_likes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  unique("post_likes_post_user_uq").on(table.postId, table.userId),
  index("post_likes_post_id_idx").on(table.postId),
  index("post_likes_user_id_idx").on(table.userId),
]);
```

- [ ] **Step 2: Push the schema** to the test DB: `bash scripts/setup-test-db.sh`. Both the table and the column are new, so no interactive truncate prompt. Confirm with `psql "$TEST_DATABASE_URL" -c '\d post_likes'` that `post_likes_post_user_uq` exists.

- [ ] **Step 3: Write the failing storage tests** in `tests/integration/postLikes.test.ts`: like → `{liked: true, likeCount: 1}`; like the same post again → `{liked: false, likeCount: 1}` (idempotent, count unchanged); unlike → `{liked: false, likeCount: 0}`; unlike again → count stays `0` and never goes negative; a second user liking → `likeCount: 2`; `getLikedPostIds` returns exactly the liked subset. Follow the existing setup/teardown pattern in `tests/integration/postDetails.test.ts`.

- [ ] **Step 4: Run them and watch them fail.** `npx vitest run tests/integration/postLikes.test.ts`

- [ ] **Step 5: Implement the three storage methods.** `likePost` and `unlikePost` each run in a `db.transaction`. `likePost` inserts with `.onConflictDoNothing()` and increments `posts.likeCount` **only when the insert returned a row**; `unlikePost` deletes `.returning()` and decrements **only when the delete returned a row**. Both return the post's fresh `likeCount`. `getLikedPostIds` is a single `inArray` query returning a `Set` (return an empty Set immediately if `postIds` is empty — `inArray` with an empty array is a SQL error).

- [ ] **Step 6: Tests pass.** `npx vitest run tests/integration/postLikes.test.ts`, then the full `npm test` to confirm nothing regressed.

- [ ] **Step 7: Commit** (explicit paths only).

---

### Task 2: Routes + payload + notification

**Files:**
- Modify: `server/routes.ts` (two new routes; `likeCount`/`likedByMe` on the three post payloads)
- Test: `tests/integration/postLikes.test.ts` (extend with the route cases)

**Interfaces consumed:** `storage.likePost` / `unlikePost` / `getLikedPostIds` from Task 1.

- [ ] **Step 1: Write the failing route tests.** Extend `tests/integration/postLikes.test.ts`: `POST /api/posts/:id/like` → 200 `{likeCount: 1, liked: true}`; a repeat POST → still `likeCount: 1`; `DELETE` → `{likeCount: 0, liked: false}`; 401 with no session; 404 for a non-UUID id; 404 when the post author has ignored the caller AND when the caller has ignored the author (**both directions**); the like response and the feed payloads carry **no** `latitude`/`longitude` and **no** liker identities; a self-like does **not** call the notifier (inject/spy the notifier — never let a test hit Firebase); `likedByMe` is `true` for the liker and `false` for another user on the same post.

- [ ] **Step 2: Run them and watch them fail.**

- [ ] **Step 3: Add the two routes** in `server/routes.ts`, immediately after `GET /api/posts/:id`. Middleware chain must be exactly `authenticateSession, csrfProtection, apiLimiter` — the same chain the comment routes use. Reuse `POST_ID_RE` for the id guard and the same `hiddenUserIds` mutual-ignore logic as `GET /api/posts/:id` (a hidden post 404s — you cannot interact with content you cannot see). On a successful like where `post.userId !== user.id`, call `sendPostLikeNotification(post.userId, user.username, postId)` wrapped so a rejection is caught and logged, never surfaced — a push failure must not fail the like. Never notify on unlike.

- [ ] **Step 4: Add `likeCount` + `likedByMe`** to the payloads of `/api/posts/local`, `/api/posts/global`, and `/api/posts/:id`. Use `storage.getLikedPostIds(user.id, ids)` **once per feed page** to compute `likedByMe` — not one query per post. Both fields go out through `sanitizePostData`.

- [ ] **Step 5: Tests pass**, then full `npm test`.

- [ ] **Step 6: Commit** (explicit paths only).

---

### Task 3: Mobile wiring + docs

**Files:**
- Modify: `mobile/src/screens/main/FeedScreen.tsx`, `mobile/src/screens/main/PostDetailsScreen.tsx`
- Test: `mobile/src/screens/main/postLikes.test.tsx` (new)
- Modify: `docs/01_development/06_api_and_websocket.md`, `CLAUDE.md`, `docs/00_overview/04_roadmap.md`

**Interfaces consumed:** the `likeCount` / `likedByMe` post fields and the two routes from Task 2.

- [ ] **Step 1: Replace the phantom `likes` modelling.** Both screens currently declare `likes?: {userId: string}[]` — an array the server has never sent — and `FeedScreen` keeps a local `likedPosts` Set to guess at like state. Delete both. Use the server's `likeCount: number` and `likedByMe: boolean`.

- [ ] **Step 2: Wire the toggle.** The heart calls `POST /api/posts/:id/like` when `likedByMe` is false and `DELETE` when it is true. Optimistic update (flip the heart and adjust the count immediately), rollback on error, and drop the current `Alert.alert('Error', …)` in favour of the rollback plus the existing error surface. Keep `PostActions`' props shape unchanged.

- [ ] **Step 3: Write the mobile test** (`postLikes.test.tsx`): tapping an unliked heart issues a POST and increments the count; tapping a liked heart issues a DELETE and decrements it; a failed request rolls the optimistic update back. Mock `apiClient`.

- [ ] **Step 4: Run** `cd mobile && npm test` (the one AsyncStorage suite failure is pre-existing and expected) and `npx tsc --noEmit` (3 pre-existing errors, none in touched files).

- [ ] **Step 5: Docs.** `06_api_and_websocket.md`: the two endpoints + the two new post fields. `CLAUDE.md`: `post_likes` in the key-tables list and a one-line note that the counter is only ever moved by an actual row insert/delete. `04_roadmap.md`: likes shipped, web like UI deliberately deferred.

- [ ] **Step 6: Commit** (explicit paths only).

---

## Verification before the PR

- `npm test` (root) — green, and the new `postLikes.test.ts` is in the count.
- `cd mobile && npm test` — green apart from the pre-existing AsyncStorage suite.
- `npm run lint` and `cd mobile && npm run lint` — 0 errors.
- `cd mobile && npx tsc --noEmit` — no new errors.
- Emulator: tap the heart on the Feed and on Post Details; confirm it fills, the count moves, it survives a pull-to-refresh (i.e. the server actually persisted it), and tapping again unlikes.
