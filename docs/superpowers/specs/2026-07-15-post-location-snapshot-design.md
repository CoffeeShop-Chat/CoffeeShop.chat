# Post Location Snapshot + Mobile Location UX — Design Spec

**Date:** 2026-07-15
**Status:** Approved (founder decisions recorded below)
**Decision owner:** muntasir (founder)
**Context:** Follows the post-likes work (PR #92). Two threads converged here:
1. The mobile CreatePost "include location" toggle is decorative — its GPS fetch is a stub that
   resets the toggle, and `POST /api/posts` ignores body coordinates entirely, always geotagging
   from the account. A consent control that does nothing.
2. Investigating the fix exposed that mobile Edit Profile cannot actually switch a user between
   local and global (four distinct bugs, below), and that the feed routing model makes
   "my old posts stay where I made them" false for city posts: the city feed joins **live** on the
   author's *current* account city, so switching cities silently pulls all your old posts out of
   the old city's feed.

## 1. Goal

Make account location the single, honest location control on mobile, and make every post
**permanently anchored to the locale it was created in** — the snapshot model.

### Founder decisions (recorded)
- **No per-post location UI.** The CreatePost toggle is removed, not fixed. A post silently
  inherits the account's location *at the moment of posting*.
- **Snapshot semantics:** a post belongs to its creation locale forever. Switching the account
  location (GPS ↔ city ↔ anywhere) never moves, hides, or re-homes existing posts. The only way
  to remove a post from its feed is to delete the post. This is a deliberate reversal of one
  current behavior: today, going location-less retro-hides a user's located posts from local
  feeds (the GPS query gates on the author *currently* having location); after this change those
  posts stay in their local feeds. Recorded as intended.
- **The diaspora case is the acceptance scenario:** a user switches account location to Dhaka,
  posts (that post lives in Dhaka's feed permanently), switches to California GPS, posts (that
  one anchors near California), switches to Anywhere, posts (that one lives in the global feed).
  All three coexist indefinitely.
- **Web is IN scope** (founder decision, reversing the first draft): web must mimic the design
  exactly. Web's current profile control is a GPS on/off toggle whose "off" writes
  `{lat: 0, lng: 0}` (Null Island) instead of clearing location — so web users can't truly go
  global today, and under snapshot routing their new posts would snapshot `(0,0)` and route to a
  Null-Island local feed nobody views. The toggle is replaced with the same three-state control
  (GPS / City / Anywhere), reusing the already-designed onboarding pieces (`LocationSelectionModal`
  + the "Anywhere on earth" choice) — no new Claude Design work.
- Provenance note: this formalizes the founder's original "search again" design intent (re-pick
  GPS/City/Anywhere from the profile; old posts stay put). That flow never shipped — no trace in
  code or git history — and the interests-page detour of the remembered design is not rebuilt
  (interests are already editable in Edit Profile).

### The five client bugs being fixed
1. **CreatePostScreen toggle** — decorative (stub GPS + server ignores body). Removed.
2. **Edit Profile "Anywhere" no-ops** — the save handler skips the location call when
   `type === 'none'`, so a user can never become global.
3. **Edit Profile city save is wrong** — it posts to `POST /api/users/location`, which ignores
   the `city` field and rejects nulls, so the city state never persists correctly. (Also: the
   screen's location init drops `country`, so a city user's selector starts incomplete.)
4. **A global user is locked out of Edit Profile** — location state initializes to `null` for a
   no-location user and `canSave` requires `location !== null`, so they cannot save *any* profile
   change.
5. **Web's profile location toggle writes Null Island** — `client/src/components/profile/ProfileTab.tsx#handleLocationToggle`
   sends `{latitude: 0, longitude: 0}` for "off"; the account remains "located" at `(0,0)` and
   the user never becomes global. Replaced by the three-state control.

### Success criteria
- Emulator: switch account location GPS → city → anywhere → back, from Edit Profile, keeping the
  same username throughout; each state persists (verified in the DB) and each subsequent post
  lands in the matching feed.
- Browser: the same switch cycle from the web ProfileTab, same persistence and feed checks; no
  code path writes `(0,0)` any more.
- A post made while in city C remains visible in C's local feed after the author switches to a
  different city, to GPS elsewhere, or to Anywhere.
- A post made while Anywhere remains in the global feed after the author later picks a city.
- CreatePostScreen has no location UI; posting is content + publish.
- No post payload carries `latitude`, `longitude`, `city`, or `country` at the post level.

## 2. Architecture

### Data (`shared/schema.ts`)
Add nullable `city: varchar("city")` and `country: varchar("country")` to `posts` — the locale
snapshot, set once at creation, never updated. Coordinates are already snapshotted
(`posts.latitude`/`longitude`). `npm run db:push` adds both columns prompt-free (nullable, no
constraint on a populated table).

**Backfill (one-shot, NOT naturally idempotent):** existing posts get
`posts.city/country := author's current city/country`. This is the best available approximation
and reproduces today's visible behavior (the city feed currently matches on exactly those author
values). It must run **once** — if it re-ran on every boot it would wrongly stamp a global
author's legitimately-null posts after that author later picks a city. Mechanism: new
`server/migrations/backfillPostLocationSnapshot.ts` following the existing self-healing startup
pattern (advisory lock; `!process.env.GEOWHISPER_EMBEDDED &&` CLI guard per the esbuild
self-exec gotcha), gated by a new tiny marker table `app_migrations(name varchar primary key,
applied_at timestamp)` — insert `'post_location_snapshot_backfill'` on completion, skip when
present. The marker table is created by the migration itself (`CREATE TABLE IF NOT EXISTS`) and
added to `shared/schema.ts` so future one-shot migrations reuse it.
Known edge, accepted: an author who once had GPS and is now Anywhere has coord-carrying posts
that today appear in the *global* feed (author-based routing) — after this change they route
local (post-based). Consistent with snapshot semantics.

**Null Island cleanup (same one-shot migration, runs BEFORE the snapshot backfill):** accounts
whose coordinates are exactly `(0, 0)` — the web toggle's "off" sentinel — are set to all-null
location (they meant "no location"), and any post whose coordinates are exactly `(0, 0)` has its
coords nulled. Ordering matters: cleaning accounts first means the backfill then correctly stamps
those users' posts as location-less → global. Exact-equality on both fields keeps the cleanup
surgical (no legitimate user sits on the equator at the prime meridian to ~111 m).

### Server routing (`server/storage.ts`, `server/routes.ts`)
- **`createPost` call site** (`POST /api/posts`): also snapshot `city: user.city,
  country: user.country`.
- **`getLocalPosts`:** city branch matches `posts.country/posts.city` (was `users.*`); GPS branch
  drops the author-currently-has-location gate — the now-unused `onlyUsersWithLocation` parameter
  is removed and its call site updated. The post's own non-null coords + `ST_DWithin` remain the
  criteria. Viewer-side inputs (whose feed to build) are unchanged.
- **`getGlobalPosts`:** routes on the **post** having no location —
  `posts.latitude IS NULL AND posts.longitude IS NULL AND posts.city IS NULL AND
  posts.country IS NULL` (was: author has no location). The `onlyUsersWithoutLocation` parameter
  is replaced accordingly.
- **`sanitizePostData`** additionally strips post-level `city`/`country`. Author city/country
  (city-level, already public via `sanitizeUserData`) still flow on the author object; the
  post's snapshot is server-side routing data only — it reveals *where the author was when they
  posted*, which no client needs.

### Mobile (`mobile/src`)
- **`CreatePostScreen.tsx`:** delete the "include location" row, the `Switch`, the
  `includeLocation`/`location`/`gettingLocation` state, the `getCurrentLocation` stub, and the
  body coords in the mutation. The helper text becomes a single static line: "Your post is shared
  based on your profile location — change it any time in Edit Profile."
- **`EditProfileScreen.tsx`:**
  - Init: `user.city` → `{type: 'city', city: user.city, country: user.country}` (country was
    being dropped); GPS → unchanged; **no location → `{type: 'none'}`**, never `null`.
  - `canSave`: a `location` of `{type: 'none'}` is valid.
  - Save: replace the `POST /api/users/location` call with **`PATCH /api/users/me`**, one
    complete payload per selector state:
    | Selector state | Payload |
    |---|---|
    | `gps` | `{ latitude, longitude, city: null, country: null }` |
    | `city` | `{ city, country }` — latitude/longitude **omitted** (keys absent, not null) |
    | `none` | `{ latitude: null, longitude: null, city: null, country: null }` |
    The city payload must omit the coord keys because the PATCH handler fills spoofed
    `CITY_COORDINATES` for the city only when the body carries no coords, and its coord branches
    run *after* the city branch — explicit nulls would clobber the spoof. Omitting keeps the
    server the single authority for city coordinates.
    `PATCH /api/users/me` uses `authenticateUser` (session-token; anonymous users included) and
    already accepts nulls on all four fields — no server change needed for the switch itself.
  - Location is sent only when the selector value actually changed from the initial state (avoid
    rewriting identical values on every unrelated profile edit).

### Web (`client/src/components/profile/ProfileTab.tsx`)
- Replace the location on/off `Switch` and `handleLocationToggle` (the Null Island writer) with
  the same three-state control: **GPS** (existing `requestLocation` hook), **City** (reuse
  `LocationSelectionModal` from onboarding), **Anywhere**. Visual language comes from the
  onboarding location step's existing Café Quotidien cards — re-composition, no new design.
- Saving uses the identical `PATCH /api/users/me` payload table as mobile (city payload omits the
  coordinate keys; Anywhere nulls all four). The `POST /api/users/location` mutation and the
  `{latitude: 0, longitude: 0}` call are removed from ProfileTab.
- Same changed-only rule: the PATCH fires only when the selection differs from the account's
  current state.
- `POST /api/users/location` itself is left in place (it still validates and sets GPS and may
  have other callers) — clients just stop using it for profile location switching.

## 3. Error handling
- PATCH failure on the location step: surface the existing mutation error path (alert), do not
  partially update local user state; the subsequent `/api/users/me` refetch remains the source of
  truth for what persisted.
- Backfill failure at startup: log and continue boot (fail-soft, matching the existing startup
  migrations); the marker is only written on success so the next boot retries.
- `LocationSelector` mid-switch emits `{type: 'none'}` until the new mode has a complete value
  (existing stale-selection guard) — with 'none' now valid, a user who taps Save mid-switch would
  become global. Mitigation: the save button copy is unchanged but the location payload is built
  from the selector's settled value; this is the same affordance web users have and is accepted.

## 4. Testing
- **Server integration** (new `tests/integration/postLocationSnapshot.test.ts`):
  - Create snapshots: a city-user's post row carries their city/country; a GPS-user's carries
    coords and null city; an Anywhere-user's carries all-null.
  - Anchoring: author posts in city C, switches account to city D (or GPS elsewhere, or
    Anywhere) → the post still appears in C's local feed and NOT in D's; a located post stays in
    local feeds after the author goes Anywhere; an all-null post stays in global after the author
    picks a city.
  - Global feed contains exactly the all-null-location posts.
  - No post payload on `/local`, `/global`, `/:id`, or the create response carries `latitude`,
    `longitude`, `city`, or `country`.
  - Backfill: seed pre-migration-style rows, run the migration twice → values correct, second run
    a no-op, marker present. Include `(0,0)` sentinel rows: the account comes out all-null, its
    posts come out all-null (→ global), and a legitimate located account is untouched.
  - Existing suites (postDetails, postLikes, commentsIgnoreFilter) stay green — they pin that the
    routing refactor didn't change visibility/ignore semantics.
- **Mobile Jest** (extend/replace as needed):
  - CreatePostScreen renders no Switch / no location row; publish sends only `{content}`.
  - EditProfileScreen: init maps a no-location user to `{type:'none'}` and a city user includes
    `country`; `canSave` true with 'none'; each selector state produces exactly the payload table
    above (city payload asserted to NOT contain the latitude/longitude keys); unchanged location
    → no PATCH location call.
- **Web:** the client has no component-test infra (established precedent) — verification is
  typecheck + lint + the browser walkthrough in the success criteria, plus the server integration
  tests above, which pin the PATCH payload semantics both clients share.
- **Emulator walkthrough:** the success-criteria scenario end-to-end against the local server,
  with DB verification of the account row and post rows.

## 5. Documentation
- `docs/01_development/06_api_and_websocket.md`: feeds route on the post's location snapshot;
  create snapshots city/country; post payloads carry no location fields of any kind.
- `CLAUDE.md`: `posts` snapshot columns + the one-shot `app_migrations`-gated backfill pattern
  (alongside the existing startup-migration gotchas); mobile section updates.
- `docs/08_security/04_privacy_and_gdpr.md`: post rows store a location snapshot (city-level +
  rounded coords) that outlives account location changes; deleting the post deletes the snapshot;
  never sent to clients.
- `docs/00_overview/04_roadmap.md`: snapshot model shipped on both platforms (incl. the web
  Null Island fix); `POST /api/users/location` retirement logged as follow-up.

## 6. Out of scope (YAGNI)
- Per-post location picker UI (full Option B) — the snapshot model covers the approved use cases
  without new UI.
- Rebuilding the remembered "search again → interests page" detour — interests are already
  editable in Edit Profile.
- Any retroactive re-homing tools ("move my old posts") — delete-and-repost is the model.
- Removing/deprecating `POST /api/users/location` — clients stop using it here; retiring the
  endpoint is a separate cleanup.
