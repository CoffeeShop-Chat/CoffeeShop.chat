# Privacy and GDPR

GeoWhisper is a location-based anonymous chat application. Location data, IP addresses, and user identifiers are personal data under GDPR Article 4(1). This document describes the technical controls that minimise, pseudonymise, or exclude personal data from storage and logs. Cross-reference logging policy details with [Monitoring and Logging](../05_operations/03_monitoring_and_logging.md).

A standalone **Privacy Policy** lives at `client/public/PRIVACY.md` and is rendered at the `/privacy` route (split out from the Terms of Service). It is linked from the profile UI.

---

## 1. IP Address Pseudonymisation

Source: `server/ipPseudonymization.ts`

Raw IP addresses are **never stored or logged**. The `ipPseudonymizationMiddleware` runs as the first middleware after Express's `trust proxy` setting is applied. It:

1. Reads `req.ip` (Express honours the `X-Forwarded-For` header when `trust proxy 1` is set).
2. Normalises the address using `ipaddr.js`:
   - Strips port numbers from both IPv4:port and `[IPv6]:port` formats.
   - Converts IPv6-mapped IPv4 addresses (e.g., `::ffff:192.0.2.1`) to plain IPv4 for consistent hashing.
3. Computes `crypto.createHmac('sha256', IP_HASH_SECRET).update(normalizedIp).digest('hex')` — a 64-character hex string. `IP_HASH_SECRET` is the `IP_HASH_SECRET` environment variable; if unset, a process-local random key is generated at startup (see [Secrets and Access Management](./02_secrets_and_access_management.md)).
4. Attaches the result to `req.hashedIp`. The original `req.ip` is left intact for in-request logic (e.g., rate limiting).
5. Guards against double-hashing: if the input is already a 64-hex-char string it is returned as-is.

The same hashing logic is exposed as `hashWebSocketIp(req: IncomingMessage)` for WebSocket upgrade requests, which arrive before Express middleware runs.

**Compliance basis**: Article 4(5) pseudonymisation; Article 5(1)(c) data minimisation. HMAC-SHA-256 with a secret key is not reversible, and the IPv4 address space is too small to protect an unsalted hash against brute-force — the keyed HMAC closes that gap. The same client always produces the same hash within a key lifetime, which is sufficient for rate-limiting and pattern detection purposes.

**Stored sign-up network (`users.signup_ip_hash`, since 2026-12-16).** For open sign-up, the hashed IP of the sign-up request is kept on the account so an admin can see accounts made from one network and stop a spam wave (`ip_bans`, see [User and Admin Management §13](../07_business_process/02_user_and_admin_management.md)). It is the same keyed HMAC as above — no raw IP is ever stored. It is personal data (pseudonymised, not anonymous): it appears in **no** client payload except the person's own export (`profile.signupIpHash`); whole-row admin queries select every column except it (`userColumnsWithoutNetwork` in `server/storage.ts`), and the admin tools never return it or write it into an audit row. It is deleted with the `users` row. Legitimate interest: preventing abuse of a service without registration. Hashes are only comparable while `IP_HASH_SECRET` stays the same (it is set in production); rotating the secret makes every stored hash and ban unmatchable. Rows created before 2026-12-16 have null.

---

## 2. Location Coordinate Rounding

Source: `server/routes.ts`, `roundCoordinate()`

```typescript
function roundCoordinate(coord: number): number {
  return Math.round(coord * 1000) / 1000;
}
```

All latitude and longitude values are rounded to **0.001° precision** before being written to the database. 0.001° corresponds to approximately 111 metres at the equator. This prevents building-level identification while preserving enough precision for proximity-based matching.

Rounding is applied at every entry point where coordinates are stored:
- Anonymous user creation (`POST /api/users/anonymous`)
- Location update (`POST /api/users/location`)
- Profile update (`PATCH /api/users/:userId`)

City-coordinate lookups (from `CITY_COORDINATES` in `shared/schema.ts`) use pre-rounded values already at city-centre granularity.

**Post location snapshot.** Each row in `posts` stores its own location snapshot — city/country plus the same ~0.001°-rounded coordinates — copied from the author **once at creation** and never updated (it is what the local/global feeds route on). The snapshot deliberately **outlives** later account-location changes: moving your account to a new city or to "Anywhere" leaves your existing posts where they were posted from. It is bounded personal data all the same — it is subject to the same rounding as the live coordinates, it is **never sent to clients** (`sanitizePostData` strips all four snapshot fields — see §3), and it is **deleted when the post is deleted** (including via account erasure, which deletes the user's posts). The legacy `(0,0)` "Null Island" sentinel that older clients wrote for "no location" was cleaned up in the one-shot `backfillPostLocationSnapshot` migration (rows at exactly `(0,0)` are treated as no-location/global); a post is now global because its snapshot has no location, not because of a magic coordinate.

---

## 3. User Data Sanitisation Before Transmission

Source: `server/routes.ts`, `sanitizeUserData()` and `sanitizeCurrentUser()`

Two sanitisation functions control what user data leaves the server.

### `sanitizeUserData(user)` — for other users' profiles

Used when returning another user's information to the client (e.g., in active-users lists, chat participant information). Returns only:

```
id, username, avatarUrl, ageRange, gender, bio, city, country,
lastActive, createdAt, averageRating, ratingCount
```

Explicitly **excluded**: `email`, `replitAuthId`, `firstName`, `lastName`, `profileImageUrl`, `latitude`, `longitude`.

The full GPS coordinates are therefore never sent to other clients, even though rounded values are stored in the database.

### `sanitizeCurrentUser(user)` — for the authenticated user's own data

Used for responses to the authenticated user themselves (e.g., `GET /api/users/me`). Includes rounded coordinates (`latitude`, `longitude`) plus a computed `hasLocation` boolean. Still excludes `email`, `replitAuthId`, `firstName`, `lastName`, `profileImageUrl`, and `passwordHash` (the last is in `userCredentials`, not `users`, but is never returned directly).

---

## 4. Production Logging Policy

The server deliberately avoids logging personally identifiable information in production.

**What is logged in production:**
- HTTP method, path, status code, response time (no response body).
- Security events: event type, user UUID (not username), hashed IP, boolean flags.
- Error messages and status codes (not stack traces, which can contain request data).

**What is excluded from production logs:**
- Response bodies (`capturedJsonResponse` is only appended in `NODE_ENV !== 'production'`, `server/index.ts`).
- Raw IP addresses (always replaced with `req.hashedIp`).
- Coordinates or city names — security events use boolean flags such as `hasLocation: true/false` rather than the actual values (pattern established in `server/routes.ts` with the comment "Privacy-safe logging: Only log boolean flags, never actual coordinates or city names").
- Passwords and tokens — the security logger (`server/logger.ts`) deletes `password` and `token` keys from the metadata object before writing; `sessionId` is additionally masked via `sanitizeSecurityMetadata()`.
- Email addresses — email-send events (verification, magic-link) log a masked address (`maskEmail`, e.g. `m*****n@example.com`) rather than the full address.
- User interest arrays — interest debug logs (`[BACKEND]` prefix) are emitted only in `NODE_ENV === 'development'` and are suppressed in production.
- Full error details — production error handler returns `"Internal Server Error"` for 500s and logs only `req.method`, `req.url`, status, and `err.message`.

Security log files in production (`logs/security.log`, `logs/app.log`) are capped at 10 MB per file with a maximum of 5 rotating files.

> **Deferred:** an immutable / append-only audit log is not yet implemented (Tier 2). Current logs are mutable on disk; tamper-evident logging is future work.

---

## 5. Minimal Data Collection

- Usernames are auto-generated (adjective + noun + number); users never supply a real name during anonymous onboarding.
- Email address is optional and stored only in `userCredentials`, not in the main `users` table.
- Demographics (age range, gender) accept "Prefer not to say" options.
- Location is optional: users may choose city-level selection, GPS, or no location at all.
- `replitAuthId` is stored in `users` for Replit OAuth integration but is never returned to other users.
- **Voice-note audio is peer-to-peer (WebRTC) and never passes through or is stored on the server, nor is it persisted in browser storage.** Audio plays exactly once; there is no replay after a page refresh. The only server-side record is a no-audio outcome marker (a `messages` row with `messageType='voice-note'` and `content` = `accepted`|`declined`|`missed`), which records that a voice exchange occurred but contains no audio bytes and no transcription.

---

## 6. Data Retention and Deletion

| Data type | Retention |
|---|---|
| User profiles | Until account deletion (self-serve via `DELETE /api/users/me`, or admin action) |
| Anonymous sessions | 2-hour expiry; rows persist until cleanup |
| Admin sessions | 24-hour expiry |
| CSRF tokens | 1-hour expiry; cleaned up by `cleanupExpiredCsrfTokens()` |
| Magic link tokens | 15-minute expiry; marked `usedAt` on use |
| Rate limit records | Reset window per key; no long-term retention |
| Chat messages | Persistent (conversation history) |
| User reports / post reports | Retained for moderation audit trail |
| Report evidence snapshots (`reportEvidence`) | Up to 90 days past the parent report's terminal status (or 90 days past capture if the parent report was deleted) — see retention-exception note below |
| Invite requests (`invite_requests`) | 90 days after the decision (`approved` or `denied`), then deleted by an hourly job. `pending` rows stay until an admin decides — see §11 below |
| Sign-up network hash (`users.signup_ip_hash`) | Same as the profile: deleted with the account |
| Signup check (`signup_markers`) | Keyed digest of the existing random cookie for an hour after signup. Expired rows are ignored and swept every minute. Deleting the user removes their row. |
| Open evasion review (`ban_evasion_reviews`) | Link to a specific ban until case resolution, case deletion or source ban deletion. Only moderators see the linked username and ban time. Case history retains the signal category without the matching values. |
| Network bans (`ip_bans`) | Until `expires_at` (1–365 days, set by the admin) or lifted; expired rows are ignored and hold only a hash, a reason and dates |
| Server and security logs | By size, not by date: 5 files × 10 MB (`server/logger.ts`) and 5 × 20 MB of container output per service (`docker-compose.prod.yml`). The Privacy Policy says the same |

---

## 7. Data Subject Rights (Self-Serve)

Two authenticated endpoints let users exercise their GDPR rights without contacting an operator.

### Data export — `GET /api/users/me/export` (Articles 15 & 20)

Requires a valid session. Returns the caller's own data as JSON: profile, account email, interests, posts, comments, **likes given** (`likesGiven` — the posts the caller liked, as `{ postId, createdAt }`; which posts a person liked is their personal data even though it is never shown to anyone else), messages, ratings, and — where the account's linked email matches one — the caller's invite request (`inviteRequest`, null otherwise). The export is scoped to the caller's *own* like rows: it never names another liker. The export **excludes** the password hash and any session/CSRF tokens. This satisfies the right of access (Article 15) and the right to data portability (Article 20).

**Wider since 2026-12-30** (`server/exportExtras.ts`). The file also holds the person's own settings and Bean balance, friends and friend requests, the people they ignore or marked as favourites, their side of each duel with their answers and stats, the Bean ledger, the reports and the support requests they sent, and the devices registered for notifications. Until then it left these out while the help bot said it held "everything". Four rules decide what goes in, and a new block must follow them: explicit columns only; only what the person did or owns, never what another person did about them (no ratings received, no reports about them, no "who ignores me", no moderator notes or reviewer ids: those go through a written request); never a credential (the push token stays out); and never something untrue or something the product keeps from them on purpose, so a friend request the person sent reads `accepted` or `not accepted`, and the file says that it does not tell a declined request from an unanswered one. The Privacy Policy lists the same contents (Beta 1.3.7), and so does the SupportBot answer (`server/seedSupportFaqs.ts`), which also says what the file leaves out. Pinned by `tests/integration/exportExtras.test.ts` and `tests/unit/exportPolicy.test.ts`.

### Email to a registered author when a post is removed

Since 2026-12-27 a linked, **verified** email address has one use besides sign-in and recovery: when a moderator removes the person's post, they are told by email (`server/postRemovalEmail.ts`). The message is plain text and holds the posting time and, for a report, the report form's reason labels. It never holds the post's words, the username, the reporter or free text from a report, because it passes through the mail provider (Resend) and stays in an inbox. An unverified address is never written to: it may belong to somebody else. The public Privacy Policy names this use next to "Login and recovery" (Beta 1.3.6, published 2026-12-29 for 2027-01-01; the version it replaced is archived as `PRIVACY-beta-1.3.5_2027-01-01.md`). A self-hosted server's own policy should say the same before its users rely on it. Pinned by `tests/unit/postRemovalEmail.test.ts` and `tests/integration/postRemovalEmail.test.ts`.

### Account erasure — `DELETE /api/users/me` (Article 17)

Requires a valid session **and** a CSRF token. Permanently deletes the caller's account and associated data by reusing the transactional `deleteUserCompletely` routine, then clears the session. This fulfils the right to erasure ("right to be forgotten", Article 17).

**Erasure keeps other people's counters honest.** `post_likes.user_id` and `post_comments.user_id` are `ON DELETE CASCADE`, and a cascade runs no application code — so simply deleting the user would drop their likes/comments from *other people's* posts while `posts.like_count` / `posts.comment_count` stayed put, leaving a permanent, compounding over-count on content the erased user did not even own. `deleteUserCompletely` therefore decrements the affected posts and deletes those rows explicitly, inside the same transaction, before deleting the user (the same belt-and-suspenders rule this routine already applies to the PII rows: never let an FK cascade do bookkeeping). Pinned by `tests/integration/gdpr.test.ts`.

**Erasing a staff account keeps their moderation in force.** Bans a moderator issued, their admin action log and staff alerts about them are records about *other* people and about oversight. `deleteUserCompletely` keeps those rows and only clears the link to the deleted person (`banned_users.banned_by`, `admin_action_logs.admin_id`, `staff_alerts.moderator_id` are nullable, `ON DELETE SET NULL`, and the routine clears them explicitly). Until 2026-12-22 it deleted them, so erasing a moderator silently unbanned every member they had banned. The person's *own* ban record is still deleted with their account. Pinned by `tests/integration/staffDeletionKeepsRecords.test.ts`.

**Where people find them.** On the web: Profile → Settings → **Export my data** (downloads `coffeeshop-data-<username>-<date>.json`) and **Delete my account** (a confirm dialog, then sign-out). In the app: Settings → Privacy → **Export my data** (`mobile/src/services/dataExport.ts`, since 2026-12-30; before that the app had none, and an account made in the app with no email cannot sign in on the website to reach the button). iOS hands the file to the share sheet. Android writes it to the phone's Downloads folder, because React Native's share sheet cannot carry a file there; on Android 10 and older, where that write is refused, a small export is shared as text. Until 2026-12-16 the web app had neither button although the Terms and Privacy Policy pointed to them (found in a pre-launch walkthrough). Sign-out on an account with no verified email now warns first, because an anonymous account cannot be reached again after signing out. **Since 2026-12-27, "Sign out anyway" on an account with no email also deletes it** (web Profile and the app's Settings, through `DELETE /api/users/me?onlyIfAnonymous=1`). Before that the profile stayed on the server, visible to others, with nobody able to sign in to it (found on production 2026-12-26). Three guards keep this from deleting an account someone could still use: the clients delete only when the server has said there is no email (`signOutDeletesAccount`; an unknown answer means a plain sign-out), the server refuses with `409 HAS_EMAIL` when a credential row exists, and an account with an unverified email is only signed out. `POST /api/logout` itself never deletes anything, because the clients also call it without the person asking (an expired session, a closed socket). App versions before this change still leave the profile behind on sign-out. Pinned by `tests/integration/signOutForgetsAnonymous.test.ts`, `tests/unit/restrictionWording.test.ts` and `mobile/src/screens/main/SettingsScreen.signOut.test.tsx`.

Both operations are scoped to the authenticated caller only (the user ID comes from the session, not from a request parameter), so a user can only export or erase their own account.

**Post evidence.** A reported post has a separate snapshot of its text, author ID, post ID and creation time. The report remains reviewable after post or author deletion. Deleting the reporter removes the report. The hourly job retains evidence while pending and purges it 90 days after review or dismissal, or 90 days after capture when orphaned.

**Retention exception — report evidence snapshots.** Account erasure is not absolute: when a
conversation report has been filed (`contextType: 'conversation'`), the captured transcript
snapshot in `reportEvidence` (message excerpts, sender id, timestamps — see
`docs/08_security/05_content_moderation.md` §1) is deliberately **not** deleted by
`deleteUserCompletely`, and survives even if the reported user erases their account. This is a
narrow, documented exception under GDPR Article 17(3)(b)/(e) — retention is necessary for
establishing/exercising legal claims and legitimate interests in investigating abuse reports —
scoped to the evidence rows only (the report's own metadata is not exempt and is deleted along
with the reporter's/reported user's account via cascade). Evidence is purged automatically no
later than 90 days after the report reaches a terminal status, or 90 days after capture if the
parent report itself was already deleted.

---

## 8. Ghost Mode (Pro Tier)

Source: `server/routes.ts` (`POST /api/users/me/ghost-mode`), `server/entitlements.ts`

Ghost Mode is a Pro-tier feature that hides the user from the active-users list and discovery results. It is user-controlled and stored as a boolean `ghostMode` column on `users`.

**Consent model**: Ghost Mode is opt-in and can only be activated by the user themselves. Any Pro user can enable it at any time and disable it at any time (disabling requires no Pro check). When a Pro subscription is revoked by an admin the server automatically clears `ghostMode=false`.

**Anti-stalking invariants** — five properties are enforced server-side, regardless of the viewer's tier:

1. **Never bypasses block/ignore** — a ghost user is still subject to the existing block and ignore checks; ignored parties cannot contact them and vice versa.
2. **No asymmetric surveillance** — a ghost viewer gains no extra visibility of other users; being invisible does not grant any broader read access to the discovery feed.
3. **Contact reveals you** — initiating a chat or responding to a message makes the ghost user visible to that specific conversation partner in the usual way; Ghost Mode only suppresses passive discovery.
4. **Standard anti-harassment limits apply** — rate limiting, report flows, and ban enforcement are unaffected by Ghost Mode on either side.
5. **No precise location ever** — precise GPS coordinates are never returned to any client for any user; Ghost Mode adds no new location-exposure path.

### Friends — anti-stalking

Source: `server/friendRoutes.ts` (`sanitizeFriendUser`, `registerFriendRoutes`), `server/storage.ts` (`ignoreUser`)

The Friends graph (a mutual-consent relationship — see `docs/01_development/06_api_and_websocket.md` → "Friends") is built to **preserve the anti-stalking invariants above**, not weaken them:

1. **Mutual consent only** — there is no one-way "follow". A friendship requires an explicit request **and** an explicit accept; either side can remove it at any time (`DELETE /api/friends/:userId`).
2. **Anonymous accounts: allowed, with a small cap** (changed 2026-12-16; it used to be registered-only on both ends). Everyone joins anonymous, so registered-only meant nobody could add a friend until they linked an email. An anonymous account may now have at most `ANON_FRIENDS_CAP` (20) friends. The trade-off: the graph can now link anonymous identities, but only with each one's explicit accept, never with location or presence (point 4), and a block still breaks it (point 3).
3. **Never bypasses block/ignore** (preserves invariant 1) — ignoring a user **breaks** any existing friendship (`ignoreUser` deletes it), and a new request is refused whenever an ignore exists in **either direction** (`403`). Friendship grants no contact path around a block.
4. **No location, distance, or presence in friend payloads** (preserves invariant 5) — `sanitizeFriendUser` strips latitude/longitude **and** `lastActive`; friend lists and requests expose only profile fields + `isPro`, never online/last-seen state or any distance. Being someone's friend reveals no location and no presence.
5. **A "no" holds** (changed 2027-01-02) — whoever declined or removed the other last is the only one who can send the next request, and neither ignoring nor the removal endpoint gets around it. The other person is not notified, but their `Add friend` is greyed out with the reason, so they can tell. Until then a repeat was a silent no-op. The `declined` or `removed` row is kept until the two are friends again or either account is deleted; the Privacy Policy, Section 6, says so.
6. **Rate-limited and capped** (preserves invariant 4 — standard anti-harassment limits) — `friendRequestLimiter` caps requests at 30/hr, and `FRIENDS_CAP = 500` bounds the graph size per user.

The graph carries no asymmetric read access (invariant 2 holds): a friend sees only the same sanitized profile any registered user would, plus the ability to DM.

---

## 9. Location Distance Grid-Snapping

Source: `server/locationPrivacy.ts`, `snapCoord()`

Returning precise computed distances between two users enables trilateration attacks: an adversary at known positions can resolve another user's coordinates to within a few metres by querying the distance from multiple vantage points, even when raw coordinates are withheld (USENIX Security 2024 / KU Leuven). Rounding stored coordinates to 0.001° (≈ 111 m) is insufficient on its own because returned distances can still discriminate sub-metre differences.

To close this gap, **discovery distances returned to clients are quantized to a ~1.1 km grid** before transmission:

```typescript
const GRID_CELL_DEG = 0.01; // ≈ 1.11 km at equator
export function snapCoord(coord: number): number {
  return Math.round(coord / GRID_CELL_DEG) * GRID_CELL_DEG;
}
```

**Since 2026-12-25 clients do not get the snapped distance either**, only one of four broad ranges (`distanceBand()`: under 10, 10-50, 50-100, over 100 km), and the list order does not depend on it. With a 0.1 km figure on the grid, someone who faked their position from several places could still find a person's neighbourhood. A range edge still reveals something, so this makes locating someone much slower, not impossible. The limit of 10 location changes an hour helps too.

In a quiet area a profile can be listed to people anywhere for up to 24 hours after its last activity (`server/aroundDiscovery.ts`). Those rows never carry `lastActive`, and every other payload about another person carries it only while they are online now (last five minutes) and show their status (`server/lastActive.ts#visibleLastActive`). The Privacy Policy says so.

The `ST_DWithin` PostGIS radius filter used for proximity queries remains precise server-side (no loss of recall). Only the distance values included in API responses are snapped — the stored coordinates themselves are not affected. This prevents a client from accumulating fine-grained position fixes through repeated distance measurements.

---

## 10. Beans Economy — Anti-Abuse Model

Source: `server/beanLedger.ts`, `server/beanEarning.ts`, `server/attestation.ts`

Beans are a virtual currency earned through gameplay and redeemable for Pro time (`POST /api/me/pro/redeem`). Because Beans have real monetary value (they unlock a paid feature), the earning path is hardened against farming and multi-account abuse.

### Earning rules

| Rule | Value |
|---|---|
| Earning trigger | Duel finalisation only — no other earn path in Phase 2a |
| Attempt reward | 25 centibeans (cb) per qualifying attempt |
| Win reward | 100 cb in addition to the attempt reward |
| Unit conversion | 100 cb = 1 Bean |
| Rolling earn cap | 50 Beans (5 000 cb) per 24-hour window per user |
| Human-duel gate | Beans are **never** awarded for bot duels (`duel.opponentIsBot === true`) |
| Attestation gate | Beans are only awarded when the participant row carries `earnAttested = true` (set when a valid `x-attestation-token` header is presented on `POST /api/duels/:id/answer`) |

### Attestation

`server/attestation.ts` exposes a single `AttestationVerifier` seam. Phase 2a shipped a fail-closed stub. `initAttestation()` now installs a `CompositeAttestationVerifier` that routes `verify()` by platform: Android → Play Integrity (Phase 2b), iOS → App Attest (Phase 2c). The earning and capping logic in `server/beanEarning.ts` is unchanged across phases — only the attestation backend is swapped.

### Ledger idempotency

`server/beanLedger.ts#applyBeanDelta(userId, delta, refType, refId, reason, tx)` writes an append-only `bean_transactions` row and updates `users.beanBalance` atomically under a `SELECT ... FOR UPDATE` row lock. A `UNIQUE(refType, refId, reason, userId)` constraint on `bean_transactions` ensures duplicate calls (e.g., retried webhooks or double-submits) are silently no-ops rather than double-credits or double-debits.

The `users` table has a `bean_balance >= 0` CHECK constraint. Any debit that would push the balance negative is rejected at the DB level, making a `402 Insufficient Beans` response from `POST /api/me/pro/redeem` the expected early-exit path rather than a hard constraint violation in normal operation.

### Android Play Integrity (Phase 2b)

`server/playIntegrityVerifier.ts#PlayIntegrityVerifier` verifies each Android attestation token against the following policy (all conditions must hold):

| Condition | Value required |
|---|---|
| `appIntegrity.appRecognitionVerdict` | `PLAY_RECOGNIZED` |
| `deviceIntegrity.deviceRecognitionVerdict` | includes `MEETS_DEVICE_INTEGRITY` |
| `requestDetails.requestPackageName` | matches `ANDROID_PACKAGE_NAME` env var |
| `requestDetails.nonce` | equals `attestationNonce(userId, duelId)` |
| `requestDetails.timestampMillis` | within ±5 minutes of server time |

The `PLAY_RECOGNIZED` + `MEETS_DEVICE_INTEGRITY` combination rejects emulators, rooted devices, and side-loaded builds. A decode error (network, malformed token, revoked credential) is treated as a failure — the verifier **fails closed**.

**Nonce binding** — `attestationNonce(userId, duelId) = base64url(SHA-256("<userId>:<duelId>"))` is computed in `server/duelRoutes.ts` at answer-submit time. This ties each token irrevocably to one `(user, duel)` pair, preventing a valid token obtained for one duel from being replayed against another. The binding is additionally replay-safe at the economy layer because Bean earning uses `applyBeanDelta`'s `UNIQUE(refType, refId, reason, userId)` constraint — a duplicated call is a silent no-op rather than a double-credit.

**Fail-closed posture** — unconfigured (env vars absent), an unwired platform, invalid verdict, or any decode error → `verifier.verify()` returns `false` → `earnAttested` is not set → no Beans awarded. The stub active when no platform is configured also fails closed in production (`StubAttestationVerifier` returns `false` when `NODE_ENV === 'production'`).

### iOS App Attest — attestation integrity (Phase 2c, server)

`server/appAttestVerifier.ts#AppAttestVerifier` (assertion policy) and `server/appleAppAttest.ts` (live-Apple glue, via the `node-app-attest` library plus an in-house assertion verify) implement the iOS branch of the composite seam.

- **One-time challenge** — `POST /api/attestation/ios/challenge` issues a random, single-use, 5-minute, user-bound challenge (`app_attest_challenges` table) consumed atomically at registration; prevents replaying a captured registration.
- **Attestation registration** — `POST /api/attestation/ios/register` verifies the App Attest attestation: the certificate chain to Apple's App Attest root CA, the nonce derived from the challenge, the RP-ID (`SHA-256(<TeamID>.<bundleId>)`), and `keyId == SHA-256(leaf public key)`. The attested public key is stored against the user (`app_attest_keys`).
- **Key→user binding** — a `keyId` is owned by exactly one user; a registration attempt for a key owned by another user is rejected `409`. At assertion time a key whose stored `userId` ≠ the answering user fails closed (a key cannot move users).
- **Per-assertion signature** — each duel answer's assertion is an ECDSA signature over `SHA-256(nonce)` (`nonce = base64url(SHA-256("<userId>:<duelId>"))`), verified against the stored device public key. A bad signature or App-ID mismatch fails closed.
- **signCount rollback rejection** — the assertion's signCount must strictly advance the stored value; a non-monotonic counter (the canonical cloned-key signal) is rejected. The check is replay-safe at the economy layer for the same reason as Android (idempotent `applyBeanDelta`).
- **Fail-closed + no PII** — any decode/crypto/store error returns `false` (earns 0, never 500s the answer submit). `APP_ATTEST_ALLOW_DEVELOPMENT` accepts dev/TestFlight attestations but is forced off in production. No secrets, key material, or PII are logged.

### Non-transferability rationale

Beans are intentionally **non-transferable**. Gifting an earnable-and-purchasable currency would:

1. **Defeat the earning cap** — a network of controlled accounts could pool earnings and funnel them to one account, negating the 50-Bean/24 h limit.
2. **Create a cash-out channel** — purchasable Beans transferred to other users constitute a payment instrument, which triggers money-transmitter and AML obligations. Keeping Beans account-bound avoids this classification.

Gift Pro (giving a Pro subscription to another user) is deferred pending the above analysis being proven out in production (see Roadmap).

### No payments

Beans are earn-only and never sold, and the project takes no revenue, so there is **no payment processor, no payment data and no purchase endpoint** (the SSLCommerz flow was removed 2026-11-29). The only way a balance rises is the attestation-gated duel earn hook above.


---

## 11. Invite Requests — Requester PII and Deletion

Source: `shared/schema.ts` (`invite_requests` table), `server/inviteRequests.ts`, `server/adminRoutes.ts`

The self-serve `POST /api/invite/request` endpoint (see [Security Baseline](./01_security_baseline.md) → "Invite-request enumeration resistance") writes one row per submission holding an email address — often belonging to a person who has **no account yet**, so it sits outside the normal user-erasure flow (`DELETE /api/users/me`) entirely.

- **Minimal collection**: `email` (unique, lowercased) and an optional free-text `message` (≤500 chars, same `sanitizeText` sanitation as other user-supplied text). No IP address is stored on the row — the rate limiter's in-memory bucket is the only IP-adjacent state, and it is not persisted.
- **No PII in audit logs**: the admin `approve`/`deny`/`delete` actions are logged via `storage.logAdminAction`, but the requester's email is deliberately **excluded** from the logged `details` — so deleting the `invite_requests` row (see next point) is a real erasure, not one that leaves the email recoverable from the audit trail.
- **Erasure**: `DELETE /api/admin/invite-requests/:id` (admin-only, audit-logged) permanently removes the row, which also frees that email address for a fresh re-application. There is no self-serve erasure path for a requester who never created an account (they have no session to authenticate a `DELETE /api/users/me`-style request) — an erasure request from a non-applicant should be handled manually by the operator via this endpoint. Account deletion (`DELETE /api/users/me` → `storage.deleteUserCompletely`) also erases any `invite_requests` row matching the deleted account's linked email (case-insensitive; the email is read from `user_credentials`, where the app keeps it, as well as `users.email` — before 2026-12-16 only `users.email` was checked, which the app never fills, so the row was left behind), so a requester who later registers and deletes their account isn't left behind in the invite queue; requesters who never registered are covered by the automatic deletion below.
- **Automatic deletion** (since 2027-01-02): `purgeDecidedInviteRequests()` deletes `approved` and `denied` rows 90 days after `reviewed_at`. `startInviteRequestCleanup()` runs it at startup and then every hour, and logs only the number of rows. The Privacy Policy, Section 6, states the same 90 days; `tests/unit/legalReferences.test.ts` fails if the two differ.
- **Undecided rows**: `pending` rows are never deleted automatically, so decide on them in reasonable time. Deny what you will not approve — the 90 days start then. See [Runbooks](../05_operations/02_runbooks.md) → "Review the Invite Request Queue".
- **Invitation codes**: deleting a request does not revoke its code. The `invite_codes` row stays, with the account that used it, but it no longer shows who asked for it.

---

## 12. Breach Notification

Under GDPR Article 33, any breach affecting user location data or private messages must be reported to the supervisory authority within 72 hours of discovery. Affected users must be notified if there is a high risk to their rights and freedoms (Article 34). Contact security@coffeeshop.chat to initiate the incident response process.

## 13. Joining by Location

When a server's joining rule is `nearby` or `nearby_or_code`, a newcomer may offer their device position (`joinLatitude` / `joinLongitude`) as proof of being at the venue. That position is compared with the venue radius in memory and discarded: it is not written to the database, not logged, and not used as the profile location (which the user still chooses separately and which is stored rounded to 0.001°). The server records only *that* the account joined by location (`users.joined_via = 'nearby'`). The person's own data export (`GET /api/users/me/export`) includes it as `profile.joinedVia`; it appears in no other client payload besides the admin user listing.

**Venue position.** The venue's coordinates are never returned by the public API, but the yes/no nearby check plus the public radius lets someone determined recover the position to within metres in a few minutes. This is acceptable for a public venue and is why a venue must never be a private address.

Limits: a device position can be faked, so this is a convenience for real visitors, not access control. A server whose published Terms treat invitations as its age control must keep the `code` rule, or change its Terms and Privacy Policy first. coffeeshop.chat's Terms no longer do: section 1 (Beta 1.4) asks for an 18+ confirmation and says that joining may be limited.

## Age and child-safety reviews

Safety checks run locally. A flagged submission, including one withheld from publication, may be stored in the restricted evidence viewer with recent text from the same conversation. The check looks back at most 30 minutes and four messages. Evidence and account holds use the existing report retention and audit mechanisms. A safety pause preserves access to data export, CSRF, deletion and logout through an existing session. See [Content moderation](05_content_moderation.md).

[Local model observation](../06_analytics/03_moderation_observation.md) is optional and uses existing report text after an explicit human assessment. Evidence may contain identifying text even with speaker aliases. Keep the local service offline with prompt logging disabled. Only super admins receive aggregate results. Comparison rows reference a report, contain labels and processing metadata, and expire after 30 days. Report deletion removes linked comparison rows. This feature does not extend evidence retention.

## Inbox and check-in preferences

The export includes the caller's own inbox setting and prompt dismissals. Both tables cascade on account deletion. A dismissal stores the pair of accounts, the time of the choice and the time of the last message covered. Expired rows are purged hourly. Delivery records contain a case or date key and delivery times. They are removed after 30 days, except for keys still needed to avoid repeated alerts for open cases. Staff emails contain only counts and a link. See [content moderation](05_content_moderation.md) for local summary limits.

## Personal Data Protection Act, 2026: what the Privacy Policy must say

Keep these in the policy when editing it. Source: the gazetted Bangla text (Act No. 63 of 2026, 10 April 2026); an engineering reading, not legal advice.

| Act | Requirement | Where |
|---|---|---|
| s. 15(2)(a)–(b) | Categories of data, how they are collected, and why | Policy §1 |
| s. 15(2)(c) | Categories that could harm someone | Policy §1, "Information that needs extra care" |
| s. 15(2)(d)–(e) | How to use the rights, and how to complain to the National Data Management Authority | Policy §7 |
| s. 15(2)(f) | Transfers to other places | Policy §§3–4 |
| s. 15(2)(g) | The data fiduciary's identity and an easy way to reach them | Policy header |
| ss. 11–13 | Access with recipients, correction, withdrawal, objection, erasure | Policy §7 |

## Third parties the clients contact

**Google Analytics retention.** The policy (§6) states the periods set in the CoffeeShop property (Admin → Data retention; read on 2026-12-27): event data 2 months, user data 14 months, restarted by each visit. Changing them there means changing the policy too.

With the sign-up check switched on, the browser (or the app's web view) loads Cloudflare Turnstile when the last sign-up button is pressed, and at no other time. Cloudflare then sees the visitor's IP address and browser signals directly; our server sends it only the token. Named in the policy, §§1 and 3.

Web fonts are served from our own origin (`client/src/fonts.css`; pinned by `tests/unit/selfHostedFonts.test.ts`). Avatars go through `/api/avatars/*`, so DiceBear sees our server and not the person; the mobile preview did not until 2026-12-26, and older app versions still contact DiceBear directly. The text sent to DiceBear holds the account ID with the age range and gender, or the username for a preview.
