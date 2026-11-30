# Post Likes — Design Spec

**Date:** 2026-07-15
**Status:** Approved (founder decisions recorded below)
**Decision owner:** muntasir (founder)
**Context:** The mobile Feed and Post-Details screens have rendered a heart icon since they were
written, calling `POST /api/posts/:id/like` — an endpoint that has never existed. There is no
likes table, no route, and no web like UI. Every tap 404s. The bug became visible once
`GET /api/posts/:id` was built (PR #91) and the post-details screen actually opened.

---

## 1. Goal

Build the missing likes feature end-to-end on the server and wire the existing mobile heart to it.

### Founder decisions (recorded)
- **Scope:** backend + mobile only. The **web feed gets no like button** in this change.
- **Who can like:** anyone with a session (anonymous included) — consistent with posting and
  commenting, which are open to anonymous users. One like per user per post.
- **Behavior:** public like count on every post; like/unlike **toggle**; the post author is
  **notified** on a like.
- **Explicitly NOT built:** a "who liked this" list. Exposing liker identities runs against the
  app's anonymity posture, and the count alone is what the heart implies.

### Success criteria
- Tapping the heart on the mobile Feed or Post-Details screen likes the post; tapping again
  unlikes it. The count updates. No 404.
- The post author receives a push notification on a like (never on an unlike, never for a
  self-like). **Founder decision, code review 2026-07-15: that push is anonymous** — "Someone liked
  your post", with no username or user id in the body or the `data` payload. A push naming the
  liker would let the author rebuild the very liker list this design withholds, straight out of
  notification history.
- A user cannot like the same post twice, even across concurrent requests.
- Like counts are correct after any interleaving of like/unlike calls — **and after an account
  erasure** (see the storage correction below).

---

## 2. Architecture

### Data (`shared/schema.ts`)

New `post_likes` table — modelled on `post_comments`, which is the closest existing analogue:

- `id` uuid PK, `postId` uuid FK → posts (cascade delete), `userId` uuid FK → users (cascade
  delete), `createdAt` timestamp.
- `unique(postId, userId)` named **`post_likes_post_user_uq`** — the one-like-per-user guarantee,
  enforced in the database, not in application code. This is what makes concurrent double-likes
  impossible.
- Indexes on `postId` and `userId`.

New `posts.likeCount` integer column, default 0 — a **denormalised cache**, exactly like the
existing `posts.commentCount`. The `post_likes` rows are the source of truth; `likeCount` exists
so the feed doesn't need a per-post aggregate query.

**Migration:** a new table and a new column with a default — `npm run db:push` handles both
without the interactive-truncate hazard (the unique constraint is created on an empty table). No
backfill needed: zero existing likes means `likeCount = 0` is already correct.

### Storage (`server/storage.ts`)

- `likePost(postId, userId)` — insert with `ON CONFLICT DO NOTHING`, and increment
  `posts.likeCount` **only if a row was actually inserted**. Idempotent: a repeat like is a no-op,
  not a double count.
- `unlikePost(postId, userId)` — delete, and decrement **only if a row was actually deleted**.
  Idempotent in the same way. `likeCount` can never go negative because it only moves when a row
  moves.
- Both run in a transaction so the row and the counter can't diverge.
- `getLikedPostIds(userId, postIds)` — one batched query returning the subset of `postIds` the
  user has liked. Used to compute `likedByMe` for a feed page without N+1 queries.

**Correction (code review, 2026-07-15):** "the counter only moves when a row moves" held for these
two methods but *not* for the whole system — `post_likes.user_id` is `ON DELETE CASCADE`, and a
cascade runs no application code. Erasing a user therefore dropped their like rows off other
people's posts with nothing decrementing `posts.like_count`, leaving permanent drift.
`storage.deleteUserCompletely` now decrements the affected posts and deletes the rows explicitly
before deleting the user. `posts.comment_count` had the identical (pre-existing) bug and is fixed
the same way. See `docs/08_security/04_privacy_and_gdpr.md` §7.

### Routes (`server/routes.ts`)

Two routes, mirroring the comment routes' middleware chain exactly
(`authenticateSession, csrfProtection, apiLimiter`):

- `POST /api/posts/:id/like` → `{ likeCount, liked: true }`
- `DELETE /api/posts/:id/like` → `{ likeCount, liked: false }`

Rules:
- **Ignore-filtered like `GET /api/posts/:id`:** if either party has ignored the other, the post is
  **404 Post not found** — you cannot interact with content you cannot see. (Reuses the
  `hiddenUserIds` set already built for the details route in PR #91.)
- **Self-like is allowed** but sends no notification (you don't notify yourself).
- **Notification is fail-soft:** `sendPostLikeNotification` — which already exists in
  `server/notificationService.ts` and has simply never been called — is wrapped so a push failure
  can never fail the like. On like only, never on unlike.
- Non-UUID `:id` → 404, via the same `POST_ID_RE` guard added in PR #91.

### Payload

`likeCount` (integer) and `likedByMe` (boolean) are added to the post payload on all three
client-facing post routes: `/api/posts/local`, `/api/posts/global`, `/api/posts/:id`. Both go
through `sanitizePostData`, so the coordinate-stripping rule from PR #91 still holds. **No liker
identities are ever sent.**

### Mobile (`mobile/src`)

`FeedScreen` and `PostDetailsScreen` currently model likes as `likes?: {userId: string}[]` — an
array that the server never sent — and `FeedScreen` keeps a local `likedPosts` Set to guess at
state. Both are replaced by the server-sent `likeCount` + `likedByMe`. The toggle calls `POST` or
`DELETE` depending on current state, with an optimistic update and a rollback on failure.
`PostActions` (the heart component) keeps its current props shape.

---

## 3. Testing

- **Integration** (`tests/integration/postLikes.test.ts`): like → count 1, `likedByMe` true;
  double-like → still 1 (idempotent); unlike → 0; double-unlike → still 0, never negative; like by
  a second user → 2; 401 without a session; 404 on a non-UUID id; 404 across an ignore in **both**
  directions; the like payload carries no coordinates and no liker identities; a self-like sends no
  notification (assert on an injected/spied notifier, not on Firebase).
- **Mobile Jest**: the heart toggles between like and unlike and calls the right verb; the
  optimistic update rolls back on error.
- Full root suite must stay green.

## 4. Documentation

- `docs/01_development/06_api_and_websocket.md` — the two new endpoints + the two new post fields.
- `CLAUDE.md` — `post_likes` in the key-tables list; the idempotent-counter rule alongside the
  existing Beans-ledger note.
- `docs/00_overview/04_roadmap.md` — likes shipped; web like UI deliberately deferred.
