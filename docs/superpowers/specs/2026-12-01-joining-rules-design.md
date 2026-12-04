# Joining Rules (Code, Nearby, or Either) — Design Spec

**Date:** 2026-12-01
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Builds on:** the invite gate (`server/inviteCodes.ts`, web `InviteCard`, mobile `InviteScreen`)
and the 18+ attestation at account creation.
**Followed by:** `2026-12-01-choose-a-server-design.md`, which displays each server's joining
rule on its confirmation card.
**Screens:** design canvas "Choose a server — mobile screens", second row (A–D):
https://claude.ai/artifact/7WGrk4CqkADvayW1VPLY6k

---

## 1. Goal & Context

The project is being open-sourced so that other communities can run their own server. A venue
that runs one — the founder's example is a café — wants visitors to join on the spot without
being handed a code, while still being able to invite people who are not there.

Today a server has exactly two joining behaviours, chosen by the `INVITE_GATE_ENABLED`
environment variable: open to anyone, or invitation code required. This spec replaces that
switch with a **joining rule** the server owner sets in the admin panel.

Founder decisions (2026-12-01):

| Question | Decision |
|---|---|
| Combined mode | **Either**: nearby people need no code; others can join with a code |
| After joining by location | **They stay a member**; location is checked once, at sign-up |
| Where the owner sets it | **Admin panel**, applies immediately |

## 2. The Four Rules

| Rule (`rule` value) | A newcomer may sign up when… |
|---|---|
| `open` | always |
| `code` | they present a valid, unused invitation code (today's gate) |
| `nearby` | their device location is within the venue radius |
| `nearby_or_code` | either of the two above holds |

`open` and `code` are today's behaviours and stay available. There is no "both required" rule
(founder chose "either"; YAGNI).

The 18+ attestation stays mandatory under every rule. Joining rules decide *whether* someone
may create an account; they do not replace any other sign-up check.

## 3. Server

### 3.1 Storage

New table `server_settings` in `shared/schema.ts`:

| Column | Type | Notes |
|---|---|---|
| `key` | text, primary key | `'join_policy'` is the only key in this spec |
| `value` | jsonb, not null | validated by a Zod schema on every read and write |
| `updatedAt` | timestamp, not null | |
| `updatedBy` | uuid, nullable | admin's user id; no foreign key, so erasing an admin never blocks |

It is a new, empty table, so `db:push` creates it without the interactive prompt (see the
`friendships` gotcha in `CLAUDE.md`). A generic key/value table is used because the next spec
stores the server's public name and contact the same way.

`join_policy` value:

```ts
{
  rule: 'open' | 'code' | 'nearby' | 'nearby_or_code',
  venueName: string | null,   // 1–60 chars, shown to newcomers
  latitude: number | null,    // -90..90
  longitude: number | null,   // -180..180
  radiusMeters: number | null // 200..100000
}
```

When `rule` is `nearby` or `nearby_or_code`, `venueName`, `latitude`, `longitude` and
`radiusMeters` are all required. For the other two rules they are optional and ignored.

New column `users.joinedVia` (text, nullable): `'open' | 'code' | 'nearby'`, set at account
creation, null for existing rows. It lets a moderator see that an account was never vetted by
an invitation. It is never in a public or other-user payload: only the admin user listing and
the person's own data export include it (founder decision after review, 2026-12-01).

### 3.2 `server/joinPolicy.ts` (new module)

- `getJoinPolicy(): Promise<JoinPolicy>` — reads the row. **No row → derived from
  `INVITE_GATE_ENABLED`**: `code` when it is truthy, otherwise `open`. So an existing deployment
  behaves exactly as before until an admin saves a rule. A stored row that fails validation
  **fails closed** to `code` and is logged as an error (founder decision after review,
  2026-12-01 — the original text fell back to the environment, which could open sign-up).
- `setJoinPolicy(policy, adminUserId)` — validates and upserts.
- `distanceMeters(a, b)` — haversine, pure, unit-tested. PostGIS is not used: the server must
  keep working on plain Postgres for this check.
- `isNearby(policy, lat, lng): boolean`.
- `evaluateJoin(policy, { inviteCodeValid, joinLat, joinLng }): { allowed: true, via } |
  { allowed: false, reason }` — pure decision function holding the whole rule table, so the
  route stays thin and the matrix is unit-testable.

No caching. Sign-up and the public policy endpoint are low-volume and rate-limited; one indexed
single-row read per request is cheaper than cache invalidation bugs.

`server/index.ts`'s startup line that logs the invite-gate state logs the resolved rule instead.

### 3.3 Public endpoints

- **`GET /api/join/policy`** → `{ rule, venueName, radiusMeters }`. Venue coordinates are **not**
  returned.
- **`POST /api/join/check`** `{ latitude, longitude }` → `{ nearby: boolean }`. Rate-limited with
  a new limiter (10 per minute per IP). When the rule does not involve location it returns
  `{ nearby: false }`. It never returns a distance.
- **`GET /api/invite/required`** (existing, kept for app versions already installed) →
  `{ required: rule !== 'open' }`.
- **`POST /api/invite/validate`** (existing) — "gate off" now means `rule === 'open'`; and under
  `nearby`, where codes are not used, it reports `valid: false`, so installed app versions stop
  at the code screen instead of failing at the last step (founder decision after review).

### 3.4 Sign-up (`POST /api/users/anonymous`)

Two new optional body fields, `joinLatitude` and `joinLongitude`: the device position offered as
proof of being nearby. They are deliberately separate from the profile `latitude` / `longitude` /
`city`, because a person may prove they are at the venue and still choose "anywhere" for their
profile.

- They are used for the check and then discarded. They are never stored, never logged, and not
  copied into the profile location.
- The existing gate block is replaced by `evaluateJoin`:
  - `open` → allowed, `joinedVia = 'open'`.
  - `code` → valid code required, else `403`.
  - `nearby` → coordinates required and within radius, else `403`.
  - `nearby_or_code` → a valid code wins (and is claimed, `joinedVia = 'code'`); otherwise the
    coordinates must be within radius (`joinedVia = 'nearby'`); otherwise `403`.
- `403` bodies carry a machine-readable `code` next to `message` so clients can show the right
  screen: `JOIN_CODE_REQUIRED`, `JOIN_NOT_NEARBY`, `JOIN_NEARBY_OR_CODE_REQUIRED`. The existing
  message text for the code-only case is unchanged, so installed apps keep working.
- An invitation code is claimed only when it is what admitted the user.

### 3.5 Admin endpoints

- `GET /api/admin/join-policy` → the full policy **including** coordinates.
- `PUT /api/admin/join-policy` — `requireAdmin`, `csrfProtection`, `apiLimiter`; Zod-validated;
  writes an admin-log entry `update_join_policy` whose details hold the previous rule, the new
  rule, venue name and radius but **not** the coordinates.

## 4. Web

- `client/src/components/admin/JoiningSettings.tsx` — new "Joining" tab in `pages/admin.tsx`
  after Invites (canvas screen D): rule radio group, venue name, latitude/longitude with a "Use
  where I am now" button (browser geolocation), radius, a preview of what newcomers see, and the
  fixed "location can be faked" note.
- Sign-up: `OnboardingFlow` and `LandingPage` fetch `/api/join/policy` instead of
  `/api/invite/required`. The invite step becomes a join step that renders by rule (canvas
  screen C):
  - `open` → skipped, as today;
  - `code` → today's `InviteCard`, unchanged;
  - `nearby` → the "I'm here" card only;
  - `nearby_or_code` → both cards.
- "Check my location" asks the browser for a position, calls `/api/join/check`, and on success
  keeps the coordinates in the flow's state to send as `joinLatitude` / `joinLongitude`.

## 5. Mobile

- `mobile/src/services/joinApi.ts` — `policy()` (fail-closed like `inviteApi.required()`: an
  error is treated as "a code is required"), `policyCached()`, `checkNearby(lat, lng)`.
- `InviteScreen` renders by rule (canvas screens A and B). It reuses the location permission and
  GPS helper that `LocationSelector` already owns; that helper is extracted to a small shared
  hook rather than duplicated.
- `OnboardingScreen`'s "invite only" eyebrow and note show only for `code`. For the two nearby
  rules the note reads "Join when you are at <venue>, or with a code" / "Join when you are at
  <venue>".
- `LocationScreen` sends the remembered join coordinates with account creation and handles the
  three `403` codes by returning the user to the join step with the matching message.
- The mirrored constants rule applies: any shared runtime value goes in `mobile/src/types/` too.

## 6. Messages

| Situation | Text |
|---|---|
| Too far | "You need to be within {radius} of {venue} to join without a code. Try again when you are there." |
| Permission refused | "The app needs your location once to check you're nearby. Allow it in Settings, or enter a code." |
| No position fix | "Couldn't get your location. Step outside or try again." |
| Nearby-only, no code path | same texts without the code clause |

Radius is shown as metres below 1 km and as kilometres with one decimal above.

## 7. Limits, stated plainly

- **Location can be faked.** Android allows mock locations and a third-party client can send any
  coordinates. The nearby rule is a convenience for real visitors, not access control. The admin
  screen says so, and the self-hosting guide repeats it.
- **The venue's position can be worked out.** The API never returns the coordinates, but the
  check endpoint answers yes/no and the radius is public, so someone determined can recover the
  position to within metres in a few minutes (the rate limit only slows the first hit). That is
  fine for a public venue. **A venue must never be a private address**; the admin screen says
  so (founder decision after review: accept and warn).
- **Precision floor.** The minimum radius is 200 m because phone positions are not reliably
  better; "inside the building" cannot be enforced.
- **No vetting on the nearby path.** coffeeshop.chat's own Terms (Section 2.2) describe
  invitations as its 18+ control, so **the founder's server stays on `code`**. If that ever
  changes, the Terms and Privacy Policy must change first.
- **Old app versions** understand only "code required or not". On a `nearby` server they show
  the code screen, where every code is reported invalid, so they cannot join until updated; on
  `nearby_or_code` they can join with a code.

## 8. Testing

- Unit: `distanceMeters` against known city pairs; `evaluateJoin` over the full rule ×
  input matrix; policy Zod schema (required venue fields per rule, radius bounds); env fallback.
- Integration (`tests/integration/joinPolicy.test.ts`): sign-up under each rule; code claimed
  only when it admitted the user; join coordinates absent from the stored user and from logs;
  `joinedVia` set and never present in client payloads; admin `PUT` validation, CSRF, and
  audit entry without coordinates; `/api/invite/required` compatibility; check-endpoint limiter.
- Mobile Jest: `InviteScreen` per rule, including the too-far and permission-refused states.
- Manual on the emulator (check the installed app version and `devServer.ts` first): each rule
  against a local server, using the emulator's location controls for inside and outside the
  radius.

## 9. Documentation

`docs/01_development/06_api_and_websocket.md` (new endpoints, sign-up fields),
`docs/04_database/02_schema_and_tables.md` (`server_settings`, `users.joinedVia`),
`docs/08_security/` (join coordinates are transient; spoofing limits),
`docs/03_hosting/` (how an owner sets the rule), `docs/01_development/02_repo_structure.md`,
`docs/00_overview/04_roadmap.md`, and `CLAUDE.md` (`INVITE_GATE_ENABLED` becomes the initial
default only).

## 10. Out of Scope

- Requiring both a code and presence.
- Re-checking location after sign-up, or removing people who leave.
- Several venues per server, or opening hours.
- Wi-Fi, Bluetooth or QR-code proof of presence (a QR code at the counter is the natural next
  step if spoofing becomes a real problem).
- Changing coffeeshop.chat's own rule.
