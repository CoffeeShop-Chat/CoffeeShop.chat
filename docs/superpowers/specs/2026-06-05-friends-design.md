# Friends — Design

**Status:** Approved design (brainstorming) — ready for implementation planning
**Date:** 2026-06-05
**Context:** First of the two deferred social features. **Gift Pro stays deferred** until Friends ships AND Bean earning/buying are proven in production (see `docs/00_overview/04_roadmap.md`).

## Context

GeoWhisper is an **anonymous, location-based** chat app: you discover people nearby, chat, duel — then lose them when they leave your proximity. There is no registration requirement (identity = a custom session token), no username search, and discovery is proximity-based. So once someone is no longer nearby and you have no open conversation, **they're gone** — there's no way to find them again.

Friends fills exactly that gap: a **mutual-consent, persistent contact list**. DM is *already* open to any `receiverId` (the only gate is the ignore check; no proximity requirement — see `server/routes.ts` `POST /api/messages`), so Friends does not change messaging authorization. Its value is **persistence**: a durable, consented pointer to people you met, surviving the session/proximity churn that otherwise loses them.

### Decisions locked during brainstorming
- **Mutual consent** (friend request → accept), a **new** graph — the existing one-way `userFavorites` bookmark is left untouched. A one-way "follow" would be a passive-surveillance vector against the anti-stalking model.
- **Both ends must be registered** (`isRegistered`). An anonymous user's identity vanishes with its session token, so an unregistered "friend" would dangle. Mirrors the existing "Pro requires registered" gate.
- **No presence exposure.** Friends see each other in a list and can DM anytime, but get **no online/last-seen** signal (a soft tracking vector). You learn someone's around only when they actually message.
- **No new location/discovery exposure.** Friend payloads carry no coordinates, distance, or discovery visibility.

### The five anti-stalking invariants (hard constraints, from `docs/08_security/04_privacy_and_gdpr.md`)
Friends must preserve all five; the relevant ones:
1. **Never bypasses block/ignore** — an ignore in either direction blocks friend requests and breaks/hides any friendship.
2. **No asymmetric surveillance** — being someone's friend grants no broader read access; no presence, no location.
5. **No precise location ever** — friend payloads never carry coordinates or distance.

### Out of scope
- **Gift Pro** (deferred until Friends ships + earning/buying proven in prod).
- **Challenge-a-friend-to-a-duel** (duels already support `opponentId`; a natural future add, deferred to keep this shippable).
- Presence/online/last-seen, friends-leaderboard, social feed, username search.
- The web + mobile **UI** (friends list, requests view, "Add friend" affordances) → a separate **Claude Design prompt** + a follow-up wiring task, exactly as the Beans-store UI followed the Phase-3 server. This spec is **server-complete**.

## Goal

A registered user sends another registered user a friend request; on accept, each appears in the other's persistent friends list with a stable id they can DM anytime, regardless of proximity or session — with no location, presence, or block/ignore-bypass exposure. Every abuse path (spam, harassment re-requests, friending across an ignore) is closed.

## Architecture

### Unit 1 — Data model (`shared/schema.ts`)
One table doubling as the request-store and the friendship-store:
```ts
export const FRIENDSHIP_STATUSES = ['pending', 'accepted', 'declined'] as const;

export const friendships = pgTable("friendships", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  requesterId: uuid("requester_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  addresseeId: uuid("addressee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|accepted|declined
  createdAt: timestamp("created_at").notNull().defaultNow(),
  respondedAt: timestamp("responded_at"),
}, (t) => [
  unique("friendships_pair_uq").on(t.requesterId, t.addresseeId),
  index("friendships_addressee_idx").on(t.addresseeId),
  index("friendships_requester_idx").on(t.requesterId),
]);
export const sendFriendRequestSchema = z.object({ addresseeId: z.string().uuid() });
export type Friendship = typeof friendships.$inferSelect;
```
- **Friends** = a row in *either* direction with `status='accepted'`.
- **Incoming pending** for me = `addresseeId=me, status='pending'`.
- `unique(requesterId, addresseeId)` stops duplicate same-direction rows; cross-direction duplicates are prevented at the app layer (see send flow).
- `onDelete: cascade` — a deleted user's friendships vanish cleanly.

### Unit 2 — Storage (`server/storage.ts`)
- `getFriendshipBetween(a, b)` → the row in either direction (for status checks), or undefined.
- `createFriendRequest(requesterId, addresseeId)` → insert `pending` (caller has already run the guards).
- `acceptFriendRequest(id, addresseeId)` → status-guarded `UPDATE … SET status='accepted', respondedAt=now() WHERE id=? AND addressee_id=? AND status='pending' RETURNING` (claim pattern; returns the row only if THIS addressee owned a pending request).
- `declineFriendRequest(id, addresseeId)` → same guard → `status='declined'` (silent tombstone).
- `deleteFriendship(a, b)` → delete the row in either direction (remove friend / cancel outgoing).
- `listFriends(userId)` → accepted rows in either direction → the **other** user, returned as the existing sanitized public profile (`sanitizeUserData`/the discovery sanitizer — **username, avatar, interests, isPro; NO location/coords/distance**).
- `listIncomingRequestsPending(userId)` → `addresseeId=userId, status='pending'` with the requester's sanitized profile.
- `getFriendStatus(userId, otherId)` → `'none' | 'pending_out' | 'pending_in' | 'friends'` (reads the pair row; `declined` reads as `'none'` to the requester — the decline is never revealed).
- `countFriends(userId)` → accepted count (for the cap).

### Unit 3 — Ignore/block integration (reuse existing)
The existing ignore primitive is `ignoredUsers` + `storage.isUserIgnored(ownerId, ignoredId)` (used by `POST /api/messages`). Friends reuses it:
- Send/accept are rejected if an ignore exists in **either** direction.
- `listFriends` / `listIncomingRequestsPending` exclude any party in an ignore relationship with the viewer (defense in depth).
- When a user ignores someone, any existing friendship between them is deleted (clean break — invariant 1). This is wired into the existing "ignore user" endpoint (add a `deleteFriendship` call there).

### Unit 4 — Endpoints (`server/friendRoutes.ts`, `registerFriendRoutes(app, {authenticateSession, csrfProtection, apiLimiter, friendRequestLimiter})`, registered in `server/routes.ts` like `registerBeanPurchaseRoutes`)
All require `authenticateSession`; state-changing ones add `csrfProtection`. Writes use `friendRequestLimiter` (new, ~30/hr) where spam-prone; reads use `apiLimiter`.

- **`POST /api/friends/requests`** `{addresseeId}` (csrf + friendRequestLimiter):
  - `403` if requester or addressee is not `isRegistered` (`{ message: "Register to add friends" }`).
  - `400` self-request or unknown addressee.
  - `403` if an ignore exists either direction.
  - `409` if already friends or a pending request already exists this direction.
  - If a **reverse** pending request exists (addressee already requested me) → **auto-accept** → `200 { status: 'friends' }`.
  - If a prior `declined` row (this direction) exists → **silent no-op**, `200 { status: 'pending' }` (addressee is NOT re-notified — anti-harassment; the requester can't tell they were declined).
  - Friends **cap**: `403` if the requester already has ≥ `FRIENDS_CAP` (500) accepted friends.
  - Else create `pending` → `200 { status: 'pending' }`.
- **`POST /api/friends/requests/:id/accept`** (csrf): addressee-only claim → `200 { status:'friends' }`; `404`/`409` if not a pending request owned by the caller. Enforce the addressee's friends cap here too.
- **`POST /api/friends/requests/:id/decline`** (csrf): addressee-only claim → `declined` tombstone → `200`.
- **`DELETE /api/friends/:userId`** (csrf): remove a friend or cancel an outgoing request → `200` (idempotent — `200` even if nothing to delete, no existence disclosure).
- **`GET /api/friends`**: accepted friends, sanitized (no location). 
- **`GET /api/friends/requests`**: incoming pending, sanitized.
- **`GET /api/friends/status/:userId`** → `{ status: 'none'|'pending_out'|'pending_in'|'friends' }` for rendering the affordance.

### Unit 5 — Registration gate
Sending and accepting require `isRegistered` on both parties → `403 { message: "Register to add friends" }`. The client surfaces the existing registration prompt (the same pattern as the Beans-store gate and the duel save-rank sheet).

## Data flow (happy path)
Meet nearby → `GET /api/friends/status/:id` renders "Add friend" → `POST /api/friends/requests {addresseeId}` (both registered, no ignore, under cap) → addressee sees it in `GET /api/friends/requests` → `POST …/accept` → both now in each other's `GET /api/friends` → DM anytime via the existing `POST /api/messages` using the stable id from the list.

## Error handling & abuse
- **Unregistered** → 403 before any write.
- **Ignore/block** (either direction) → request refused; ignoring breaks an existing friendship; lists exclude ignored parties. (Invariant 1.)
- **Harassment re-requests** → a declined row makes future same-direction requests a silent no-op (no re-ping); plus `friendRequestLimiter`.
- **Spam / graph-scraping** → request rate limit + `FRIENDS_CAP` (500).
- **Self / unknown / duplicate** → 400/409.
- **No location, distance, presence, or discovery exposure** in any friend payload. (Invariants 2 & 5.)
- **No decline disclosure** — `getFriendStatus` reports `declined` as `none` to the requester; the decline endpoint returns the same shape as accept-less paths.
- No PII beyond the already-public sanitized profile; no coordinates ever logged or returned.

## Testing (vitest + supertest, `geowhisper_test`)
- **Storage:** `acceptFriendRequest`/`declineFriendRequest` status-guarded claims (only the addressee, only `pending`); `getFriendshipBetween`/`getFriendStatus` direction-agnostic; `listFriends` returns the other party with NO location field; `deleteFriendship` both directions; `countFriends`.
- **Endpoints:** send 403-unregistered (either party) / 400-self / 400-unknown / 403-ignored / 409-duplicate / 200-pending; reverse-pending → auto-accept→friends; declined → silent no-op (addressee gets no new pending row, count unchanged); cap → 403 at `FRIENDS_CAP`; accept/decline addressee-only (a non-addressee gets 404/403); delete idempotent + breaks friendship; `GET /friends` + `/requests` shapes exclude location and exclude ignored parties; `GET /status` returns each of `none|pending_out|pending_in|friends` and reports `declined` as `none`.
- **Ignore integration:** ignoring a friend deletes the friendship; a request across an existing ignore → 403.
- **Registration gate:** an anonymous (unregistered) sender or addressee → 403.

## Documentation impact (on implementation)
- `CLAUDE.md` — the `friendships` table + `friendRoutes` endpoints + the registered-only/ignore-integrated/no-location rules; `friendRequestLimiter`.
- `docs/01_development/06_api_and_websocket.md` — the friends endpoints.
- `docs/08_security/04_privacy_and_gdpr.md` — Friends respects the anti-stalking invariants (no location/presence, never bypasses block/ignore, registered-only).
- `docs/00_overview/04_roadmap.md` — Friends server shipped; UI (Claude Design) + Gift Pro remain (Gift Pro still gated on production proof).
- `docs/01_development/02_repo_structure.md` — `server/friendRoutes.ts`.
- A **Claude Design prompt** for the Friends UI (list, incoming requests, "Add friend" affordances on active-users / chat header / duel results) + a follow-up client wiring task.
