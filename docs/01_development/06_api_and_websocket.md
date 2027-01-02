# API and WebSocket Reference

All REST endpoints are mounted under `/api`. The WebSocket endpoint is `/ws`. Both are served from the same Express process on port 5000.

**Authentication**: Most endpoints require a valid `sessionToken` httpOnly cookie. Anonymous user creation (`POST /api/users/anonymous`) and the email auth login endpoints are the only publicly accessible state-changing routes. Requests with `credentials: "include"` (or the equivalent in React Native) automatically attach the cookie.

**CSRF protection**: State-changing requests (POST/PUT/PATCH/DELETE) that require authentication also require an `X-CSRF-Token` header. Obtain a token from `GET /api/csrf-token` after logging in. The web client handles this automatically via `queryClient.ts`; the mobile app does so via its own `apiClient.ts`.

**Rate limiting**: All endpoints pass through `apiLimiter` at minimum. Sensitive operations (login, magic link, password reset, rating, reporting) have tighter per-route limiters defined in `server/security.ts`.

---

## REST Endpoints

### Auth / Users

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/users/anonymous` | Create an anonymous user and session. No auth required. Returns user + sets `sessionToken` cookie. A signup pause returns `503`, code `SIGNUP_BUSY` and `Retry-After: 60`. The per-address hourly limit returns `429` with JSON `{ code: "SIGNUP_NETWORK_LIMIT", message }` (plain text before 2026-12-23); the per-browser allowance keeps its plain-text `429`. The web app (`client/src/pages/home.tsx`) and the Android app (`mobile/src/screens/onboarding/LocationScreen.tsx`) keep the person's answers on both and retry. |
| `GET` | `/api/signup/status` | Public, no session. Returns `{ full: boolean }` with `Cache-Control: no-store`: `true` at the active-account limit or while an automatic pause holds. Never a count or a reason. Polled every 30 s by the web and Android sign-up steps for the early notice. Does not reflect the proxy's manual pause file. |
| `GET` | `/api/signup/check` | Public. `{ siteKey: string \| null }`, `no-store`. `null` = this server asks for no human check. `503 HUMAN_CHECK_UNAVAILABLE` when its Turnstile keys are unusable |
| `GET` | `/human-check?theme=light\|dark` | Public HTML page for the apps' web view: runs Turnstile and posts `{type:'token', token}` or `{type:'error'}` to `ReactNativeWebView`. `404` when the check is off |
| `GET` | `/api/users/me` | Get the current authenticated user (with interests). |
| `PATCH` | `/api/users/me` | Update own profile fields (username, location, age, gender, bio). CSRF required. Also the profile **location switcher** — the three-state (GPS / City / Anywhere) payload table is documented in [Feed / Posts](#feed--posts--comments) below. |
| `PUT` | `/api/users/profile` | Full profile update including interests. CSRF required. `ageRange`/`gender` are enum-validated against `AGE_RANGES`/`GENDERS` (non-enum → `400`, mirroring `PATCH /api/users/me`); an explicit empty/null still clears the field. |
| `POST` | `/api/users/location` | Update own GPS coordinates. CSRF required. No longer used by the profile location switcher (that goes through `PATCH /api/users/me`). |

**Location change limit** (both `POST /api/users/location` and `PATCH /api/users/me`): at most 10 real location changes an hour per account → `429`. Re-sending the same place or a move under 1 km does not count. **First-day rules**: for the first `NEW_ACCOUNT_HOURS` (24) an account cannot put a link in its bio (sign-up, `PUT /api/users/profile`, `PATCH /api/users/me`) → `400 "Links are available after your first day."`. **Sign-up** also stores the hashed sign-up IP (`users.signup_ip_hash`, in no payload but the own data export) and refuses a network banned by an admin with a generic `403 "We can't create an account right now. Please try again later."`. See [Security Baseline §2](../08_security/01_security_baseline.md).
| `GET` | `/api/users/:id` | Get a user by ID (sanitized — no email or exact coordinates). Includes trivia-badge fields: `badges` (full array of active badge interest keys, primary first), `primaryBadge`, `badgeCount` — see [Trivia Badges](#trivia-badges) below. |
| `GET` | `/api/users/:id/interests` | Get a user's interests array. |
| `GET` | `/api/users/me/export` | GDPR data export. Returns the caller's own data as a downloadable JSON file: profile and settings, account email, interests, posts, comments, likes given, messages, ratings given, friends, ignores, favourites, duels (own side), Bean ledger, reports and support requests sent, notification devices (no push token) and any invitation request. Nothing another person did about the caller. Used by the web Profile and, since 2026-12-29, the app's Settings. |
| `DELETE` | `/api/users/me` | GDPR account erasure. Permanently deletes the caller's own account and its content, then clears the session; a copy of reported material is kept for safety review (Privacy Policy, section 6), so the reply says "Account deleted. Your profile and your content have been removed." and not "all data". CSRF required. With `?onlyIfAnonymous=1` it deletes only an account that has no email linked and otherwise answers `409` with `code: "HAS_EMAIL"` and changes nothing: the clients send this from "Sign out anyway" on an account with no email (2026-12-27), so a client that is wrong about the account never deletes one that could be signed back in to. |
| `POST` | `/api/logout` | Invalidate session and clear cookie. |
| `GET` | `/api/support` | Return the SupportBot ID and the active FAQ questions and answers for the signed-in user. |
| `GET` | `/api/csrf-token` | Get a CSRF token for the authenticated session. |

**Interests are de-duplicated on every write.** Both `POST /api/users/anonymous` and `PUT /api/users/profile` de-duplicate the submitted `interests` array (case-preserving, first-occurrence order via `Array.from(new Set(...))`) *before* the 10-interest cap check and before persisting/echoing it back — so a client resubmitting the same interest twice is never wrongly rejected as over-cap, and no response ever contains a repeated entry (a duplicate previously reached the client in the `POST /api/users/anonymous` response body, surfacing as a React duplicate-key warning on interest chips and inflating `matchPercentage` past 100 — see the next note). `storage.setUserInterests`/`updateUserInterests` already de-duplicated before insert, but the raw (undeduplicated) array was still being echoed straight back in the signup response.

### Email authentication

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/users/email-credential` | Check if current user has an email linked and its verification status. |
| `POST` | `/api/users/link-email` | Link an email (+ optional password or magic-link method) to an anonymous account. CSRF required. |
| `POST` | `/api/users/resend-verification` | Resend the email verification link. CSRF required. |
| `GET` | `/api/users/verify-email/:token` | Verify an email address using the token from the verification email. |
| `POST` | `/api/auth/login` | Email + password login. Sets `sessionToken` cookie. No CSRF required. |
| `POST` | `/api/auth/magic-link` | Request a magic-link email. Anti-enumeration: always returns success. |
| `GET` | `/api/auth/magic-link/:token` | Authenticate with a magic-link token. Sets cookie. |
| `POST` | `/api/auth/password-reset` | Request a password reset email. Anti-enumeration. |
| `POST` | `/api/auth/password-reset/:token` | Set a new password using the reset token. |

### Invite gate (closed beta)

These endpoints are **public** (no session required) and support the closed-beta flow controlled by the server's **joining rule** (set in the admin panel's Joining tab, which calls `PUT /api/admin/join-policy` — the endpoint remains for scripting; `INVITE_GATE_ENABLED` is only the initial default until a rule is saved).

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/join/policy` | Returns `{ rule, venueName, radiusMeters }`. `rule` is `open` \| `code` \| `nearby` \| `nearby_or_code` (`shared/schema.ts#JOIN_RULES`). Venue coordinates are never returned, and `venueName` / `radiusMeters` are `null` unless the rule uses location (`nearby`, `nearby_or_code`). With no rule saved by an admin, `rule` is `code` when `INVITE_GATE_ENABLED` is truthy and `open` otherwise. A `500` means the rule could not be read from the database. **A client must not guess a rule when this read fails:** the web sign-up tries three times, then shows a "couldn't load" message with a Try again button (`client/src/hooks/useJoinPolicy.ts`), never the invitation form. The rule is enforced at `POST /api/users/anonymous` regardless. |
| `POST` | `/api/join/check` | Body: `{ latitude, longitude }`. Returns `{ nearby: boolean }` — yes/no only, never a distance. Rate-limited (10/min/IP). Coordinates are not stored or logged. UX pre-check only; sign-up re-checks. |
| `GET` | `/api/invite/required` | **Compatibility** for app versions that predate joining rules. Returns `{ required: boolean }` — `true` for every rule except `open`. New clients use `/api/join/policy`. |
| `POST` | `/api/invite/validate` | Body: `{ code: string }`. Returns `{ valid: boolean }`; always `valid: true` under `open`, always `valid: false` under `nearby` (old apps stop at the code screen), otherwise whether the code is valid. Rate-limited. UX pre-check only — does **not** consume the code. |
| `POST` | `/api/invite/request` | Self-serve "request an invitation" form, public (no auth). Body (`shared/schema.ts#requestInviteSchema`): `{ email: string (valid, ≤255), message?: string (≤500), ageAttested: true }`. **Always** returns `200 { message: "Thanks — if your request is approved you'll receive an invitation by email." }` for any well-formed submission, whether or not a row was written — a duplicate email is a silent no-op with the identical response (anti-enumeration; no signal about whether an email was seen before). Malformed body → `400`. Rate-limited by `inviteRequestLimiter` (3/hour/IP, `skipFailedRequests: true` — any 4xx/5xx response is excused, so only generic-200 submissions consume the budget). When the joining rule does not use invitation codes (`open` or `nearby`), the identical generic `200` is returned but **nothing is stored** — there is nothing to request, so the endpoint must not be a dormant email-collection surface. No email is ever sent at submission time — only an admin approval triggers one. |

**Admin invite-request review queue** (`server/adminRoutes.ts`; all `requireAdmin` + `apiLimiter`, mutating ones also `csrfProtection`)

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/invite-requests?status=pending\|approved\|denied` | List requests by status (default `pending`), newest first, capped at the 200 newest rows per status. Each row is joined with its minted code (formatted `XXXX-XXXX`) where present, plus `codeStatus` (`unused` \| `used` \| `revoked` \| `null`) so the operator can see whether a code is still safe to hand out on the manual-delivery path. |
| `POST` | `/api/admin/invite-requests/:id/approve` | Only from `pending` (else `409`); `404` on an unknown/malformed id. In one transaction: mints a single-use code via the existing `mintCodes`-equivalent path with label `invite-request` (no PII in the label), links it to the request, sets `status='approved'` + `reviewedAt`. After commit, if `isEmailConfigured()`, sends the code via `sendInviteCodeEmail` (fail-soft — a send failure does **not** roll back the approval). Returns `{ status: 'approved', code: 'XXXX-XXXX', emailSent: boolean }`; `emailSent: false` means the admin panel shows the code for manual delivery. |
| `POST` | `/api/admin/invite-requests/:id/deny` | Only from `pending` (else `409`); `404` on unknown/malformed id. Sets `status='denied'` + `reviewedAt`. No email is sent on denial (silent, consistent with the generic public response). |
| `DELETE` | `/api/admin/invite-requests/:id` | Erases the row (GDPR erasure of the requester's email; also frees that email for a fresh re-application). Does **not** revoke an already-minted code — revocation stays a separate, deliberate CLI action (`scripts/mintInviteCodes.ts --revoke`). |

All three mutating endpoints write an audit row via `storage.logAdminAction` (`action`: `approve_invite_request` / `deny_invite_request` / `delete_invite_request`, `targetType: 'invite_request'`); the requester's email is deliberately **not** included in the audit details, so a later `DELETE` actually erases it (see [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md)).

**Admin joining rule** (`server/adminRoutes.ts`; `requireAdmin` + `apiLimiter`, the write also `csrfProtection`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/admin/capacity` | Admin-only snapshot of the app process. See [signup controls](../05_operations/08_launch_capacity.md) for counts and the separate proxy pause. |
| `GET` | `/api/admin/join-policy` | The effective rule **including** venue `latitude` / `longitude`. |
| `PUT` | `/api/admin/join-policy` | Body: `shared/schema.ts#joinPolicySchema`. Applies immediately (no restart). `400 { message, errors }` on invalid input — the venue name, coordinates and radius (200–100000 m) are all required when the rule is `nearby` or `nearby_or_code`. Writes an `update_join_policy` audit row whose details hold `previousRule`, the new rule, venue name and radius but not the coordinates. |

**Admin server identity** (`server/adminRoutes.ts`; `requireAdmin` + `apiLimiter`, the write also `csrfProtection`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/admin/server-identity` | `{ name, operatorName, operatorContact }`, each `string \| null`. |
| `PUT` | `/api/admin/server-identity` | Body: `shared/schema.ts#serverIdentitySchema` (name ≤ 60, operator name ≤ 80, contact ≤ 200 characters; blank is stored as `null`). Replaces the whole identity and applies immediately. `400 { message, errors }` on invalid input. Writes an `update_server_identity` audit row whose details hold the name, the operator name and `hasContact`, but not the contact itself. |

`GET /api/admin/users` rows include `joinedVia` (`open` \| `code` \| `nearby` \| `null` for accounts that predate joining rules).

**`POST /api/users/anonymous` — 18+ attestation (required)**

The request body **must** include `ageAttested: true`. If the field is absent or `false`, the endpoint returns `400 { message: "Age attestation is required." }` and no account is created. On success, the attestation timestamp is recorded in `users.age_attested_at` (set once at creation; never updated). This is a consent control, not an age-verification gate — it records that the user explicitly confirmed they are 18+.

**`POST /api/users/anonymous` — rate limit**

Two hourly budgets apply. `createUserLimiter` caps a shared IP at 50 attempts by default (`SIGNUP_LIMIT_PER_HOUR`). `signupClientLimiter` allows five attempts for each one-hour, HttpOnly `signupBudget` cookie scoped to this endpoint. Refused attempts count. Either limit can return plain-text `429`. Clients should read the session cookie by name because signup can set both cookies.

**Signup review**

The server checks for possible ban evasion on successful signups before issuing credentials. The request and response formats are unchanged. Signals come from existing credentials, the one-hour signup cookie and the submitted profile. The server ignores client-supplied match labels and account IDs. A valid session for a banned account can limit new contact and posting for up to one hour. SupportBot explains the limit and how to appeal. See the [security baseline](../08_security/01_security_baseline.md).

**`POST /api/users/anonymous` — human check**

With the Turnstile keys set, the body must carry `turnstileToken`, a fresh one for every attempt (it works once, for five minutes). The server checks it with Cloudflare after validating the other fields and before the joining rule, so a refusal says nothing about an invitation code. Refusals: `403 HUMAN_CHECK_REQUIRED` (no token; an app version without the check gets this), `403 HUMAN_CHECK_FAILED`, `503 HUMAN_CHECK_UNAVAILABLE`. The server does not send Cloudflare the visitor's address and does not log or store the token.

**`POST /api/users/anonymous` — invite gate behaviour**

The joining rule (`server/joinPolicy.ts#evaluateJoin`) is applied before the account is created, after the mandatory 18+ check:

| Rule | Admitted when | `joinedVia` |
|---|---|---|
| `open` | always | `open` |
| `code` | body has a valid, unused `inviteCode` | `code` |
| `nearby` | body has `joinLatitude` / `joinLongitude` inside the venue radius | `nearby` |
| `nearby_or_code` | a valid `inviteCode` (wins, and is claimed), otherwise the coordinates | `code` or `nearby` |

A stored rule that fails validation is treated as `code` (fails closed). A refusal is `403 { message, code }` with `code` one of `JOIN_CODE_REQUIRED`, `JOIN_NOT_NEARBY`, `JOIN_NEARBY_OR_CODE_REQUIRED`. `joinLatitude` / `joinLongitude` are proof of presence only: they are never stored, never logged, and are independent of the profile `latitude` / `longitude` / `city`. An invitation code is claimed only when it is what admitted the user; a lost claim race deletes the just-created user and returns `403`. `users.joinedVia` is moderator-only: it appears in the admin user listing and the person's own data export, and in no other payload.

**User payload notes (Pro tier fields)**

- **Own-user responses** (`POST /api/users/anonymous`, `GET /api/users/me`): include `tier` (`'free'` | `'pro'`), `proExpiresAt` (ISO timestamp or null), and `ghostMode` (boolean).
- **Other-user responses** (e.g., `/api/users/active`, `/api/matches`, chat participants, `GET /api/users/:id`): include a computed `isPro` boolean (true when the user currently has an active Pro subscription). Raw `tier`, `proExpiresAt`, and `ghostMode` are **never** exposed for other users.

### Matching / Active users

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/users/active` | The people list: near the viewer (city → district → GPS 50 km → people with no location; active in the last hour), widened when fewer than 20 people are there. TriviaBot and SupportBot are at positions 0 and 1. Supports `?page`, `?limit`, `?interests`. See [People list](#people-list). |
| `GET` | `/api/users/:id/card` | The person card for the app's chat window (2026-12-25): what the Discover card shows about this person, for this viewer. Returns the sanitized profile plus `interests` (each once), `sharedInterests` (those the viewer has too), `matchPercentage`, `distanceBand` and `distance` (a broad range as in [People list](#people-list), never the distance; only between two GPS positions inside the 50 km discovery radius, never for someone in ghost mode), `primaryBadge`, `badgeCount`. `lastActive` is `null` unless the person is online now and shows their status. `404` for an unknown or malformed id and for anyone ignored in either direction. `Cache-Control: private, no-store`. `averageRating` is the stored number (the average times 100, as in every profile payload); `GET /api/users/:id/rating` is the one that answers in stars. |
| `GET` | `/api/matches` | Get smart-ranked matches within 50 km radius using `matchService.ts` interest scoring. Requires GPS location. |
| `GET` | `/api/users/ignored` | The people the caller ignores: `ignoredUserIds` and `ignoredUsers` (`id`, `username`, `avatarUrl`, sorted by username). CSRF required. Read by the app's Ignored people screen and, since 2026-12-27, the web page `/ignored`. |
| `POST` | `/api/users/ignore` | Ignore a user by `userId` in body. CSRF required. |
| `POST` | `/api/users/:userId/ignore` | Ignore a user by URL param. CSRF required. |
| `DELETE` | `/api/users/:userId/ignore` | Unignore a user. CSRF required. |
| `POST` | `/api/users/favorites` | Add a user to favorites. CSRF required. |
| `DELETE` | `/api/users/favorites/:userId` | Remove a user from favorites. CSRF required. |
| `GET` | `/api/users/:id/reported-users` | Get IDs of users this user has reported (own data only). |

**`matchPercentage` (on `GET /api/users/active` rows, TriviaBot/SupportBot included) is computed by `server/matchService.ts#calculateInterestMatchPercentage`** — Set-based intersection-over-union of the two users' interests, always bounded 0–100. It used to compute the shared-interest count with `Array.filter` over the raw (possibly duplicated) `interests` array while the denominator was a Set-based union size; a duplicate entry on either side (e.g. from stale `user_interests` rows predating the write-path de-dup above) could push the count over the union size and the percentage past 100 (observed in production as `match_percentage: 150`). The client's `client/src/lib/interestMatcher.ts#calculateInterestMatch` uses the same Set-based formula — keep both in sync if it ever changes.

#### People list

`GET /api/users/active` rows carry `section`, `distanceBand`, `distance`, `matchPercentage`, `interests` (never repeated), `primaryBadge` and `badgeCount`.

- **Order** (`server/discoveryOrder.ts`): match groups (30% or more, 1-29%, none), shuffled inside each group once per UTC day and differently per viewer. A badge moves a person up inside their group only. In a busy area the first 48 people are 30 best matches, 10 newcomers (accounts 1 to 7 days old) and 8 random people. Exact distance never affects the order, because the order would reveal it.
- **Widening** (`server/aroundDiscovery.ts`): below 20 people, the list goes on with people active in the last 24 hours, in steps: 50 km or the same city, 100 km, 300 km, anywhere. It stops at the step that reaches 20 and holds at most 48 people in total. These rows have `section: "around"` and always `lastActive: null`. Bots, banned accounts and accounts on a safety hold are left out.
- **`distanceBand`**: `under10`, `under50`, `under100`, `over100`, or `null` when there is nothing to measure. The exact distance never leaves the server. `distance` remains for installed apps only and holds the band's upper edge (10, 50, 100) or `null`. `GET /api/matches` and `GET /api/users/:id/card` do the same.

### Feed / Posts / Comments

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/posts` | Create a post (max 200 chars). CSRF required. **Snapshots** the author's location (all four of `latitude`/`longitude`/`city`/`country`) onto the post row at creation — see the snapshot note below. |
| `GET` | `/api/posts/local` | Posts whose **own** snapshot matches the selected city and country. GPS mode uses a 50 km radius (`?limit=`, 1–100, default 100; a larger or non-numeric value is treated as 100 — `server/security.ts#feedPageSize`). Coordinate-stripped (see below). |
| `GET` | `/api/posts/global` | Posts whose **own** snapshot has no location (author was "Anywhere" when it was created). Same `?limit=` bound as the local feed. Coordinate-stripped (see below). |
| `GET` | `/api/posts/:id` | Get one post with its author + comments — `{ post, comments }`. Powers the mobile post-details screen (Feed → comment icon). Applies the mutual-ignore filter to **both** the post's author (404 across an ignore) **and** the comment authors (an ignored user's comments are omitted). A non-uuid `:id` 404s (it would otherwise reach Postgres as a malformed uuid literal → 22P02 → 500). **Must stay registered after the literal `/local` and `/global` routes** — Express matches in order, so `:id` would otherwise swallow them. |
| `DELETE` | `/api/posts/:id` | Delete own post. CSRF required. |
| `POST` | `/api/posts/:id/like` | Like a post → `{ likeCount, liked: true }`. CSRF required. **Idempotent** — a repeat like is a no-op that neither moves the counter nor re-notifies. Anonymous sessions may like (no registration gate), exactly as they may post and comment. Notifies the post's author on a *new* like only (never on a repeat, never on an unlike, never on a self-like); the push is **anonymous** (see below) and fire-and-forget — it neither delays the response nor can fail the like. A post deleted between the visibility check and the insert (FK violation, SQLSTATE `23503`) is a **404**, not a 500. |
| `DELETE` | `/api/posts/:id/like` | Unlike a post → `{ likeCount, liked: false }`. CSRF required. Idempotent; never notifies. |
| `GET` | `/api/posts/:postId/comments` | Get a post's comments (the route the **web** feed reads comments through). Same visibility gate as `GET /api/posts/:id`: **404** `Post not found` if the post doesn't exist, if `:postId` isn't a uuid, or if the post's author is hidden from the viewer by an ignore in **either** direction; comments authored by a hidden user are filtered out of the response. |
| `POST` | `/api/posts/:postId/comments` | Add a comment to a post (max 500 chars). CSRF required. Same gate as the read — a post you cannot see **404**s (previously a one-directional `403`, which both confirmed the post existed and let you comment on a post whose author *you* had ignored). |
| `DELETE` | `/api/posts/:postId/comments/:commentId` | Delete own comment. CSRF required. Keyed by `(commentId, callerId)`, so it can only ever touch the caller's own comment — an ignore has no bearing on it. |

**Posting destination.** The current profile includes an opaque `locationVersion`. Send it as `expectedLocationVersion` with the draft. The server compares it with the locked account row before inserting. On HTTP 409 `LOCATION_CHANGED`, refresh the profile, retain the draft and ask the author to confirm before submitting again. Older clients can omit the field.

**Limits.** A refused location change (10 per hour) or new-account post (3 per 15 minutes) returns HTTP 429 with `Retry-After` in seconds, an ISO `resetAt`, and code `LOCATION_LIMIT` or `NEW_POST_LIMIT`. The saved location stays unchanged after a refusal.

Both like routes use `authenticateSession, csrfProtection, likeLimiter` (60 likes and unlikes per 15 min per account; comment creation has `commentLimiter`, 20 per 15 min) and the same visibility rule as `GET /api/posts/:id`: a post hidden by a mutual ignore (**either** direction) or named by a non-uuid `:id` is **404 Post not found** — you cannot interact with content you cannot see.

**Ignore is mutual and hidden content 404s.** `getHiddenUserIds(viewerId)` (`server/routes.ts`) is the single source for "who is invisible to this viewer": the union of `storage.getUsersIgnoringMe` and `storage.getIgnoredUsers` — ignoring hides content in **both** directions. Every read path that surfaces user-authored content filters through it (`GET /api/users/active`, `/api/posts/local`, `/api/posts/global`, `/api/posts/:id`, `/api/posts/:postId/comments`), as do the like routes. Hidden content returns **404, never 403** — a 403 confirms the content exists, which is itself a leak to a blocked user.

**Every post payload carries `likeCount` and `likedByMe`.** `/api/posts/local`, `/api/posts/global` and `/api/posts/:id` all send `likeCount` (integer, the public denormalised counter) and `likedByMe` (boolean, per-caller). `likedByMe` comes from ONE batched `storage.getLikedPostIds(userId, ids)` call per feed page, never one query per post. There is deliberately **no liker list** — liker identities are never sent, which is why a client must read `likedByMe` and never try to derive its own like state from an array. Both fields go out through `sanitizePostData`.

**The like push is anonymous, on every channel.** Withholding the liker list from the API is only worth anything if the push doesn't hand it back: an author who received "*alice* liked your post" for each like could rebuild the complete liker list from notification history. So `sendPostLikeNotification(postAuthorId, postId)` is not even *given* the liker — it sends the fixed body **"Someone liked your post"** and a `data` payload of `{ type: 'post_like', postId }`, with no username and no user id. (The other notification helpers — messages, comments — do name the sender; only likes are anonymous, because only likes have no liker list to begin with.) Pinned by `tests/integration/postLikeNotification.test.ts`, which mocks `firebase-admin` and asserts on the multicast message itself.

**The feed carries no `comments` array** — only the `commentCount` cache. The full comment list is a `GET /api/posts/:id` thing; a feed client must render its comment badge from `commentCount`.

**Post coordinates — and city/country — are never sent to clients.** The `posts` table has its own `latitude`/`longitude`/`city`/`country` location snapshot (copied from the author at creation), so it is a *second* location channel alongside the author object — sanitizing only the author left it exposed. `sanitizePostData` (`server/routes.ts`) strips **all four** snapshot fields and sanitizes the embedded author; every post-returning client route (`POST /api/posts`, `/local`, `/global`, `/:id`) goes through it, so **no post payload carries any location field**. That includes the **create** response: those are the caller's *own* coordinates, but at full precision (self-coords are rounded to ~0.001° elsewhere via `sanitizeCurrentUser`), and the created post re-enters the client's post data path, so it is stripped like any other post payload. The row itself still stores the snapshot — only the response is stripped. Clients render only the server-computed `distance`. The admin route `/api/admin/posts` (`storage.getAllPosts`) is deliberately **not** covered — moderators do see coordinates.

**Feeds route on the post's location snapshot, not the author's live location.** Each post carries `latitude`/`longitude`/`city`/`country` copied from the author **once, at creation** (`POST /api/posts`) — never updated afterward. `/api/posts/local` and `/api/posts/global` select which feed the *caller* sees from the caller's own live location, then match candidate posts against each post's **own** snapshot (`storage.getLocalPosts` filters by the `posts` snapshot columns, not the authors'). So when a user changes their location, their **existing posts stay where they were posted from** — only future posts and their own feed/discovery view move. (This also retires the `(0,0)` "Null Island" sentinel: a post is global iff its snapshot has no location, never because of a magic coordinate.)

**Location switching is a `PATCH /api/users/me`, not `POST /api/users/location`.** The web + mobile profile "Location" control is a three-state chooser (GPS / City / Anywhere) that writes through `PATCH /api/users/me`. The three payloads:

| Choice | Body | Effect |
|--------|------|--------|
| **GPS** | `{ latitude, longitude, city: null, country: null }` | Live coordinates; discoverable within 50 km. |
| **City** | `{ city, country }` — latitude/longitude **omitted** (absent, *not* `null`) | Server fills the city's spoofed coordinates. **Omit** the coords: the handler's coordinate branches run *after* its city branch, so an explicit `null` would clobber the server-filled city coords. |
| **Anywhere** | `{ latitude: null, longitude: null, city: null, country: null }` | No location; posts route to the global feed. |

`POST /api/users/location` still exists (updates GPS coordinates only) but is no longer used by the profile location switcher on either platform.

### Messaging / Conversations

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/conversations` | Get all conversation threads with latest message and unread count. Built from one latest-message-per-partner query and one grouped unread count (`storage.getConversations`), not the whole history. `lastMessage.audioData` is always `null` here (the list never shows audio). Leaves out people on either side of an ignore (both directions since 2027-01-02; before, the person who ignored kept the chat). The messages stay, so the chat is back when the ignore is lifted. |
| `POST` | `/api/conversations` | Verify a conversation can be started (checks ignore status). |
| `DELETE` | `/api/conversations/:userId` | Delete all messages in a conversation. CSRF required. |
| `GET` | `/api/messages/:userId` | Get conversation history with a user, oldest first; marks messages as read. Returns at most the **latest 500** messages (`CONVERSATION_HISTORY_LIMIT`, `server/storage.ts`): neither client pages, so the cap keeps a very long chat from becoming one huge read. Older messages stay stored and count toward the conversation, but are not returned. Each message carries `replyTo` (see `POST /api/messages`). |
| `POST` | `/api/messages` | Send a message via REST (mobile-app path). CSRF required. Also triggers WebSocket delivery, and an FCM push when the receiver has no open connection or their app is not on screen (see `appState` below). For an account in its first day: at most 10 **new** conversations a day (`429`; replies and existing conversations are never limited) and no link in any message during that first day (`400`; until 2026-12-22 only a first message to a stranger was checked). Since 2027-01-01 a link also needs, for every account, a confirmed email and, in a chat, 5 minutes and 10 replies from the other person; a link to a known dangerous site is refused from anyone (`400` with the reason). The WebSocket `sendMessage` path applies the same rules and answers with an `error` frame. Posts and comments refuse links from a new account or one without a confirmed email (`400`), and a new account may post 3 times per 15 minutes (`429`). **Replies (2026-12-25):** an optional `replyToId` names the message being answered. The server keeps it only when that message belongs to the conversation between these two people (anything else is dropped silently and the message is sent as an ordinary one). Every message a client receives carries `replyToId` and `replyTo` (`{ id, senderId, preview, kind: 'text' | 'voice' }` or `null`): the quote is built by the server from the stored original (`server/messageReplies.ts`; one line, at most 140 characters, empty for a voice message), never from anything the client sends. If the original is later erased the reply stays and `replyTo` becomes `null`. Additive: `API_VERSION` is unchanged, and an older app shows a reply as an ordinary message. |
| `POST` | `/api/messages/:userId/read` | Mark all messages from a user as read. CSRF required. When something was newly read, the sender is told live (`messagesRead`, WebSocket section). |
| `PUT` | `/api/messages/:messageId/read` | Mark a specific message as read. CSRF required. Tells the sender live in the same way. |
| `GET` | `/api/messages/unread/count` | Get total unread message count: `{ count: number }` (a number since 2026-12-16; it used to arrive as text, e.g. `"2"`). Same ignore rule as the conversation list, or the dot would point at a chat that is not there. |

### Ratings

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/ratings` | Submit a 1–5 star rating. CSRF required. Requires prior conversation. IP-hashed for duplicate detection. |
| `GET` | `/api/users/:id/rating` | Get average rating and count for a user. The web people list does not call it: each row already carries `averageRating` and `ratingCount`, and the card shows those (`summaryFromStored()` in `client/src/lib/ratingDisplay.ts`). Until 2026-12-26 one visit to the list sent a request per card. |
| `GET` | `/api/ratings/can-rate/:userId` | Check if the current user is eligible to rate another user. |

### Friends (mutual-consent social graph)

A friendship is a **mutual-consent** relationship (request → accept), distinct from the one-way `userFavorites` bookmark. All endpoints require the session cookie; POST/DELETE also require `X-CSRF-Token`. Friend payloads (`GET /api/friends`, `GET /api/friends/requests`) are sanitized via `sanitizeFriendUser` and contain **no location and no presence**: each entry is `{ id, username, avatarUrl, ageRange, gender, bio, city, country, averageRating, ratingCount, isPro, primaryBadge, badgeCount }` — latitude/longitude and `lastActive` are deliberately omitted. `primaryBadge`/`badgeCount` are the same registered-only trivia-badge fields described in [Trivia Badges](#trivia-badges).

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/friends/requests` | Send a friend request. Body: `{ addresseeId }`. CSRF + `friendRequestLimiter` (30/hr). See semantics below. |
| `POST` | `/api/friends/requests/:userId/accept` | Accept the incoming pending request **from `:userId`** (the requester's user id — exactly the `id` returned in `GET /api/friends/requests`; caller is the addressee). Returns `200 { status: "friends" }`; `404` if no matching pending request from that user; `403` if the caller is already at `FRIENDS_CAP` (500). CSRF required. |
| `POST` | `/api/friends/requests/:userId/decline` | Decline the incoming pending request **from `:userId`** (caller is the addressee). Returns `200 { status: "declined" }`. The row stays (`status='declined'`) and stops that requester from asking again; they get no notification. See "Who may ask again". `404` if no matching pending request from that user. CSRF required. |
| `DELETE` | `/api/friends/:userId` | End a friendship, take back one's own pending request, or decline the other's. Never lifts a lock on asking (see "Who may ask again"). Idempotent — returns `200 { ok: true }` even if there was nothing. CSRF required. |
| `GET` | `/api/friends` | List accepted friends. Returns `{ friends: [ <friend profile> ] }`. |
| `GET` | `/api/friends/requests` | List **incoming** pending requests. Returns `{ requests: [ <friend profile of the requester> ] }`. |

> **Friend profile shape** (`sanitizeFriendUser` + per-row interests): `{ id, username, avatarUrl, ageRange, gender, bio, city, country, averageRating, ratingCount, isPro, interests[], primaryBadge, badgeCount }`. **No latitude/longitude, no distance, no presence/last-seen** — coarse `city`/`country` text only. `interests` is the user's public interest list (one query per row, bounded by `FRIENDS_CAP`).
| `GET` | `/api/friends/status/:userId` | Directed friendship status from the caller's perspective. Returns `{ status: 'none' \| 'pending_out' \| 'pending_in' \| 'friends', canRequest: boolean }`; `canRequest` is false with `none` when only the other person may ask. |

**Who may ask again** (founder decision 2027-01-02). Whoever declined or removed the other last is the only one who can send the next request. X removes Y: only X can ask. Y declines that request: only Y can ask, and so on; accepting ends it and clears any lock. Stored as a row in the direction that may **not** ask, `status` `declined` or `removed`. Taking a request back, the removal endpoint, and ignoring someone and undoing it all leave the lock in place. If both directions hold one (possible before this rule), the later one counts, so a pair is never stuck. Ignoring a friend ends the friendship and leaves no lock, so after the ignore is lifted either may ask. The person who may not ask gets no event or notification; their `Add friend` is greyed out with the reason. App versions up to build 13 show a normal button and the server refuses. Pinned by `tests/integration/friends.test.ts`.

**`POST /api/friends/requests` semantics** (body `{ addresseeId }`):
A **new** request tells the other person: a live `{ type: 'friendRequest', from }` event on their connection and, when their app is off screen or they have no connection, a push (`data.type = 'friend_request'`). A refused request notifies nobody.

**Live friend state** (`{ type: 'friendsChanged', userId }`, since 2027-01-02). Sent to the other person after a new request, its acceptance (also by asking back) and its withdrawal; `userId` is who did it. The client reads `GET /api/friends/status/:userId`, the friends and the requests again. **Not sent** when a request is declined or a friendship ends: a block ends one too, and the blocked person must not be told at that moment. The website handles it, and the app from build 13 on (`mobile/src/services/friendState.ts`); older app versions ignore unknown event types. An event missed while the app was off screen or disconnected is not sent again, so the app reads the friends and the requests once more when it comes back (not the state on every Discover card, which would be one request per person). Pinned by `tests/integration/friendLiveEvents.test.ts`.

- `400 { message: "addresseeId required" }` — missing/invalid (non-UUID) body.
- `400 { message: "Cannot friend yourself" }` — `addresseeId === self`.
- `400 { message: "User not found" }` — unknown `addresseeId`.
- `403 { message: "Friends limit reached…" }` — the caller is at their cap: 500 for a registered account, `ANON_FRIENDS_CAP` (20) for an anonymous one, whose message suggests registering. Also returned by accept. (Until 2026-12-16 friends were registered-only on both ends: `403 "Register to add friends"`.)
- `403 { message: "Unable to friend this user" }` — an ignore exists in **either direction** (caller ignores addressee or addressee ignores caller).
- `409 { message: "Already friends" }` — already friends (`status='friends'`).
- `409 { message: "Request already sent" }` — a pending outbound request already exists (`pending_out`).
- `200 { status: "friends" }` — a **reverse** pending request existed (`pending_in`); sending one back **auto-accepts** it.
- `403 { message: "Only <username> can send a friend request." }` — the addressee declined or removed the caller last. (Until 2027-01-02 a repeat after a decline was a silent `200`.)
- `403 { message: "Friends limit reached" }` — the caller is already at `FRIENDS_CAP` (500).
- `200 { status: "pending" }` — otherwise a new pending request is created.

### Reports

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/users/report` | Submit `reportedUserId`, 1–10 `reasons`, optional `customReason`, `contextType` (default `profile`) and optional boolean `blockUser` (default false). `conversation` attaches up to 20 recent messages, excluding audio. A repeat merges reasons and adds previously unseen evidence to the open report. `blockUser: true` also applies Ignore and removes any friendship. Response includes `blockApplied` for this submission. Server timestamps are authoritative. CSRF required. |
| `POST` | `/api/posts/:id/report` | Submit predefined reasons and optional details. The server snapshots the post at filing. Repeats merge into the same pending report per reporter and post. CSRF required. |

### Notifications

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/notifications/register` | Register an FCM device token for push notifications. CSRF required. `{ fcmToken, platform: "android" \| "ios" \| "web", deviceInfo }`. |
| `POST` | `/api/notifications/unregister` | Deactivate an FCM token (sets it inactive). Auth + CSRF required. Body: `{ fcmToken }`. Used by web opt-out and logout; also available to mobile for logout cleanup. |

### Web push — manual on-device verification

Real service-worker delivery cannot run in the test env, so verify by hand once
the 7 `VITE_FIREBASE_*` vars are set and the app is served over HTTPS (or
http://localhost):

1. Sign in, open Settings → enable the notifications toggle, grant permission.
2. Confirm a `device_tokens` row exists with `platform='web'`, `is_active=true`.
3. **Close the tab** (or fully background the browser).
4. From another account, send the user a message.
5. Expect an OS notification within a few seconds; clicking it focuses/opens the app.
6. Toggle off (or log out) → confirm the row flips to `is_active=false`.

### Misc / System

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/health` | Liveness + DB connectivity probe. No auth. Returns `{ status: "ok" \| "degraded", db, timestamp }`. |
| `GET` | `/api/server-info` | "About this server". No auth, no CSRF, `Cache-Control: public, max-age=300`. See below. |
| `GET` | `/api/interests/available` | Get interests that have ≥10 active trivia questions. |
| `GET` | `/api/health/trivia` | Check trivia system health; returns question count and per-interest coverage. |
| `GET` | `/api/avatars/:userId/:style/:seed?format=svg\|png` | Proxy DiceBear avatars through the server (avoids client-side CORS/firewall issues). `format` defaults to `svg` (unchanged web behavior); `png` was added for mobile — RN's `Image` cannot render SVG, so `mobile/src/utils/avatarUrl.ts#resolveAvatarUrl` requests `?format=png` (DiceBear `size=200`). An unrecognized `format` value returns `400`. Cached for 1 year. |
| `GET` | `/api/voice/ice-servers` | Returns `{ iceServers: RTCIceServer[] }` for bootstrapping WebRTC peer connections. Authenticated (so anonymous scrapers cannot harvest TURN credentials). STUN-only by default; TURN is configured via `VOICE_ICE_SERVERS`. Rate-limited. |

**`GET /api/server-info` — about this server**

Lets an app tell a CoffeeShop server from any other website, and shows a newcomer who runs it before they join.

```ts
{
  software: 'coffeeshop',
  apiVersion: 1,
  name: string,
  operator: { name: string | null, contact: string | null },
  join: { rule, venueName, radiusMeters },   // same as GET /api/join/policy; never venue coordinates
  features: {
    pushProjectId: string | null,            // Firebase project id; null when push is not configured
    beanEarning: boolean,                    // true only when an attestation verifier is configured
    voiceNotes: boolean
  },
  links: {
    terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md',
    source: string | null                    // where this server's source code is; an https address, or null
  }
}
```

- `links.source` is the one link that leaves the server. The code is AGPL, so people using a server are to be offered its source: `server/serverInfo.ts#sourceCodeUrl` reads `SOURCE_CODE_URL` (unset = the official repository; `none` = no link; anything that is not a plain https address = no link). The apps show it with its host (Settings → Source code, the marketing footer on the web) and open it in the browser; they apply the same https-only check themselves, and a server that sends none is shown as "Not provided by this server". Added 2026-12-25; additive, so `apiVersion` did not rise.

- `name`, `operator.name` and `operator.contact` come from the `server_settings` row `identity`, set in the admin panel's Joining tab ("Server" block). With nothing saved, `name` is the request's host name and the operator fields are `null`. All three are public.
- `features` reports configuration, not a promise: `pushProjectId` is the project `firebase-admin` was initialised with (`server/notificationService.ts#getPushProjectId`); `beanEarning` is `server/attestation.ts#isAttestationConfigured()`; `voiceNotes` is `server/entitlements.ts#VOICE_NOTES_AVAILABLE`.

**`apiVersion` policy.** `shared/constants.ts#API_VERSION` is the first formal version number this interface has had. It rises **only** when a change would break an app that is already installed — a removed or renamed field or endpoint, or a changed meaning. Adding an endpoint or an optional field does not raise it. An app that reads an `apiVersion` greater than the one it was built for must refuse to use that server rather than guess.

### Trivia Duels

All duel endpoints require the session cookie. POST endpoints also require `X-CSRF-Token`.

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/duels` | Create a duel. A human opponent gets a live `duelChallenge` event and, when their app is off screen (`receiverWantsPush`), a push as well (`data.type = 'duel_challenge'`; `duel_turn` when it becomes their turn); before 2026-12-25 the push went out only when nothing could be sent live, so a sleeping phone got no sign. Body: `{ category?, opponentId?, allowBot?, vsBot? }`. With `opponentId` it's a direct challenge; without, matchmaking runs (human-first, async fallback, rating-neutral bot if `allowBot: true`). `vsBot: true` **forces** a practice duel against the DuelBot — it skips matchmaking entirely (no human candidate is ever considered, live or async) and is distinct from `allowBot`, which only *permits* the bot as a last-resort matchmaking fallback; `400` if `vsBot` is combined with `opponentId`. Returns `{ duel }`. An explicit `category` is **strict** — questions come only from that category (no cross-category backfill); `400 { message: "Not enough trivia questions in this category to start a duel" }` if the category pool is below `DUEL_QUESTION_COUNT`. Anti-spam: at most `DUEL_MAX_OPEN_PER_OPPONENT` (default 3) open (non-terminal) duels per challenger→opponent pair; exceeding it returns `429`. Bot/practice duels are exempt. A challenge to someone who has blocked the challenger, or whom the challenger has blocked, answers `404 Opponent not found` — the same as an unknown id, so a block is not revealed — and matchmaking never pairs two people when either has blocked the other. A restricted challenger gets `403` for any human opponent (DuelBot still works). Returns `{ duel, opponentUsername }` (`"DuelBot"` for a bot duel). The web and mobile "Play DuelBot" buttons send `vsBot: true`; "Find a duel" sends `allowBot: true`. |
| `GET` | `/api/duels` | List the caller's duels (all statuses), enriched for the UI: `{ duels }` where each row has `opponentUsername`, `yourScore`, `opponentScore` (null until the duel is terminal — fairness), `uiStatus` (`your-turn`/`waiting`/`won`/`lost`/`draw`/`expired`), a display `meta` string, and `expiresAt` (the duel's real expiry from `DUEL_TURN_WINDOW_HOURS`; the web Duels screens show the time left from it instead of a hard-coded figure). |
| | | Each row also carries `youChallenged` (this user started the duel) and `opponentPlayed` (the other side finished their run). `meta` for a duel awaiting this user is `they're waiting` only when `opponentPlayed`; otherwise `your challenge` or `challenged you` (it used to say `they're waiting` to the person who had just sent the challenge). |
| `GET` | `/api/duels/:id/next` | Reveal the caller's next question (server-timestamped; correct answer excluded). Returns `{ question }` (incl. `difficulty` and `interest`) or `{ question: null }` when the run is complete. |
| `POST` | `/api/duels/:id/answer` | Submit an answer. Body: `{ questionId, selectedAnswer }`. Server-authoritative timing + speed scoring; one answer per question enforced. Returns `{ accepted, isCorrect, pointsAwarded, runComplete, basePoints, speedBonus, secondsLeft, correctAnswer }` — `pointsAwarded = basePoints + speedBonus` (the split + `secondsLeft` on the timer drive the "{base} base + {bonus} speed bonus · {n}s left" feedback line; all zero on a wrong/timeout/rejected submit); `correctAnswer` is the just-answered question's answer (safe to reveal; the answer is now locked), or `""` when the submit is rejected. CSRF required. |
| `POST` | `/api/duels/:id/rematch` | Re-challenge the same opponent with a new duel. CSRF required. Caller must be a participant. Same block (`404`), restriction (`403`) and open-duel cap (`429`) rules as `POST /api/duels`. |
| `GET` | `/api/duels/:id/detail` | Participant-only duel summary: `{ detail }` with the caller's rating/finished flag and the opponent's username, isBot flag, rating, and finished flag. Opponent **rating** is exposed but opponent **score** is deliberately omitted (fairness). |
| `GET` | `/api/duels/:id/result` | Head-to-head result for the caller: `{ result }` with outcome, your/opponent score, per-question breakdown, and `yourRatingBefore`/`yourRatingAfter` (the caller's rating delta — non-null only for a completed rated/non-bot duel; null for bot/expired/in-progress). Opponent score and answers are revealed only once the duel is terminal (completed/expired). Also returns `opponentId` (the human opponent's user id, or `null` for a bot duel) — used by the web/mobile "Add friend" affordance on the results screen. **Expiry forfeit:** when a duel expires (24h window) with exactly one player having completed their run and the other never playing, the finisher is recorded as `winnerId` (a *forfeit win* — outcome `won`/`lost`, not `draw`). Forfeits change the displayed outcome only: Glicko ratings and W/L/D stats are **not** touched on expiry (so an absent opponent can't be farmed for rating). A genuine no-contest (neither or both unfinished) stays `winnerId: null` → `draw`. Bot duels never award a forfeit. |
| `GET` | `/api/me/stats` | Caller's Glicko rating plus W/L/D/streak/totalDuels aggregate. |

### Trivia Badges

Per-category titles (e.g. "Tech Genius") earned by skill + regular play in **human** trivia duels (bot-duel answers never count). Badge status is derived **at read time** from `user_category_stats` rows — never stored — via `server/badges.ts#computeBadges`, so a threshold change or a lapsed activity window takes effect immediately with no migration or recompute job. Criteria (env-overridable, see `CLAUDE.md` → Environment Variables): `answerCount >= BADGE_MIN_ANSWERS` (default 100) AND accuracy `>= BADGE_MIN_ACCURACY` (default 0.8) AND `lastQualifyingDuelAt` within `BADGE_ACTIVE_WINDOW_DAYS` (default 30). Badges are **registered-only** — an anonymous (unregistered) user's badges never appear on public surfaces.

The API always carries the `interest` key (e.g. `Technology`), never the display title — `BADGE_NAMES` (`shared/constants.ts`) maps interest → display name client-side.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/me/badges` | Session required. Own-progress view: `{ thresholds: { minAnswers, minAccuracy, activeWindowDays }, isRegistered, categories: [{ interest, answerCount, correctCount, accuracy, duelsPlayed, lastQualifyingDuelAt, state }] }` where `state` is `"active"` \| `"dormant"` \| `"none"`. Unlike public surfaces, this endpoint ignores registration on the per-category `state` (an anonymous user sees honest progress; the client shows a "Register to display badges" hint using the top-level `isRegistered` flag). |

**Public badge fields**: `primaryBadge` (string \| null — the highest-ranked active badge's interest key) and `badgeCount` (integer) appear on `GET /api/users/active` rows and friend payloads; `GET /api/users/:id` additionally includes the full `badges` array (all active interest keys, primary first). All three are computed by the fail-soft `getBadgesForUsers` batch lookup — on any DB error it logs and returns an empty map so discovery/profile/friends requests degrade gracefully instead of 500ing.

**Discovery order**: an active badge moves a person up inside their match group. It no longer puts them above everyone (since 2026-12-25). See [People list](#people-list).

### Pro Tier / Ghost Mode / Beans

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `POST` | `/api/users/me/ghost-mode` | Session + CSRF | Toggle Ghost Mode. Body: `{ enabled: boolean }`. Returns `200 { ghostMode }` on success. Returns `403 { message: "Pro required" }` when `enabled: true` and caller is not Pro. Disabling is always allowed (any tier). |
| `POST` | `/api/me/pro/redeem` | Session + CSRF | Redeem Beans to extend a Pro subscription. Body: `{ plan: 'day' \| 'month' \| 'year', idempotencyKey: string }`. Debits the caller's Bean balance and extends `proExpiresAt`. Returns `{ tier, proExpiresAt, beanBalance }`. Costs: `day` 10 / `month` 300 / `year` 3,600 Beans (`PRO_PLAN_COST_CB`). Returns `402` when the caller has insufficient Beans. The `idempotencyKey` makes the operation safe to retry — a duplicate key with the same `plan` returns the original result without re-debiting. |

**User payload notes (Beans)**

- **Own-user responses** (`POST /api/users/anonymous`, `GET /api/users/me`): include `beanBalance` (centibeans; 1 Bean = 100 centibeans).
- **Other-user responses**: `beanBalance` is **never** included; Bean balances are private to the owner.

### Beans are earn-only

Beans are **never sold** — there is no purchase endpoint (the SSLCommerz order/IPN endpoints were removed 2026-11-29). The only credit path is the duel-finalise earn hook: human duels only, attestation-gated, 0.25 Bean per question attempted + 1 Bean per win, capped at 50 Beans per rolling 24 h. Attestation is available only to store-installed Android/iOS builds, so web clients and third-party clients cannot earn.

**Duel answer attestation headers** (`POST /api/duels/:id/answer`)

Two optional request headers enable the Bean-earning attestation gate:

| Header | Values | Purpose |
|--------|--------|---------|
| `x-attestation-token` | opaque token string | Device integrity token. On Android (Phase 2b): a real Play Integrity token whose `nonce` field must equal `base64url(SHA-256("<userId>:<duelId>"))`. On iOS (Phase 2c, server): `base64(JSON{keyId, assertion})` where `assertion` is the App Attest CBOR assertion signed over `SHA-256(nonce)` by the registered device key. |
| `x-attestation-platform` | `android` \| `ios` | Identifies the attestation stack to verify against |

When a valid token is presented, the participant row is flagged `earnAttested = true`, which gates Bean earning at duel finalisation. Unattested answers are accepted and scored normally — attestation only affects whether Beans are awarded. The nonce is computed server-side via `attestationNonce(userId, duelId)` in `server/duelRoutes.ts`. Android: a nonce mismatch, expired timestamp (>5 min), incorrect package name, or missing verdict fails closed. iOS: the assertion is verified against the device's registered public key (key→user binding enforced), and a non-monotonic signCount (rollback) fails closed.

**Android mobile client (Phase 2b):** the React Native app sends these headers automatically on `POST /api/duels/:id/answer`. `mobile/src/services/attestation.ts#getAttestationToken(userId, duelId)` calls the `PlayIntegrityModule` Kotlin native module, which computes `nonce = base64url(SHA-256("<userId>:<duelId>"))` natively and requests the token from Google Play. `mobile/src/services/duelApi.ts#answer()` attaches the resulting headers via the `extraHeaders` parameter of `apiClient`.

**iOS (Phase 2c):** the server side is shipped (`AppAttestVerifier` + the registration endpoints below). The RN iOS mobile client now lazily registers a device key via `POST /api/attestation/ios/challenge` + `/register` (once per device key, on the first earn) and attaches `x-attestation-token` + `x-attestation-platform: ios` on `POST /api/duels/:id/answer`. iOS Bean earning fires once the App Attest entitlement / `APP_ATTEST_APP_ID` + on-device verification are configured (see `mobile/ios/CoffeeShopMobile/APP_ATTEST_SETUP.md`).

**iOS App Attest registration endpoints**

The device registers its App Attest key once before it can produce per-duel assertions. Both endpoints require an authenticated session + CSRF and are rate-limited; both return `503` when `APP_ATTEST_APP_ID` is unset.

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/attestation/ios/challenge` | Issue a one-time server challenge. Returns `{ challenge }` (5-min TTL, single-use, bound to the calling user). |
| `POST` | `/api/attestation/ios/register` | Verify an App Attest attestation and bind the device key to the user. Body: `{ keyId, attestation, challenge }` → `{ registered: true }`. `400` on an invalid/expired challenge or an invalid attestation; `409` when the `keyId` is already owned by another user. |

### Admin endpoints (`/api/admin/*`)

In production every `/api` reply carries `X-App-Build` (the built page's main script, `server/appBuild.ts`). The admin sign-in page and panel compare it with the build they are running and reload once when it differs, so an admin tab left open across a deploy does not keep an outdated sign-in (`client/src/lib/appBuild.ts`).

All admin endpoints require the `adminSessionToken` httpOnly cookie **of a finished sign-in**: `POST /api/admin/auth/login` (password) only opens a half-open session (10 minutes) that `requireAdmin` refuses with `401` and `code: "SECOND_STEP_REQUIRED"` until the second step is done. Every admin must use the second step (TOTP authenticator app or a single-use backup code); see [Security Baseline §2](../08_security/01_security_baseline.md).

**Authentication**

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/api/admin/auth/login` | Admin password. Rate limited (`loginLimiter`). Sets a half-open `adminSessionToken` cookie (10 min) and answers `step: "code"` or `step: "setup"`. `503` when `ADMIN_TWO_STEP_KEY` is missing or invalid in production. |
| `POST` | `/api/admin/auth/two-step/verify` | Finish sign-in with `{ code }` (6 digits from the app) or `{ backupCode }`. Half-open session; `loginLimiter`. Wrong → `401` with `attemptsRemaining`; the fifth wrong code or password → `403` with `lockedUntil` (15 min). Success replaces the pending cookie with a new 24-hour session token and returns `backupCodesLeft`. |
| `POST` | `/api/admin/auth/two-step/setup` | First sign-in only: makes a new secret (kept pending) and returns `{ secret, otpauthUrl, qrSvg }`. `409` once set up. |
| `POST` | `/api/admin/auth/two-step/setup/confirm` | `{ code }` from the new app switches the step on, finishes the sign-in and returns the 10 `backupCodes` (shown once). |
| `POST` | `/api/admin/auth/two-step/cancel` | Throws the half-open session away ("Back to sign in"). |
| `POST` | `/api/admin/auth/logout` | Admin logout. CSRF required. |
| `GET` | `/api/admin/check-auth` | `{ isAdmin: true, admin, clock }` including combined `admin.permissions`, `admin.temporary` (tool, expiry and milliseconds remaining) and `clock: { id, remainingMs, absolute }` (session row ID, time remaining, whether the 24-hour cap applies) for a finished sign-in, or `{ isAdmin: false, pendingStep: "code" \| "setup" }` while only the password is done. |
| `POST` | `/api/admin/session/activity` | CSRF and `{ id }` from the clock. Updates last interaction using server time only for the same live verified session. Returns `{ clock }`. Expired or mismatched sessions return 401. |
| `GET` | `/api/admin/sign-in-alerts/count` | Super admin only. Returns `{ total }` for alerts awaiting review. |
| `GET` | `/api/admin/sign-in-alerts` | Super admin only. Returns `{ items, more }` in pages of 20. Use `reviewed=true` for history and `offset` for pagination. |
| `POST` | `/api/admin/sign-in-alerts/:id/review` | Super admin only. CSRF and `{ outcome, confirmed: true, code }` with `expected` or `concern` and a fresh authenticator code. Returns 409 for unavailable alerts or disallowed self-review. Records one decision and an audit entry together. |
| `GET` | `/api/admin/moderator-sessions/warnings` | Super admin only. Returns `{ total }` for moderators due within seven days, including deadlines awaiting the hourly sweep. |
| `GET` | `/api/admin/moderator-sessions` | Super admin only. Returns `items` with moderator admin IDs, usernames, suspension times, revisions and unexpired pending or verified sessions, plus `events` for the latest 25 manual or automated actions. Each moderator includes `lastActivity`, `inactivityDeadline`, `warning`, `warningSent` and `suspendedForInactivity` and `reviewOverdue`. The response includes `warningMailEnabled`. Session references are row IDs. Tokens, IP addresses and raw user agents are excluded. |
| `POST` | `/api/admin/moderator-sessions/:id` | Super admin only. Use the moderator admin ID, CSRF and `{ action, revision, reason, code, confirmed: true }`. Send `sessionId` only for `revoke`. Other actions are `revoke_all`, `suspend` and `restore`. Requires a fresh six-digit authenticator code and a 10–500 character reason. Returns `{ action, count }` with the number of sessions ended. Stale or mismatched targets return 409. See [session controls](../07_business_process/02_user_and_admin_management.md#54-moderator-sessions-and-emergency-suspension). |
| `GET` | `/api/admin/lockdown` | Super admin only. Returns `active`, `incidentId`, `revision`, `until`, `changedBy`, `changedAt`, `sessionsEnded` and live moderator counts (`sessions`, `pending`). Use the returned revision even after automatic expiry. Also returns `mailEnabled` and up to five `alerts` from the past 24 hours, newest first. Each has `id`, `kind` (start, extend, end, expired or spike), `occurredAt` and a nullable `deadline`, plus `acknowledgedAt` and `acknowledgedBy`. The `followUps` counts cover `open`, `overdue`, `unassigned` and `awaitingReview` tasks. Pending reviews count as open. `followUps.withoutReviewer` counts pending high-risk submissions that currently lack an eligible independent reviewer, regardless of age. `followUps.escalatedForYou` counts pending high-risk submissions waiting at least 24 hours that the caller can independently review, even when `mailEnabled` is false. The `trendSettings` object contains `revision` (UUID, null before the first change) and the five effective `thresholds`. The [weekly trend alert](../07_business_process/02_user_and_admin_management.md#521-weekly-review-alerts) field `reviewTrendAlert` is null without an active alert or before the first successful check. Otherwise it contains `weekStart` (UTC Monday, YYYY-MM-DD) for the latest completed week and the booleans `slower` and `recurringGaps`. The separate `pendingAlerts` object includes `total` and the oldest five `items` with `id`, `kind`, `occurredAt`, `dueAt` and `overdue`. |
| `POST` | `/api/admin/lockdown` | Super admin and CSRF required. Send `action` (`start`, `extend` or `end`), current `revision` (initially null), `reason` (10–500 characters), fresh six-digit authenticator `code` and `confirmed: true`. Include `minutes` (15, 60 or 240) only for start or extension. Returns updated status. A stale revision or invalid state transition returns 409. |
| `POST` | `/api/admin/lockdown/alerts/:id/acknowledge` | Enrolled super admin and CSRF required, including during lockdown. Send `{ confirmed: true }` for an open start or spike alert. Returns `{ acknowledged: true }`. Invalid input returns 400. An already acknowledged or ineligible alert returns 409. Refresh status after the request. |
| `GET` | `/api/admin/lockdown/follow-ups` | Super admin only. Returns `items`, eligible `owners` and `more`. Omit `incidentId` for all open tasks or supply a UUID for one incident including completed tasks. Optional `offset` defaults to 0. Pages contain up to 10 tasks. Each item has `highRisk` and the latest `review` or null. Reviews include `id`, `submittedAt`, `submittedBy`, `outcome`, `decision` (null while pending), `reviewedAt`, `reviewedBy`, `note`, team-wide `withoutReviewer` and caller-specific `canReview`. |
| `GET` | `/api/admin/lockdown/follow-ups/readiness` | Super admin only. Audited, no-store snapshot of open high-risk work. Returns `asOf`, `pending`, `blocked`, `atRisk` and `reviewers` with `username`, `mine`, `owned`, `solePending` and `soleUpcoming`. Blocked reviews count toward pending and are excluded from at-risk totals. Includes `staffMailEnabled` and the ten latest `shortages` in descending order with `level`, `escalated`, `startedAt`, `occurredAt`, `eligible` and `sentAt` (provider acceptance timestamps). `emergencyStatus` is `unset`, `invalid`, `mailDisabled` or `ready`. `emergencies` lists the latest ten periods without an eligible admin, with `startedAt`, nullable `restoredAt` and `notices` containing `stage`, `sentAt`, `failures` and `lastFailedAt`. `emergencyHealth` includes `lastAlertAcceptedAt`, `lastAlertFailedAt`, `lastTestAcceptedAt`, `lastTestFailedAt`, `lastConfirmedAt`, `due`, `retryAt` and the ten most recent `tests` with `id`, administrator, start, finish, outcome, `receiptExpiresAt`, `attemptsRemaining`, `confirmedAt` and `confirmedBy`. Only active receipts for the current mailbox have a remaining attempt count. Query parameters return 400. A failed read or audit returns 503. |
| `POST` | `/api/admin/lockdown/follow-ups/readiness/test-email` | Enrolled super admin and CSRF required. Only `{"confirmed":true}` is accepted. The destination and message are fixed by the server. Returns `{"outcome":"accepted"}` after provider acceptance. Invalid input returns 400, missing configuration 409, lockdown 423, shared 15-minute cooldown 429 with `Retry-After`, provider failure 502 and audit failure 503. |
| `POST` | `/api/admin/lockdown/follow-ups/readiness/confirm-receipt` | Enrolled super admin and CSRF required. Send only `testId` (UUID) and `code` (full RCPT code) in the body. Returns `{"outcome":"confirmed"}` once. Bad input returns 400, unavailable or expired test 409, incorrect code 422, lockdown 423, fifth incorrect attempt 429 and recording failure 503. |
| `GET` | `/api/admin/lockdown/follow-ups/turnaround` | Super admin only. Optional `days` accepts 7, 30 (default) or 90. Returns `asOf`, `days`, all-time pending counts (`pending`, `longPending`, `overdue`) and `oldestSeconds`. Decisions made in the rolling period determine `approvals`, `slowApprovals`, `changes`, `repeated`, `medianSeconds` and `medianApprovalSeconds`. Oldest and median durations are nullable whole seconds. `pendingCoverage` and `decisionCoverage` each sum `coveredSeconds`, `blockedSeconds`, `untrackedSeconds` and `gapCount` across the full waits of the matching submissions. Empty groups return zeros. `weeks` lists the last eight complete [UTC weeks](../07_business_process/02_user_and_admin_management.md#519-weekly-review-trends) oldest first, independent of `days`. Entries include `weekStart` (Monday, YYYY-MM-DD), `decisions`, nullable `medianSeconds`, `coveredSeconds`, `blockedSeconds`, `untrackedSeconds` and `blockedShare` (0–1, null without tracked waits). Coverage durations count only time in that week. Median waits include the full duration of decisions made that week. For the [weekly alert preview](../07_business_process/02_user_and_admin_management.md#524-previewing-weekly-alert-impact), `trendBaseline` lists the seven preceding weeks oldest first with only `weekStart`, `decisions`, `medianSeconds` and `blockedShare`. Individual review queries remain limited to the eight weeks in `weeks`. See [reviewer coverage history](../07_business_process/02_user_and_admin_management.md#518-reviewer-coverage-history). Long waits and slow approvals start at 24 hours. Repeated returns count distinct tasks with two or more change requests. See [review turnaround](../07_business_process/02_user_and_admin_management.md#515-review-turnaround). |
| `POST` | `/api/admin/lockdown/follow-ups/trend-thresholds` | Super admin and CSRF required. Send the latest `trendSettings.revision` as `revision`, `confirmed: true` and a complete `thresholds` object containing `decisions`, `increasePercent`, `increaseHours`, `coverageWeeks` and `blockedPercent`. See [limits and defaults](../07_business_process/02_user_and_admin_management.md#522-configuring-weekly-alert-thresholds). Returns `{ revision, thresholds }`. Identical values keep the same revision. Invalid input returns 400, a stale revision 409, active lockdown 423 and transaction failure 503. Reload lockdown status after a conflict. |
| `GET` | `/api/admin/lockdown/follow-ups/trend-thresholds/history` | Super admin only. Optional `offset` (0–999999, default 0). Returns `{ revision, items, more }` with up to five [threshold changes](../07_business_process/02_user_and_admin_management.md#523-threshold-change-history-and-rollback), newest first. Items contain `id`, `at` (UTC), `administrator` (current username or null), `before`, `after` and nullable `rollbackOf`. An incompatible entry appears as null. Each page read is audited. Invalid filters return 400. |
| `POST` | `/api/admin/lockdown/follow-ups/trend-thresholds/rollback` | Super admin and CSRF required. Send `changeId`, the current `revision` and `confirmed: true`. Restores the complete `before` snapshot and returns `{ revision, thresholds }`. Already active values keep the same revision. Invalid input, including supplied thresholds, returns 400. An unavailable change returns 404, stale revision 409, emergency lockdown 423 and transaction failure 503. |
| `GET` | `/api/admin/lockdown/follow-ups/weekly-reviews` | Super admin only. Pass a `weekStart` from turnaround (UTC Monday, YYYY-MM-DD), `metric` (decisions, blocked or waits) and optional `offset` (0–999999, default 0). Returns `{ items, more }` with up to five [weekly submissions](../07_business_process/02_user_and_admin_management.md#520-investigating-a-weekly-trend), longest first with ties ordered by review ID. Each item includes `id`, `taskId`, `revision`, `action`, one-based `submissionNumber`, `submittedAt`, `decision` and full `decisionSeconds` (both null if still waiting at week end), plus weekly `blockedSeconds`, `coveredSeconds` and `untrackedSeconds`. Durations are rounded down to whole seconds. Invalid dates, filters and pages return 400. Each page read is audited. |
| `GET` | `/api/admin/lockdown/follow-ups?queue=…` | Super admin only. Select `pending` (all waiting), `escalated` (personal escalations), `uncovered` (no eligible independent reviewer), `atRisk` (missing eligible owner or fewer than two reviewers, excluding blocked reviews, earliest deadline first with `eligibleReviewers`), `slowApprovals` or `repeated`. The latter two include closed tasks and use the same `days` options as turnaround. Pending, escalated and uncovered lists ignore the lookback period and show the oldest submissions first. Use `offset` for pages of ten. Items include `reviewSeconds` for pending reviews, escalations, uncovered submissions or slow approvals, or `changeRequests` for repeated returns, highest first. Combining `queue` with `incidentId`, supplying `days` without a queue on the list, or using invalid filters returns 400. |
| `GET` | `/api/admin/lockdown/follow-ups/:id/reviews` | Super admin only. Supply the high-risk task ID, its current `revision` (both UUIDs) and optional `offset` (0–999999, default 0). Returns `{ items, more }` with up to five submissions ordered by submission time and ID, oldest first. Items have the review fields above except `canReview` and `withoutReviewer`. Each item adds `coverage` with the same four totals as turnaround, nullable `trackedFrom` and `gaps`. The latest 20 gaps appear oldest first with `startedAt` and `endedAt` (null while ongoing). Totals include all recorded intervals. Includes pending and completed reviews. Invalid parameters return 400, unavailable or standard tasks return 404, and a stale revision returns 409. Reload the task before retrying. Each page read is audited. |
| `POST` | `/api/admin/lockdown/follow-ups` | Enrolled super admin and CSRF required. For `operation: "create"` send `incidentId`, `ownerId`, `action` and `dueAt` (UTC ISO timestamp). For `update` replace `incidentId` with task `id` and `revision`. Both accept optional `highRisk` (defaults to false on creation, permanent once true). For high-risk creation, updates and submission, a missing independent reviewer returns 409 with `code: "REVIEWER_UNAVAILABLE"` before writing. Preserve the draft and refresh `owners`. Send `acknowledgeNoReviewer: true` only if the admin explicitly elects to proceed without a reviewer. See [reviewer availability](../07_business_process/02_user_and_admin_management.md#513-independent-review-of-high-risk-follow-ups). Every mutation returns `id` and a new `revision`. |
| `POST` | `/api/admin/lockdown/follow-ups` | Same access requirements. The owner sends `id`, `revision`, `outcome` and `operation` of `complete` for standard work or `submit` for high-risk work. A different eligible super admin sends `operation: "review"`, `id`, `revision`, `reviewId`, `decision` (`approve` or `changes`), `note` and `confirmed: true`. Actions, outcomes and notes require 10–500 characters. Invalid payloads return 400. Stale revisions, self-review and invalid transitions return 409. |
| `GET` | `/api/admin/lockdown/events` | Super admin only. A server-sent event with data `refresh` asks the panel to refetch lockdown status on connection and changes. Requires the admin session cookie. Keep 30-second polling as a fallback. |
| `GET` | `/api/admin/lockdown/incidents` | Super admin only. Optional `offset` (0–999999, default 0) selects one incident, newest first. Returns `{ report, more }` with a null report for an empty page. Includes UTC timestamps, state (`active`, `released` or `expired`), session totals and grouped `blocked` and `recovery` counts. Missing categories have zero recorded events. Each returned report creates an audit entry. |
| `GET` | `/api/admin/security-audit` | Super admin only. Supply inclusive UTC dates `from` and `to` in YYYY-MM-DD format, up to 90 days ending today or earlier. Returns `{ administrators: [{ userId, username, actions, signIns, suspensions }] }` for current staff and former actors with events in the range. Logs `view_security_audit`. |
| `POST` | `/api/admin/security-audit/export` | Super admin and CSRF required. Send `{ from, to, source, administrator?, code, confirmed: true }` with the same dates, a fresh authenticator code and optionally the administrator’s **user ID**. Choose `all`, `actions`, `signIns` or `suspensions`. Returns a UTF-8 CSV attachment with `X-Audit-Row-Count`. Returns 409 for no matches, 413 above 10,000 rows and 503 if the export cannot be logged. See [security audit exports](../07_business_process/02_user_and_admin_management.md#57-security-audit-exports). |
| `GET` | `/api/admin/moderator-access` | Super admin only. Returns `items` with moderator IDs, usernames, permanent permissions, live `temporary` grants, `mayGrantTemporary`, `temporaryLimit`, revision, enrollment status, sign-in and access-change metadata, `dueAt`, `reviewState` (current, due or overdue), `reviewer`, `reviewedAt` and `recentActivity` (latest audited timestamps by tool). |
| `POST` | `/api/admin/moderator-access/:id/temporary` | Super admin only. Supply CSRF and `{ revision, reason, code, confirmed: true }` plus either `{ action: "grant", permissions, hours }` (1–720 whole hours) or `{ action: "revoke", grantId }`. Requires a 10–500 character reason and fresh authenticator code. An immediate change returns the action and, for grants, `expiresAt`. A sensitive grant returns 202 with `{ pending: true, requestId, expiresAt }` and holds the whole submission. Conflicts, ineligible targets, duplicate active tools and insufficient prerequisite duration return 409. See [temporary access](../07_business_process/01_moderation_workflow.md#212-temporary-moderator-access). |
| `GET` | `/api/admin/moderator-access/requests/count` | Super admin only. Returns `{ total }` for pending sensitive access requests. |
| `GET` | `/api/admin/moderator-access/requests` | Super admin only. Returns `{ requests, more }` with up to 20 pending proposals by nearest deadline. Use `offset` for pagination and `history=true` for resolved, expired or stale requests. Each item includes `expiringSoon` and a personal `unread` flag. `unread=true` takes precedence and returns only the caller’s unread rejections, newest decision first. |
| `GET` | `/api/admin/moderator-access/requests/alerts` | Super admin only. Returns `{ total, reviewable, soon, unread, mailEnabled }`. The pending total includes the caller’s submissions. Reviewable and expiring counts exclude them. Unread counts only the caller’s rejected requests. |
| `POST` | `/api/admin/moderator-access/requests/:id/read` | Super admin and CSRF required. Marks the caller’s own rejection as read. Returns `{ read: true }` even on repeat and 404 for other requests. The decision stays in history. |
| `POST` | `/api/admin/moderator-access/requests/:id/decision` | Super admin only. Requires CSRF, `{ decision, reason, code, confirmed: true }`, a 10–500 character reason and fresh authenticator code. Only the requester may submit `withdrawn`. A different super admin may submit `approved` or `rejected`. Returns `{ decision }` on success and 409 for stale, expired or completed requests. See [sensitive access requests](../07_business_process/01_moderation_workflow.md#213-sensitive-access-requests). |
| `GET` | `/api/admin/moderator-access/reviews/count` | Super admin only. Returns `{ total, overdue }` for unsuspended moderators due within 14 days. The total includes overdue reviews. |
| `POST` | `/api/admin/moderator-access/:id/review` | Super admin only. CSRF and `{ permissions, revision, reason, code, confirmed: true }` using the same confirmation requirements as an edit. Accepts unchanged grants or a valid subset. Returns `{ permissions, dueAt }`. Stale reviews and added grants return 409. See [quarterly reviews](../07_business_process/01_moderation_workflow.md#211-quarterly-moderator-access-reviews). |
| `PUT` | `/api/admin/moderator-access/:id` | Super admin only. Use the admin ID, CSRF, `{ permissions, revision, reason, code, confirmed: true }`, the displayed revision (initially null), a 10–500 character reason and a fresh authenticator code. Returns 409 on stale or unchanged selection and 429 on excess attempts. Applying a change revokes all target admin sessions. Adding `deleteAccounts` or `settings` returns 202 with `{ pending: true, requestId, expiresAt }` and holds the whole edit without revoking sessions. See [permission defaults and dependencies](../07_business_process/01_moderation_workflow.md#210-moderator-access). |
| `GET` | `/api/admin/two-step` | `{ enabledAt, backupCodesLeft }` for the Security dialog. |
| `POST` | `/api/admin/two-step/backup-codes` | `{ code }` from the current app → 10 new `backupCodes`; the old ones stop working. CSRF + `loginLimiter`. |
| `POST` | `/api/admin/two-step/move` | `{ code }` from the current app → a new pending secret `{ secret, otpauthUrl, qrSvg }` for a new phone. CSRF + `loginLimiter`. |
| `POST` | `/api/admin/two-step/move/confirm` | `{ code }` from the new app makes it the admin's secret; the old app stops working. Backup codes are kept. CSRF + `loginLimiter`. |
| `GET` | `/api/admin/csrf-token` | Get a CSRF token for the admin session. |
| `POST` | `/api/admin/auth/change-password` | Change admin password. CSRF required. |
| `POST` | `/api/admin/auth/request-reset` | Request admin password reset email. Rate limited. |
| `POST` | `/api/admin/auth/reset-password` | Reset admin password with token. |

**User management**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/users` | List all users with ban status. Supports `?limit`, `?offset`, `?search`. |
| `POST` | `/api/admin/users/:id/ban` | Ban a user. CSRF required. `{ reason, duration? }` (duration in hours; null = permanent). |
| `POST` | `/api/admin/users/:id/unban` | Ordinary lifts return 200. A child-safety lift requires `{ reason }` (10–500 characters) and returns 202 with `pending` and `requestId`. The ban stays active until a different super admin approves. CSRF required. |
| `DELETE` | `/api/admin/users/:id` | Hard-delete a user and all associated data. CSRF required. |
| `POST` | `/api/admin/users/:id/pro` | Grant Pro tier to a user. CSRF required. Body: `{ days: integer 1..3650 }`. Sets `tier='pro'` and `proExpiresAt`. Audit-logged. Phase-1 billing stand-in. |
| `DELETE` | `/api/admin/users/:id/pro` | Revoke Pro tier from a user. CSRF required. Resets `tier='free'`, clears `proExpiresAt`, and disables Ghost Mode (`ghostMode=false`). Audit-logged. |
| `GET` | `/api/admin/users/:id/same-network` | Accounts that signed up from the same network as this user (hashed sign-up IP, matched server-side; the hash is never returned). `?window=1h` adds `createdNearby` (accounts created within ±1 h). Non-uuid or unknown id → `404`. |
| `POST` | `/api/admin/users/bulk-ban` | `{ userIds: uuid[] (1–200), reason }` → 200 with `{ pending: false, banned, skipped }` or 202 with `{ pending: true, banned: 0, requested, skipped, requestId }` when the batch reaches 10 eligible accounts including the moderator’s previous bulk bans in 15 minutes. Skips missing, already-banned and admin accounts. CSRF required. |
| `POST` | `/api/admin/ip-bans` | `{ userId, reason, days: 1..365 }` — refuse new sign-ups from that user's sign-up network. `409` when the account has no recorded network (created before 2026-12-16). Returns `{ ipBan }` without the hash. CSRF required. |
| `GET` | `/api/admin/ip-bans` | Unexpired network bans with `accountCount`; no hashes. |
| `DELETE` | `/api/admin/ip-bans/:id` | Lift a network ban. CSRF required. |

Details and caveats (shared networks, `IP_HASH_SECRET` rotation): [User and Admin Management §13](../07_business_process/02_user_and_admin_management.md).

**Content moderation**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/posts` | List all posts with pagination. |
| `DELETE` | `/api/admin/posts/:id` | Delete any post. CSRF required. A registered author (verified email) is told by email afterwards (`server/postRemovalEmail.ts`, since 2026-12-27); nobody else is told. |

**User reports**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/reports` | List user reports. Supports `?status`, `?limit`, `?offset`. |
| `GET`, `POST` | `/api/admin/reports/:id/evidence` | Audited snapshot. GET returns 403 for outside assignments. POST with CSRF and `{ purpose }` of `handoff`, `safety`, `appeal` or `audit` records the reason before returning the snapshot. Personal conflicts prevent both methods. |
| `POST` | `/api/admin/reports/:id/emergency-hold` | CSRF, `{ reason, confirmed: true }`. One-hour protective pause for an urgent pending case. Returns 201 with `expiresAt` and `reviewId`. |
| `GET` | `/api/admin/approvals?offset=0` | Eligible pending reviews, 20 per page. Super admins may add `history=emergency` to see intervention history. |
| `GET` | `/api/admin/approvals/:id` | Audited review details and a staff-bound `viewId` valid for 30 minutes. |
| `POST` | `/api/admin/approvals/:id/decision` | CSRF and `{ viewId, approve, note, confirmed: true }` with a boolean decision and 10–500 character note. Bulk and lift approvals expire after 24 hours. Emergency review stays open after hold expiry. See [safeguards](../07_business_process/01_moderation_workflow.md#29-preventive-moderator-safeguards). |
| `PATCH` | `/api/admin/reports/:id/action` | Admin and CSRF required. Ordinary actions are `dismiss`, `warn_user`, `restrict_user` (72 hours), `suspend_user` (7 days, routine cases only) and `ban_user` (permanent). For a different penalty, supply a reason in `adminNotes` (500 characters). See [moderator guidance](../07_business_process/01_moderation_workflow.md#23-actions). |

**Post reports**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/post-reports` | List post reports. Supports `?status`, `?limit`, `?offset`. |
| `PATCH` | `/api/admin/post-reports/:id/action` | Use `dismiss`, `review` (close without deleting) or `delete_post`. CSRF required. `delete_post` emails a registered author (verified email) after the decision is saved; see `DELETE /api/admin/posts/:id`. |

**Trivia management**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/trivia/questions` | List trivia questions with filtering (`?interest`, `?difficulty`, `?isActive`, `?status` ∈ `published`/`pending_review`/`rejected`, `?page`, `?limit`). |
| `GET` | `/api/admin/trivia/questions/:id` | Get a single trivia question. |
| `POST` | `/api/admin/trivia/questions` | Create a trivia question. CSRF required. |
| `PUT` | `/api/admin/trivia/questions/:id` | Update a trivia question. CSRF required. |
| `POST` | `/api/admin/trivia/questions/:id/review` | Review queue: approve (→`published`) or reject (→`rejected`) an AI-generated question via `{ decision: 'approve' \| 'reject' }`. Logs `trivia_approve`/`trivia_reject` admin action. CSRF required. |
| `DELETE` | `/api/admin/trivia/questions/:id` | Soft-delete a question; `?permanent=true` for hard delete (requires `super_admin`). CSRF required. |
| `POST` | `/api/admin/trivia/questions/bulk` | Bulk-import an array of trivia questions. CSRF required. |
| `GET` | `/api/admin/trivia/stats` | Get question count statistics grouped by interest/difficulty. |

**SupportBot management**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/admin/support/bug-reports` | List bug reports. Supports `?status`, `?priority`, `?page`, `?limit`. |
| `PATCH` | `/api/admin/support/bug-reports/:id` | Update a bug report (status, priority, admin notes). CSRF required. |
| `GET` | `/api/admin/support/feature-requests` | List feature requests. |
| `PATCH` | `/api/admin/support/feature-requests/:id` | Update a feature request. CSRF required. |
| `GET` | `/api/admin/support/faqs` | List all FAQ entries. |
| `PATCH` | `/api/admin/support/faqs/:id` | Update a FAQ entry. CSRF required. |
| `GET` | `/api/admin/support/question-counts` | `{ asked, unanswered, since }`: how often SupportBot was asked a question and how often it had no answer. Counts only, no text and no account. `support` permission. |

---

## WebSocket Protocol

### Endpoint

```
ws://localhost:5000/ws        (development)
wss://yourdomain.com/ws       (production)
```

### Authentication

The WebSocket connection is authenticated using the `sessionToken` httpOnly cookie. Browsers automatically include cookies in the WebSocket upgrade request. The server parses the `Cookie` header on upgrade, validates the session token against the database, and checks if the user is banned. If any check fails, the connection is closed with code `1008`.

In production, the server also validates the `Origin` header against `runtimeOrigins`. In development, unrecognised origins are logged but allowed.

### Connection lifecycle

1. Client opens `new WebSocket(wsUrl)` — no explicit auth parameters needed.
2. Server validates session cookie and ban status.
3. If valid, server sends `{ type: "authenticated", userId }`.
4. Client starts using the connection.
5. On disconnect, the web client reconnects with back-off (first retry 1–5 s, then exponential to a 60 s cap, ±50% jitter) and keeps trying indefinitely; it retries at once when the browser comes back online or the tab becomes visible.

### Heartbeat

The client sends `{ type: "ping", timestamp: <ms> }` every 30 seconds. The server responds with `{ type: "pong", timestamp: <ms> }`. If 3 consecutive pings go unanswered the client closes the connection to trigger reconnection.

**Reconnecting in the mobile app.** Waits grow from 1 s (±12.5% jitter) and never reach more than 5 s while the app is on screen; off screen they grow to about a minute. Coming back to the app tries at once. An attempt the server has not let in (`authenticated`) within 15 s is given up and tried again. Until 2027-01-01 the long waits applied on screen too: after 15 s of airplane mode a Pixel was online again in 3 s, but the app waited up to 17 s before its next try.

**The mobile app also checks the connection after every send** (`checkConnection` in `mobile/src/contexts/WebSocketContext.tsx`, since 2027-01-01). On a weak link the connection can look open while nothing comes through, and iOS moves new HTTP requests to mobile data but not this connection: two bot replies were 20 and 25 s late on an iPhone. If no frame of any kind arrives within 1.5 s of a send the app sends a `ping`; if still nothing has come after 5 s in all, it gives that connection up without waiting for it to close, connects again and reloads the open chat at once over HTTP. The `ping` is held back because every frame counts towards the limit of 30 a minute.

### Several devices at once

Since 2027-01-02 a person may be in the app and on the website at the same time, or in several tabs, and every one of them is live (`server/liveConnections.ts`). Before, there was room for one connection per person: a second closed the first, both clients answered that by connecting again, and so on every few seconds. Each new connection reloads the chat, so app and website together used up the account's 400 requests per 15 minutes in about four and a half minutes, two browsers in three and a half.

- **Everything live goes to all of a person's connections** (`sendToUser`): messages, bot replies, typing, read ticks, friend and duel events. Answers to one frame (`messageSent`, `error`, duel questions) go only to the connection that sent it.
- **What a person writes on one device shows on their others** as a `newMessage` whose `senderId` is their own (`showOnOwnDevices`). Installed app versions already put that into the chat, without a banner; the website plays no sound for it. The app that sent a message over HTTP is left out.
- **Reading a chat on one device** sends the others `conversationRead`, and the unread dot goes. The website handles it; the app ignores it up to build 13.
- **A device has one connection.** The app is known by its sign-in (the `token` in the URL), a tab by the `tab` name it sends (`/ws?heartbeat=1&tab=...`, new with every page load). When one of them connects again, its earlier connection is closed with `1000` ("Replaced by a newer connection"), so one that died unnoticed does not count as on screen for the next 90 seconds.
- **At most 6 per person,** because each one's pings count towards the person's 30 frames a minute. The oldest is closed with `4001`. The website then waits until its tab is looked at or clicked, instead of pushing out the next one.
- **A connection is checked only when it opens,** so ending a sign-in must end its connections (`endLiveSessions`): sign-out, password reset, linking an email (the other sign-ins), account deletion by the person or an admin. They are closed with `1008` ("Session ended"): the app and the website stop connecting, and the website asks for the unread count once, whose `401` takes it to the sign-in page. A ban and a safety review close all connections. New code that deletes sessions must do the same.
- **A hidden website tab marks nothing as read** and loads nothing for a message that arrives; it does both once when it is looked at again. The same after a lost connection, because loading a chat marks it read.

**Requests.** Every open device makes its own requests for a message out of the one budget of 400 per 15 minutes. Measured in a quick TriviaBot game (2027-01-02, per answer): the app 2, the website 1.2 (2.1 before), so both together last for about 126 answers in 15 minutes, the website alone for about 340. The website leaves the unread count alone for a message in the chat in front of the person and for their own (`refreshForMessage`, `refreshAfterRead` in `client/src/lib/chatLists.ts`). Keep this in mind before adding a request.

The app marks nothing read while it is off screen or the phone's screen is off: React Native stops its timers there (Android emulator, 24 messages over several minutes each way; all became read when the app was shown again).

Pinned by `tests/integration/severalDevices.test.ts`, `tests/unit/liveConnections.test.ts`, `tests/unit/severalDevicesWeb.test.ts` and `tests/unit/chatRequestsWeb.test.ts`.

### Client → Server message types

| `type` | Payload | Description |
|--------|---------|-------------|
| `ping` | `{ timestamp }` | Heartbeat ping |
| `appState` | `{ active: boolean }` | The app says whether it is on screen, the website whether its tab is visible (since 2027-01-02; on a change only, at most once in 10 s). A new message goes out as an FCM push as well unless **one** of the person's connections is on screen: a website tab in front of them keeps the phone silent, a hidden one does not. A connection that never sends it counts as on screen (older apps), and every new connection starts that way. A frame whose `active` is not a boolean is ignored. No reply. `server/pushPresence.ts`. |
| `typing` | `{ receiverId: string, active?: boolean }` | "… is typing". Passed on to `receiverId` as the server→client `typing` frame, only when the two already have a conversation, neither ignores the other and the receiver is connected. `active` defaults to `true`; `false` means the person stopped. A refusal is silent (no error frame), so the sender learns nothing from it. Counts against the per-user frame limit (30/min); the mobile app sends at most one every 5 s while typing. |
| `sendMessage` | `{ receiverId: string, content: string, replyToId?: string }` | Send a chat message (max 5 000 chars). Rate-limited. Delivers to receiver if online; also triggers an FCM push if the receiver is offline or their app is not on screen. Also handles TriviaBot and SupportBot commands. `replyToId` answers one particular message, with the same rule as `POST /api/messages`; the `newMessage` and `messageSent` frames carry the `replyTo` quote. |
| `duelGetQuestion` | `{ duelId: string }` | Request the caller's next unanswered duel question (mirrors `GET /api/duels/:id/next`). **Participant-only** — a non-participant gets `{ type: "error", message: "Not your duel" }` (parity with the REST 403). |
| `duelAnswer` | `{ duelId: string, questionId: string, selectedAnswer: string }` | Submit a duel answer over WebSocket (mirrors `POST /api/duels/:id/answer`). **Participant-only** (same error as above). Both duel WS messages are throttled by the per-user WebSocket rate limiter (30/min), matching the REST `duelLimiter`. |
| `voiceNoteOffer` | `{ toUserId, offerId, durationSec, sdp }` | Initiate a P2P voice-note call. The server relays the SDP offer to the recipient if they are online; replies `voiceNoteUnavailable` otherwise. **No audio ever passes through the server.** **Phase 1 note:** voice is disabled server-side (see below). |
| `voiceNoteAnswer` | `{ toUserId, offerId, sdp }` | Receiver accepts and sends back their SDP answer; relayed to the sender. |
| `voiceNoteReject` | `{ toUserId, offerId }` | Receiver declines; the server relays the rejection and writes a `declined` outcome marker. |
| `voiceNoteCancel` | `{ toUserId, offerId }` | Sender cancels before the receiver answers; relayed to the receiver, no marker written. |
| `voiceNoteIce` | `{ toUserId, offerId, candidate }` | Relay an ICE candidate to the other peer (opaque to the server). |
| `voiceNoteResolve` | `{ offerId, outcome }` | Sent by the **receiver only** once the transfer is complete (outcome `accepted`) or definitively failed (outcome `missed`); the server writes the terminal outcome marker. The server derives sender and receiver from its short-lived offer registry. |

### Server → Client message types

| `type` | Payload | Description |
|--------|---------|-------------|
| `authenticated` | `{ userId }` | Sent once after successful connection authentication |
| `pong` | `{ timestamp }` | Heartbeat response |
| `newMessage` | `{ message: Message & { sender: User } }` | Incoming chat message (real-time delivery to recipient), or one's own message written on another device (`senderId` is the person's own): show it, do not announce it |
| `messageSent` | `{ message: Message }` | Confirmation to the sender that their message was persisted |
| `conversationRead` | `{ userId: string }` | Sent to all of a person's own connections when they have just read `userId`'s messages on one of them, so the unread dot goes everywhere. Only when something was newly read. The website reloads its chat list and unread count; the app ignores it up to build 13. |
| `typing` | `{ senderId: string, active: boolean }` | The person `senderId` is typing in their conversation with this user, or has stopped. The mobile chat shows its typing indicator for that person and hides it on `active: false`, when their message arrives, or by itself after 8 s without a further signal. The web client does not send or show it yet. |
| `messagesRead` | `{ readerId: string }` | Sent to a **sender** when `readerId` has just read their messages, so an open chat shows "read" at once. Sent only when something was newly read (opening the conversation, `POST /api/messages/:userId/read` or `PUT /api/messages/:messageId/read`), only to the sender, and only while they are connected. It carries nothing the sender could not already see by reloading the chat. The mobile and web chats mark their own messages to `readerId` as read when it arrives. |
| `friendsChanged` | `{ userId: string }` | `userId` asked to be friends, accepted, or withdrew a request: read the friend state with them again. Not sent for a decline or an ended friendship; see Friends above. |
| `error` | `{ message: string }` | Error response (rate limit, invalid content, auth failure, etc.) |
| `duelQuestion` | `{ duelId, question }` | Response to `duelGetQuestion` — the next question with server-set reveal timestamp. |
| `duelAnswerResult` | `{ duelId, accepted, isCorrect, pointsAwarded, runComplete, basePoints, speedBonus, secondsLeft, correctAnswer }` | Response to `duelAnswer` (same shape as the REST `POST /api/duels/:id/answer`). |
| `duelChallenge` | `{ duelId, from }` (`from` = challenger username) | Pushed to the opponent when a new direct challenge is created, or when it becomes their turn in an async duel. |
| `duelOpponentProgress` | `{ duelId, from }` (`from` = answering player's username) | Pushed to the opponent after each answer the player submits over WebSocket (not only at run end). |
| `duelComplete` | `{ duelId, winnerId }` (`winnerId` null on a draw) | Pushed to both players when the last answer completes the duel (sent from the REST and WebSocket answer paths; not sent on expiry). |
| `voiceNoteOffer` | `{ fromUserId, offerId, durationSec, sdp }` | Relayed to the intended recipient; `fromUserId` is set by the server. |
| `voiceNoteAnswer` | `{ fromUserId, offerId, sdp }` | Relayed to the sender after receiver accepts. |
| `voiceNoteReject` | `{ fromUserId, offerId }` | Relayed to the sender when the receiver declines. |
| `voiceNoteCancel` | `{ fromUserId, offerId }` | Relayed to the receiver when the sender cancels. |
| `voiceNoteIce` | `{ fromUserId, offerId, candidate }` | ICE candidate relayed between peers. |
| `voiceNoteUnavailable` | `{ offerId, reason: "offline" \| "busy" }` | Sent back to the **sender** when the recipient is not connected. |

> **Phase 1 — Voice disabled (fail-closed):** `server/entitlements.ts#hasVoiceAccess` returns `false` for all users in Phase 1. While this is the case: a `voiceNoteOffer` is answered immediately with `voiceNoteUnavailable` (no offer is relayed); a `sendMessage` carrying `audioData` (legacy audio-message path) is rejected with an `error` response. No voice audio flows — the signaling and audio-message paths both fail closed. Voice turns on in Phase 2 when SSLCommerz fiat payment wires the `voiceUnlocked` entitlement (see `docs/superpowers/specs/2026-07-03-tiered-access-voice-monetization-design.md` §4a).

> **Offline nudges**: When the target player is not connected, `duelChallenge` and `duelComplete` events are delivered via FCM push notification instead.

> **Voice-note audio routing**: Audio bytes travel exclusively peer-to-peer over a WebRTC `RTCDataChannel`. The server only relays SDP/ICE signaling messages and writes a no-audio outcome marker (a `messages` row with `messageType='voice-note'`, `content` = `accepted`|`declined`|`missed`, `audioDuration` set, `audioData` null). Audio is never stored server-side or in browser storage and plays exactly once — there is no replay after a page refresh.

### Message routing

When the server receives a `sendMessage` event:

1. Validates content (not empty, max 5 000 chars).
2. Applies per-user rate limiting (`checkWebSocketRateLimit`).
3. Checks if receiver is a bot (`isBotUser`). If so, routes to `handleTriviaBotMessage` or `handleSupportBotMessage`.
4. Checks if receiver has ignored the sender.
5. Sanitises and persists the message via `storage.createMessage`.
6. Looks up the receiver's open connections (`server/liveConnections.ts`):
   - **Online**: sends `{ type: "newMessage", message }` to each of them.
   - **Offline, or none of them on screen** (`receiverWantsPush`, fed by the `appState` frame): calls `sendMessageNotification` (FCM push notification). A phone keeps its connection for a while after the app leaves the screen, so "no connection" alone left a backgrounded app with no notification.
7. Sends `{ type: "messageSent", message }` back to the connection it came from, and the message to the sender's other devices.

### When the socket is down (web)

Since 2026-12-16 the web chat (`client/src/components/chat/ChatWindow.tsx`, rule in `client/src/lib/chatSendRoute.ts`) keeps working without the WebSocket in a chat with a **person**: it sends through `POST /api/messages` (the server delivers it live or by push) and reloads the conversation every 10 seconds until the socket is back. A **bot** chat waits for the socket, because TriviaBot and SupportBot reply only over it. Before this, sending was disabled in every chat ("Connection failed - Refresh page").

### Unread count

Messages saved within one millisecond keep their order (`storage.createMessage` gives each its own, since 2027-01-02): a history is sorted by time and then by a random id, so TriviaBot's pairs could change places when the chat was loaded again.

Unread message counts are not pushed over WebSocket. Both clients ask `GET /api/messages/unread/count` again after a message arrives (the website also every 60 s), and mark an open chat read with `POST /api/messages/:userId/read`, which covers every message from that person.

**Keep this cheap.** These calls share the account's 400 requests per 15 minutes (`apiLimiter`) with almost everything else, so a busy chat that wastes them locks every tab. Until 2026-12-30 one TriviaBot answer cost about 20 requests in the app and 11 on the website, and about 20 answers were enough. Now it costs 2 (plus the message itself): one read for a burst of messages (500 ms), then one refresh of the lists (1 s), and a conversation list hidden under a chat reloads only when it is shown again. On a message, call `refreshChatLists(queryClient)` in the app (`services/chatLists.ts`) and `refreshForMessage` on the website (`lib/chatLists.ts`), which leaves the unread count alone when the message cannot have changed it; do not invalidate the two lists directly. Pinned by `mobile/src/screens/main/chatRequests.test.tsx` and `tests/unit/chatRequestsWeb.test.ts`.

---

## Error codes

Standard HTTP status codes are used throughout. Common patterns:

- `400` — validation failure (invalid input, missing required fields)
- `401` — not authenticated (no session cookie or expired session)
- `403` — forbidden (banned user, CSRF failure, insufficient permissions)
- `404` — resource not found
- `409` — conflict (duplicate username, already reported)
- `500` — internal server error (sanitised message in production)

## Conversation privacy and moderation

| Method | Route | Behaviour |
|---|---|---|
| GET / PUT | `/api/users/me/dm-privacy` | Own authenticated session. PUT accepts only `{allowNewDms: boolean}`. Defaults to true. |
| POST | `/api/messages/:messageId/dismiss-prompt` | Only the recipient of an eligible recent message. Mutes ordinary prompts from that sender for seven days. |
| GET / POST | `/api/ban-appeal` | Current session only. GET returns the active ban’s version, policy, expiry, status and instructions or null. POST accepts only `version` and a 10–1,000 character `statement`. CSRF required. One submission per eligible ban. |
| GET | `/api/admin/ban-appeals?offset=0` | Admin session. Up to 20 pending appeals, oldest first, with `more`. Statements are excluded. |
| GET | `/api/admin/ban-appeals/:id` | Audited detail with original reason, statement and review mode. |
| POST | `/api/admin/ban-appeals/:id/decision` | Admin and CSRF. Send `outcome` of `lifted` or `upheld`, `confirmReview: true` and `solo: true` only for the sole super admin exception. A stale appeal or unauthorized reviewer receives 409. |
| GET | `/api/admin/staff-alerts/count` | Super admins only, no-store. Returns the caller's visible open count without names. All staff alert endpoints exclude the caller's own alerts. |
| GET | `/api/admin/staff-alerts?stage=open&offset=0` | Super admins only, audited and no-store. Scans recent activity. Returns up to 20 open or closed items, `more`, `open` and current thresholds. Administrator rules include `exports`, `permissions` and `requests`. See [staff alerts](../07_business_process/01_moderation_workflow.md#28-staff-alerts). |
| GET | `/api/admin/staff-alerts/:id` | Super admins only, audited and no-store. Returns the triggering threshold, up to 50 contributing audit references, fixed labels, available account links, any finding and a reviewer-specific `viewId`. Administrator events may include `staffTarget` (affected moderator username) or `exportRows` (generated row count). |
| POST | `/api/admin/staff-alerts/:id/resolve` | Super admins only, CSRF. Send a matching `viewId` from the last 30 minutes, `confirmed: true`, `note` (1–500 characters) and `outcome` of `expected`, `inconclusive` or `addressed`. Stale or competing reviews return 409. |
| POST | `/api/admin/staff-alerts/thresholds` | Super admins only, CSRF. Send the full `previous` and `thresholds` objects plus `confirmed: true`. Range and minimum sample checks apply, with 409 on conflicting changes. Include `exports`, `permissions` and `requests` as integers from 2 through 50 in both objects. |
| GET | `/api/admin/quality-reviews?stage=pending&offset=0` | Eligible reviews, oldest first, 20 per page with stage counts and `more`. The `approved` stage includes owner and deadline information and is restricted to assigned work for ordinary moderators. Super admins can also select `escalated` or `closed`. See [independent quality reviews](../07_business_process/01_moderation_workflow.md#26-independent-quality-reviews). |
| GET | `/api/admin/quality-reviews/alerts` | Super admins only. Counts of escalations, approved follow-ups, overdue corrections, unassigned corrections and cases without an eligible independent reviewer. |
| GET | `/api/admin/quality-reviews/:id` | Audited view of an opaque review ID. Returns `viewId`, reasons, comment and retained evidence. Pending cases hide findings and underlying IDs. Super admins see findings, eligible correction options and staff, execution proof and change history as applicable. Assigned moderators receive a limited task view. |
| POST | `/api/admin/quality-reviews/:id/assessment` | CSRF. Send `viewId`, `assessment`, `note` (1–500 characters) and `confirmed: true`. Returns stage, original action and selection reason after recording the assessment. The reviewer needs a matching view from the preceding 30 minutes. Stale or competing submissions return 409. |
| POST | `/api/admin/quality-reviews/:id/resolution` | CSRF and a current view, note and confirmation required. Super admins can `keep`, close as `inconclusive`, or `approve` with `ownerId` and `kind` (`lift`, `ban`, `suspend`, `remove`, `addendum`). On approved work, use `reassign` with `ownerId` (also `kind` for legacy approvals), `withdraw` or `complete` with verified execution. Only the assigned owner can submit `addendum` for a note-only task. See [verification rules](../07_business_process/01_moderation_workflow.md#27-correction-tracking-and-verification). |
| GET | `/api/admin/moderation/accountability?days=30` | Super admin only, audited and no-store. Accepts 7, 30 (default) or 90 rolling days. Returns `asOf`, `days`, `totals`, per-moderator counts and grouped decisions by category, recommendation and applied penalty. A null moderator means unattributed. Excludes case IDs, evidence, notes and appeal statements. Returns 503 if the view cannot be logged. See [metric definitions](../07_business_process/01_moderation_workflow.md#25-moderator-accountability). |
| GET | `/api/admin/moderation?offset=0&deadline=all` | Admin session. Up to 20 pending cases with `dueAt` and `deadline`, global counts including `soon` and `overdue`, oldest case, pause state and integration status. The default `all` sorts by priority first. Choose `soon`, `overdue`, `mine` or `attention` to filter before pagination and sort by earliest deadline. Counts for `mine` are specific to the signed-in moderator. Items and the oldest case include `confirmedCount` only for non-pilot reports with at least two confirmed cases in the past 90 days. |
| POST | `/api/admin/moderation/:kind/:id/work` | Admin session and CSRF. Send `action` of `claim`, `renew`, `release` or `escalate`. The kind is `user` or `post`. Returns updated `work` or 409 for a conflict. A second review needs another staff account. Pilot escalation stays on the existing evidence-gated action route. |
| GET | `/api/admin/moderation/:kind/work?ids=…` | Admin session, no-store. Up to 20 comma-separated UUIDs. Returns `id` and `work` for pending reports only. Eligible user reports include refreshed `guidance`. |
| GET | `/api/admin/moderation/:kind/:id/activity` | Admin session, no-store. Up to 50 staff events, newest first. Each includes `actor`, `event` and `at`. |
| GET | `/api/admin/moderation/deadlines` | Admin session, no-store. Returns only global `overdue` and `soon` counts for the other admin tabs. |
| GET | `/api/admin/users/:id/risk-timeline?scope=all` | Admin session, audited, no-store. Returns current access, up to 25 newest events and `next`. Pass the URL-encoded `next` as `cursor` until null. Scopes are `all`, `reports`, `actions` and `confirmed`. The account-wide `confirmedCount` covers the past 90 days across pages and filters. The `confirmed` scope returns qualifying review events with `confirmedAction` set to `warn`, `restrict`, `suspend`, `ban` or `delete_post`. Optional `caseId` filters to one report UUID on this account before pagination. An unrelated UUID returns no events. Linked pending cases include `priority`, `dueAt` and `deadline`. Returns 503 if the audit cannot be recorded. |
| PUT | `/api/admin/moderation/pauses` | Super admin only. Send `{feature, minutes}`. Feature is one of `registrations`, `conversations`, `posts`, `comments`, `friendRequests`. Minutes can be 15, 60, 360, 1440 or 0 to resume. |
| GET | `/api/admin/moderation/pilot` | Super admin only. Returns status, configured release, job counts and aggregate closed-case feedback by release. No evidence or case IDs. |
| PUT | `/api/admin/moderation/pilot` | Super admin with CSRF. Send `{"release":{"model":"...","version":"..."}}` matching the configured release or `{"release":null}` to stop. A mismatch returns 409. |
| GET | `/api/admin/moderation/observations` | Admin session, no-store. Returns `mode` of `off`, `unconfigured` or `enabled`. Only super admins receive `stats` when enabled. |
| POST | `/api/admin/moderation/:kind/:id/summary` | Admin request for a pending `user` or `post` case. Optional local review. Five requests per admin per minute. Returns 503 while observation is configured. |
| GET | `/api/admin/reports` and `/api/admin/post-reports` | Optional `id` filters the list to a specific case. Pending rows include `work` with the current owner, claim expiry and second-review status. |

Writes use the corresponding session's CSRF token. Opening a human conversation, HTTP sends and WebSocket sends all enforce reply-only privacy. A closed inbox returns HTTP 403 with “this user doesn't accept direct message”. A paused feature returns 503. Socket error frames for these refusals carry the message, receiverId and optional clientId for rollback. The recipient's history and newMessage payload may include `safetyPrompt` set to `language`, `threat` or `boundary`. The last value indicates a renewed private prompt after a recent request to stop. The sender's receipt omits this field.

Use `Suspected underage account` as a reason on a user report to send the case to the urgent queue. This never creates a hold by itself.

The server rejects withheld submissions and paused-account requests with HTTP 403 and `code: "SAFETY_REVIEW"`. A WebSocket sends an error frame with this code, then closes with 1008. A failed pre-publication check returns `SAFETY_UNAVAILABLE` (HTTP 503). Contradictory signup text returns 403 with `SAFETY_SIGNUP`. A hold case accepts only `dismiss` or `ban_user` through the authenticated admin action endpoint. A concurrent second decision returns 409.

For server-created `pilot` cases the user report action endpoint requires an audited evidence view and `feedback` containing `category` from `shared/moderationPilot.ts` and `language` from `shared/moderationObservation.ts`. An `escalate` action omits feedback and requires a different moderator to finish. The remaining actions are `dismiss`, `warn_user`, `restrict_user` and `ban_user`. Only a human finding of a violation can support enforcement. Pilot cases reject `observation`, `flagAssessment` and local summaries.

For an eligible pending contact case, `GET /api/admin/reports/:id/contact-review` requires an audited view of that case’s current evidence within 30 minutes. It returns a distinct conversation count, the number of distinct nonfriend accounts asked their age, up to 20 other case references and temporary limit status. Use the evidence endpoint separately for each exchange. `POST` to the same contact-review path with CSRF, `otherId` and `confirmedSeparateConcerns: true` applies a replies-only restriction for up to 24 hours. The same moderator must have viewed both snapshots. Ineligible pairs, stale views and retries return 409. Neither case closes on application.

An open automatic **Possible ban evasion** report includes an `evasion` object in the admin list while the original ban is active. It contains `username`, `bannedAt` and a nullable `limitUntil`. The report description explains the signal. These reports accept `dismiss` or `ban_user`. A ban requires `flagAssessment: "confirmed"` and nonempty `adminNotes` documenting independent evidence. A stale ban or closed case returns 409. Dismissal expires only the associated limit.

Eligible pending user reports include `guidance` with a fixed `category`, same-category `prior` count over 90 days and `recommended` action. Send `expectedGuidance` from `guidanceKey` in `shared/enforcement.ts` when confirming enforcement. The server recomputes guidance inside the decision transaction. A stale value returns 409. An override without a reason returns 400 even if the client omitted the expected value. Dismissals never require an override. An active ban cannot be replaced through ordinary report actions.

For non-pilot cases both `PATCH /api/admin/reports/:id/action` and `PATCH /api/admin/post-reports/:id/action` accept an optional `observation` object with exactly `judgment` and `language` from `shared/moderationObservation.ts`. Invalid labels return 400. A successful closure can enqueue a [comparison](../06_analytics/03_moderation_observation.md) only when observation is enabled. User cases require an audited evidence view by the resolving admin. The response never includes predictions.

For automatic cases only, `PATCH /api/admin/reports/:id/action` accepts optional `flagAssessment` values `confirmed` or `false_positive`. The latter requires `dismiss`. The admin moderation overview includes `flagQuality` with `confirmed`, `falsePositives` and `unassessed` counts for automatic cases closed in the last 30 days.
