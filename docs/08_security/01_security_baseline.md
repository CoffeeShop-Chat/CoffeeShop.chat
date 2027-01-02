# Security Baseline

This document describes the layered security controls that are active in the GeoWhisper / coffeeshop.chat server today. Every claim here is traceable to source code. If the code and this doc diverge, trust the code.

---

## 1. Security Headers (Helmet + CSP)

All responses pass through a per-request Helmet middleware in `server/index.ts`. A 128-bit cryptographically-random nonce (`crypto.randomBytes(16).toString('base64')`) is generated for each HTTP request and injected into the CSP before the response is sent.

| Header / Directive | Value |
|---|---|
| `Content-Security-Policy – defaultSrc` | `'self'` |
| `Content-Security-Policy – scriptSrc` | `'self' 'unsafe-inline' https://www.googletagmanager.com https://www.google-analytics.com` |
| `Content-Security-Policy – styleSrc` | `'self' 'unsafe-inline' https://fonts.googleapis.com` |
| `Content-Security-Policy – imgSrc` | `'self' data: https: https://api.dicebear.com` |
| `Content-Security-Policy – connectSrc` | `'self' wss: ws: https://*.google-analytics.com https://*.analytics.google.com` |
| `Content-Security-Policy – fontSrc` | `'self' https://fonts.gstatic.com` |
| `Content-Security-Policy – objectSrc` | `'none'` |
| `Content-Security-Policy – frameSrc` | `'none'` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains; preload` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Cross-Origin-Embedder-Policy` | disabled (required for third-party resources) |

In production, inline `<script>` and `<style>` tags in `index.html` are rewritten at serve time by a Node HTML parser to carry the per-request nonce. Every page, the home page included, is served through that rewrite: `server/staticServing.ts` keeps `express.static` from answering `/` and `/index.html` itself. Before 2026-12-16 it did, so the landing page went out without nonces and browsers blocked its inline analytics loader (found when GA4 was switched on; pinned by `tests/unit/staticServing.test.ts`).

> **Production is nonce-only:** `buildScriptSrc` (`server/app.ts`) leaves `'unsafe-inline'` out of `scriptSrc` in production (development keeps it for Vite's hot reload), so an inline script without the nonce does not run. Pinned by `tests/unit/cspScriptSrc.test.ts`.

CORS is restricted to `/api/*` routes only. Allowed origins are built at startup from `ALLOWED_ORIGINS` env var plus hard-coded Replit and custom-domain entries (`geo-whisper-monami.replit.app`, `coffeeshop.chat`). In production, requests with an unknown `Origin` header are rejected.

HTTPS redirect is enabled in production unless `DISABLE_HTTPS_REDIRECT=true`. The server sets `trust proxy 1` for correct IP resolution behind a reverse proxy. (A review of whether `DISABLE_HTTPS_REDIRECT` should remain available in production is deferred to host selection.)

The redirect does **not** reflect the client-supplied `Host` header (open-redirect guard, CWE-601). The requested host is validated against an allow-list (`allowedRedirectHosts`, derived from the same CORS origin allow-list); an unknown or spoofed host falls back to a canonical host (`CANONICAL_HOST`, default `coffeeshop.chat`) rather than being echoed into the `Location`. Source: `server/app.ts`; covered by `tests/integration/https-redirect.test.ts`.

---

## 2. Multi-Tier Rate Limiting

All limiters use `express-rate-limit` with `standardHeaders: true` and `legacyHeaders: false`. State is stored in PostgreSQL (the `rate_limits` table) for the WebSocket path; HTTP limiters use the default in-process store.

Source: `server/security.ts`

| Limiter | Window | Max | Applies to |
|---|---|---|---|
| `apiLimiter` | 15 min | 400 requests | General API endpoints (**per account**) |
| `createUserLimiter` | 60 min | 50 per IP by default | Account creation, including unsuccessful attempts |
| `signupClientLimiter` | 60 min | 5 per cookie | Account creation, including unsuccessful attempts |
| `messageLimiter` | 1 min | 30 | Message sends (**per account**) |
| `postLimiter` | 15 min | 10 | Post creation (**per account**) |
| `commentLimiter` | 15 min | 20 | Comment creation (**per account**) |
| `likeLimiter` | 15 min | 60 | Likes and unlikes together (**per account**) |
| `reportLimiter` | 60 min | 10 | User/post reports (**per account**) |
| `ratingLimiter` | 60 min | 20 | Rating submissions (**per account**) |
| `friendRequestLimiter` | 60 min | 30 | Friend requests (**per account**) |
| `duelLimiter` | 1 min | 30 | Duel create / answer / rematch (**per account**) |
| `passwordResetLimiter` | 60 min | 3 per IP | Admin password resets |
| `userResetLimit` | 60 min | 3 per email, 30 per IP | User password resets |
| `linkEmailLimiter` | 60 min | 5 | Email linking (**per account**) |
| `userMagicLinkLimit` | 60 min | 5 per email, 50 per IP | Magic links |
| `loginLimiter` | 15 min | 10 per IP | Admin authentication |
| `userLoginLimit` | 15 min | 10 per email, 100 per IP | User login |
| `inviteValidateLimiter` | 1 min | 20 | Invite-code validation (`POST /api/invite/validate`) — prevents brute-force code enumeration |
| `joinCheckLimiter` | 1 min | 10 | Nearby pre-check (`POST /api/join/check`) — slows probing of the venue position |
| `inviteRequestLimiter` | 60 min | 3 | Self-serve invite requests (`POST /api/invite/request`), keyed per IP. `skipFailedRequests: true` — a `400` (malformed body) does not consume the budget, only requests that pass validation and attempt a write count, so retrying a typo isn't punished |

**Per-account limits.** Signed-in accounts each get an independent budget. The normal shared IP ceiling is 50 times that budget. HTTP messages and user/post reports each have an additional pool of 2,000 first attempts per IP per window, one per established account with a known creation time. Repeat attempts, fresh accounts and overflow use the normal budget. Each process tracks its own limits. Requests refused at the account limit do not consume the shared reserve. Unauthenticated calls to these routes still share one IP budget.

**Shared addresses.** The signup cookie lasts one hour and is scoped to `/api/users/anonymous`. It holds a random identifier, with no device fingerprint. Clients can clear or omit it. The separate IP ceiling (`SIGNUP_LIMIT_PER_HOUR`, default 50) bounds that traffic and can still affect busy shared networks. A positive integer overrides the default on restart. Public authentication uses a process-local HMAC of the trimmed, lowercased email, including unknown addresses, with a separate network limit. Admin limits are independent. See `tests/unit/sharedNetwork.test.ts` and `tests/unit/signupLimit.test.ts`.

**Human check at sign-up (Cloudflare Turnstile).** Off until `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are both set; then no account is created without a token Cloudflare confirms for this host name and the action `signup` (`server/turnstile.ts`). Fails closed on every doubt. Cloudflare is contacted only when someone presses the last sign-up button, and `script-src` / `frame-src` name it only while the check is on. It raises the cost of automated sign-ups; it does not stop a person, or a paid solving service, so the limits above and the first-day rules below still matter. Pinned by `tests/unit/turnstile.test.ts` and `tests/integration/signupHumanCheck.test.ts`.

**Backups.** Production dumps hold everything the database holds, including locations and messages. `deploy/backup.sh` encrypts each one with `age` to a public key (`BACKUP_AGE_RECIPIENT`) before it is written, so neither the copy on the server's disk nor the copy in OneDrive is readable without the private key, which is kept off the server. This protects the copies; it does not protect the live database on the same machine. The script fails closed: with no key configured it writes nothing unless `BACKUP_ALLOW_PLAINTEXT=yes`. After each upload it reads the copy back from the remote and compares it before pruning anything, and `deploy/backup-check.sh` emails the operator when a night passes without a complete backup.

**Admin panel address.** The panel is served at the server's `ADMIN_PANEL_PATH` (default `/admin`). A custom value is kept out of the client bundle, `robots.txt`, the startup log and every page except the one served at that address (`server/adminPanelPath.ts`). Treat this as a reduction in scanner noise only — the address is not a secret once anyone has used it. The controls that matter are the admin password (bcrypt), the second sign-in step, the account lockout and `loginLimiter`.

**Admin second sign-in step (required for every admin).** After the password, an admin session is half-open: `admin_sessions.second_step_at` is null, it lasts 10 minutes, and `requireAdmin` refuses it (`401`, `code: "SECOND_STEP_REQUIRED"`). It becomes a full 24-hour session only after a code from an authenticator app (TOTP, RFC 6238: 6 digits, 30-second steps, one step of drift, each step accepted once per secret — `server/totp.ts`) or a single-use backup code. The authenticator secret is stored AES-256-GCM-encrypted and the 10 backup codes as HMAC-SHA-256, both keyed by `ADMIN_TWO_STEP_KEY` from the server's settings (`server/adminTwoStepSecrets.ts`), so a database copy holds nothing usable. In production, no valid key means admin sign-in answers `503` — it fails closed. Set-up, new backup codes, moving to a new phone, signing in with a backup code and a reset are audit-logged. A password reset does not remove the step; for a lost phone with no backup codes, `scripts/resetAdminTwoStep.ts --email …` on the server clears it and signs that admin out. The sign-in routes of the second step carry no CSRF token (none can be issued before sign-in completes); the admin cookie is `SameSite=Strict`, as for the password login. Design: `docs/superpowers/specs/2026-12-10-admin-two-step-signin-design.md`.

**WebSocket rate limit** (PostgreSQL-backed): 30 messages per minute per user, enforced via `checkWebSocketRateLimit()` in `server/security.ts`. The key is `ws:<userId>`.

**Per-recipient message cap** (PostgreSQL-backed): 15 messages a minute from one account to any one person, key `convo:<senderId>:<receiverId>`, applied on **both** message paths (WebSocket `sendMessage` and `POST /api/messages`) through `withinConversationLimit` in `server/routes.ts`. Until 2026-12-16 only the WebSocket path had it, so the HTTP route allowed 30 a minute to one person (each a push when they are offline). The HTTP path answers `429`.

**First-day rules for new accounts** (since 2026-12-16, `server/newAccount.ts`). With open sign-up an account costs nothing, so what a fresh account can do is what a spammer gets per account. For `NEW_ACCOUNT_HOURS` (default 24) after `users.created_at`:
- at most `NEW_ACCOUNT_MAX_NEW_CONTACTS_PER_DAY` (default 10) **new** conversations in 24 hours; see "Limits on writing to strangers" below.
- no links (`containsLink`: `http(s)://`, `www.`, `t.me/`-style short links and bare domains on a list of common TLDs) in posts, comments, the bio (sign-up, `PUT /api/users/profile`, `PATCH /api/users/me`) or **any** direct message → `400 "Links are available after your first day."`. This covers replies too: until 2026-12-22 only a first message to a stranger was checked, which let a new account say "hi" and then send an off-platform link (founder decision; pinned by `tests/integration/newAccountLimits.test.ts`).
- at most 3 posts per 15 minutes (DB key `newpost:<userId>`), on top of `postLimiter`'s 10.

Registered (email-linked) accounts are **not** exempt: linking an email is free too, so it says nothing about intent, and the window is short. Pinned by `tests/unit/newAccount.test.ts` and `tests/integration/newAccountLimits.test.ts`.

**Links, for every account** (founder, 2027-01-01; `linkRefusal` and `chatOldEnoughForLinks` in `server/newAccount.ts`; pinned by `tests/integration/newAccountLimits.test.ts`). On top of the first-day rule, all `400` over HTTP and an `error` frame over the WebSocket:
- only an account with a **confirmed** email (`users.is_registered`, set by `verifyUserEmail`) may share a link, in posts, comments, the bio or a message. Saving a profile whose bio already held a link, unchanged, still works.
- in a chat, only once `LINK_CHAT_MINUTES` (5) have passed since the **second** of the two people first wrote (`storage.chattingSince`) **and** the other person has sent `LINK_CHAT_REPLIES` (10) messages (`storage.hasSentAtLeast`): a single reply is not a chat. Neither is an env var. Friends are not exempt; bots are. If a conversation is deleted the time starts again.

Links are shown as plain text in both clients. `containsLink` does not take a missing space before a common word for a link ("see you.in an hour"; `MISSING_SPACE`), so a bare `word.today` passes as text; with `https://`, `www.`, a path, a digit, a hyphen or a further dot it is a link.

**Known dangerous sites** (since 2027-01-01, `server/dangerousSites.ts`). A link to a listed site, or to any address under one, is refused from every account wherever `linkRefusal` runs (sign-up bio included; not to bots), even when it is written so that it does not count as a link. The server downloads Phishing.Database's list of active domains (MIT, about 390,000 names) at start and once a day and checks in memory: **no message or link leaves the server**. It fails open: until the first download nothing is refused on this ground, and a failed or implausible download (under 10,000 names) keeps the last list and retries after an hour. Well-known sites listed as a whole by mistake are in `NOT_DANGEROUS`. Limits: a site nobody has reported, a link shortener, and files behind a good site are not seen. `DANGEROUS_SITES_URL` names another list or switches it `off`. Pinned by `tests/unit/dangerousSites.test.ts`.

**Limits on writing to strangers** (all accounts, since 2026-12-26; `checkOutreach` in `server/routes.ts`, both message paths; HTTP `429`, WebSocket an `error` frame). They apply only while the other person has never written back; accepted friends and bots are exempt.
- **New conversations a day:** 10 for a new account, `MAX_NEW_CONTACTS_PER_DAY` (default 40) afterwards. DB key `newcontact:<userId>`, a 24-hour window from the first one.
- **The same message to many people:** at most `REPEAT_MESSAGE_MAX_PEOPLE` (default 5) a day. `server/repeatMessages.ts` hashes (HMAC, `IP_HASH_SECRET`) each link, long number, @handle and email, and the first and last eight words, so changing the name in the greeting does not hide a copy. Texts under eight words without any of these have no such fingerprint and are never refused. DB key `repeat:<userId>:<hash>`. The first refusal of the day files an `auto: repeated_message` flag with the refused text (that text was never delivered); no restriction follows by itself.
- **A short text to many people** (since 2027-01-02, founder): flagged, not refused. "Free coffee today! Claim your coupon now!" has seven words and no link, so the rule above never saw it. `shortTextFingerprint` hashes the whole text when at least five of its words are not greeting or small talk (`SMALL_TALK`, English, Bengali and Banglish). From the person after `REPEAT_MESSAGE_MAX_PEOPLE` the copies are still delivered, and the first one of the day files the same `auto: repeated_message` flag with the delivered message as evidence. An introduction sent to many people can be flagged too; a moderator dismisses it.

The counters are in `rate_limits` rather than counted from `messages`, because a sender can delete a conversation; the first-day cap was counted from messages until 2026-12-26, so deleting a chat gave the allowance back. Known gaps: many accounts sharing one script, look-alike letters from other alphabets, and repeated posts or comments. Pinned by `tests/unit/repeatMessages.test.ts` and `tests/integration/newAccountLimits.test.ts`.

**Location changes** (since 2026-12-16): at most 10 an hour per account (DB key `location:<userId>`), counted across `POST /api/users/location` and `PATCH /api/users/me` (including a city choice, which sets city coordinates) → `429`. Only real changes count (`isLocationChange`: gaining or dropping a location, or moving 1 km or more), so a client re-sending the same position never uses the budget. This stops one account sweeping discovery around the world. There is deliberately no "impossible jump" check: picking a city far away is a normal use. Pinned by `tests/integration/locationChangeLimit.test.ts`.

**Possible ban evasion.** After admission and before issuing a session, `server/banEvasion.ts` checks active bans and records at most one high-priority report per signup. In descending order of strength, the signals are a valid session, the same signup cookie within one hour, or the same signup network plus a substantial matching bio from an account banned within seven days. The last comparison requires 40 characters and 12 distinct letters or digits. A shared address alone never triggers this detector. Cookie and bio matches are review-only. Only the session match applies a replies-only restriction for at most one hour, capped by ban expiry. Expiry, reversal or deletion of the original ban disables enforcement. A moderator can dismiss early. The linked ban reference is removed on resolution.

No new browser identifier or fingerprint is created. The existing signup cookie is digested with a separate purpose prefix under `IP_HASH_SECRET`. An unset secret falls back to a per-process key, so marker matching can miss across restarts or instances. The cleanup job removes expired markers every minute and queries ignore them immediately. No extra copy of a bio or session token is stored. The detector requires active SupportBot for reporting. If detection is unavailable, signup proceeds without this additional restriction and the server logs a diagnostic. Fresh clients without matching signals can pass. Run `npm test -- banEvasion moderationWeb sharedNetwork ipBans openSignupAbuse` on the test database.

**Network bans** (since 2026-12-16): the hashed sign-up IP is stored on each account (`users.signup_ip_hash`) and an admin can refuse new sign-ups from a user's network for 1–365 days (`ip_bans`); refused sign-ups get a generic `403`. See [User and Admin Management §13](../07_business_process/02_user_and_admin_management.md) and [Privacy §1](./04_privacy_and_gdpr.md).

**Network hashing did not work in production until the 2026-12-26 fix.** `server/ipPseudonymization.ts` imported the address parser as `import * as ipaddr from 'ipaddr.js'`. That works under `tsx` and the test runner, but the built server is an ES module with packages left external, where such an import of a CommonJS package has only `default`; `ipaddr.parse` was undefined, the error was caught as "invalid address", and every hash was undefined. Until that fix no account had `signup_ip_hash`, a network ban refused nobody, the same-network panel was empty, the ban-evasion detector's network signal was absent, and security and admin audit rows had no network field. Accounts created before the fix cannot be given a hash afterwards (the address was never kept). The module now uses the default import, logs a `[SECURITY]` error at startup if an ordinary address cannot be hashed, and `tests/unit/ipHashProductionBuild.test.ts` builds the module with the production settings and runs it in plain Node.

**`storage.checkRateLimit` counts exactly** (fixed 2026-12-16): it compares against the UTC wall time Drizzle stores in the `timestamp` column. Before, on a machine whose clock is not UTC, the second call in a window saw the window as expired and restarted at 1, allowing one extra call. Production runs in UTC, so it was exact there.

Account-level lockout (separate from rate limiting) applies after 5 failed password login attempts, locking the account for 15 minutes. Admin accounts have the same 5-attempt / 15-minute rule via `server/adminRoutes.ts`, and wrong second-step codes count in the same counter as wrong passwords; it is cleared only by a complete sign-in, not by the password alone. Admin login (`POST /api/admin/auth/login`) uses the strict `loginLimiter` (10 req / 15 min) rather than the general `apiLimiter`.

---

## 3. Input Validation and Sanitization

All API inputs are validated at the server boundary using Drizzle-generated Zod schemas from `shared/schema.ts`. The following helper functions in `server/security.ts` are applied on top:

- **`sanitizeUsername(username)`** — strips any character that is not alphanumeric, underscore, or hyphen; truncates to 15 characters.
- **`validateUsername(username)`** — enforces the regex `^[a-zA-Z0-9_-]{3,15}$`.
- **`sanitizeText(text, maxLength)`** — removes a `<` that starts something tag-like (`<` + optional spaces + a letter, `/`, `!` or `?`; repeated until none is left) as HTML-injection defence in depth, while lone brackets stay (`<3`, `x > 5`, `U1->U2`; until 2026-12-16 every `<` and `>` was deleted) **plus** C0 control characters, `DEL`, and the byte-order mark (BOM); trims whitespace; truncates to `maxLength` (default 1000). It deliberately **preserves** zero-width joiners (`U+200C`/`U+200D`) so emoji sequences and Indic/Bengali text are not corrupted. Used on message content, post content, bios, report reasons, and post comment content. Primary XSS protection remains the client rendering all such content as plain text (no `dangerouslySetInnerHTML`); `sanitizeText` is defense-in-depth.
- **`validateTextLength(text, min, max)`** — checks trimmed length is within bounds.
- **`validateCoordinates(lat, lng)`** — rejects non-`number` types (prevents string coercion attacks), NaN, and out-of-range values (lat: −90 to 90, lng: −180 to 180).

All database queries use Drizzle ORM parameterized statements. No raw SQL string interpolation is used in the main query paths.

Request body size is capped at 10 MB (`express.json({ limit: '10mb' })`).

---

## 4. CSRF Protection

CSRF tokens are PostgreSQL-backed (`csrfTokens` table, `shared/schema.ts`). See [Authentication and Authorization](./03_authentication_and_authorization.md) for the full token lifecycle.

---

## 5. Session Security

User sessions are stored server-side in the `anonymousSessions` table — the app implements its own custom session-token scheme (there is no `express-session` / `connect-pg-simple`; that dependency and its table were removed). Session tokens are delivered as `httpOnly`, `sameSite=strict` cookies, with `secure=true` in production.

Session duration: **2 hours** (set at creation; expiry is enforced via a parameterized `gt(expiresAt, new Date())` comparison — timezone-safe on non-UTC Postgres). Admin sessions use a separate `adminSessions` table and are set to **24 hours**.

On logout, the session row is deleted from the database before the cookie is cleared, preventing token reuse if the cookie value was captured.

A successful password reset invalidates **all** of the user's sessions (`storage.deleteUserSessions`), so any session token issued before the reset can no longer be used. See [Authentication and Authorization](./03_authentication_and_authorization.md) for the full reset flow.

**Login enumeration resistance:** `POST /api/auth/login` returns a uniform generic 400 for unknown email, wrong password, unverified account, and passwordless accounts. Lock and verification state are disclosed only after a correct password is supplied. bcrypt always runs (using a dummy hash for missing or passwordless accounts) to neutralise timing-based email enumeration. See [Authentication and Authorization](./03_authentication_and_authorization.md) for the full login flow.

**Invite-request enumeration resistance:** `POST /api/invite/request` (`server/routes.ts`, `server/inviteRequests.ts`) is public and writes a PII-bearing row (an email address that may not belong to any account), so it gets the same generic-response treatment as login/magic-link/password-reset. Every well-formed submission — first-time or a re-submission of an email that already has a `pending`/`approved`/`denied` row — returns the identical `200 { message: "Thanks — if your request is approved you'll receive an invitation by email." }`; a duplicate email is a silent no-op at the DB level (`onConflictDoNothing` on the `invite_requests.email` unique constraint) rather than a distinguishable error. Only a malformed body (invalid email, missing/false `ageAttested`, message over 500 chars) produces a different response (`400`), which reveals nothing about whether the email itself has been seen before. No email is sent at submission time — only an admin approval triggers `sendInviteCodeEmail` — so the endpoint cannot be used to spam a third party's inbox even under abuse.

---

## 6. Ban Checking

The session middleware and WebSocket handshake in `server/routes.ts` check for an active account ban. Normal requests return HTTP 403 with `ACCOUNT_BANNED` and no private reason. A verified password or magic link can restore the session cookie for status, appeal, CSRF and logout without returning profile data. Data export and deletion retain their separate session checks. Each appeal is bound to the ban ID and original timestamp. The decision transaction locks both records and rechecks eligibility, reviewer and prior access to the appeal.

---

## 7. Security Audit Logging

Security events are logged via Winston (`server/logger.ts`). The logger strips `password` and `token` fields before writing; `sessionId` is additionally masked via `sanitizeSecurityMetadata()` so raw session tokens are never written to log files. IP addresses are always the pre-hashed value from `req.hashedIp` (see [Privacy and GDPR](./04_privacy_and_gdpr.md)), never the raw IP.

In production, logs are written to `logs/security.log` and `logs/app.log` (10 MB max, 5 rotating files). In development, output is console-only.

Logged event types include: `SESSION_CREATED`, `SESSION_EXPIRED`, `SESSION_DELETED`, `AUTH_FAILURE`, `RATE_LIMIT_EXCEEDED`, `USER_REPORTED`, `USER_RATED`, `USER_IGNORED`, `USER_CREATED`, `USER_UPDATED`, `ADMIN_LOGIN`, `ADMIN_ACTION`, `USER_BANNED`, `USER_UNBANNED`, `USER_DELETED`, `POST_DELETED`, `REPORT_REVIEWED`, `REPORT_DISMISSED`.

Production API responses omit response-body echo from access logs; the access logger only records method, path, status code, and duration. Full request/response bodies are only logged in `NODE_ENV=development`.

**The proxy's log (since 2026-12-31).** The mobile app sends its session token in the address of its live connection (`/ws?token=…`). Caddy has no access log, but it writes the address of every request that **fails**, query string included, and a 502 while the app restarts is enough. On 2026-12-31 the proxy's log on production held 20 such lines (counted, not read out), written since 2026-12-20. `deploy/Caddyfile` now blanks the token in everything Caddy logs (`request>uri query { replace token REDACTED }` in the global `log` block; checked on the `caddy:2` image, 2.11.4, where the line reads `"uri":"/ws?token=REDACTED"`), pinned by `tests/unit/proxyLogFilter.test.ts`. The old lines live in the proxy container's Docker log and go only when that container is recreated. Database backups do not contain Docker logs. Moving the token out of the address (a header, or a first message on the socket) would remove the cause and is still open.

> **Deferred:** an immutable / append-only audit log is not yet implemented (Tier 2). The current log files are mutable on disk; integrity protection and tamper-evidence are future work.

---

## 8. Dependency and CI Security Posture

A GitHub Actions CI gate runs on every pull request and **fails the build** on any high-or-critical dependency advisory (`npm audit --audit-level=high`). The repository also has a root ESLint configuration enforced via `npm run lint` in CI.

- All critical and high `npm audit` vulnerabilities are currently cleared. Notably, `drizzle-orm` was upgraded to **0.45.2**, which fixes a SQL-injection CVE.
- Re-cleared on 2026-12-01 after the gate had drifted red: non-breaking `npm audit fix`, the **Zod 3 → 4** migration (every Zod 3 release is affected by a memory-exhaustion advisory fixed in 4.6.6), and a `package.json` `overrides` pin of `@grpc/grpc-js` to a patched release. The pin exists because the `firebase` web SDK bundles Firestore, which still requires a vulnerable gRPC line; this app imports only `firebase/app` and `firebase/messaging` in the browser, so gRPC never ships. Drop the override once `firebase` depends on `@grpc/grpc-js` ≥ 1.13.6.
- **2 moderate** advisories remain (`postcss-selector-parser` via `@tailwindcss/typography`, build-time only) and are tracked but not build-blocking.
- **Ruby build tooling (2026-12-29).** GitHub's one open alert, GHSA-8474-xrp6-wh69 (high: a denial of service in `activesupport`'s `safe_constantize`), was dismissed as "not used". The library arrives only through CocoaPods (`mobile/Gemfile.lock`) and runs only during `pod install` on a developer's Mac and in CI; there is no Ruby server, and `mobile/` is not in the production image. No 7.x release fixes it and CocoaPods Core 1.17 requires `activesupport < 8`, so it cannot be upgraded yet. Move to 8.0.5.2 or later when CocoaPods allows it (noted in `mobile/Gemfile`). The `npm audit` gate does not cover Ruby gems.
- **`ws` 8.23.1 → 8.23.4 (2026-12-31).** Four high advisories on the WebSocket library were published on 30 and 31 December 2026 and turned the gate red on `main`: GHSA-rx28-c24h-x234 (memory exhaustion through message fragments), GHSA-w7p6-25gg-jppr (a crash from an uncaught error while parsing frames), GHSA-8862-65x6-997w (decompression not stopped at the size limit) and GHSA-25qv-j4h4-x525 (the event loop blocked by many tiny chunks). All four are denial of service by a client that can open the `/ws` socket; none exposes data. The server is the only user of the package at run time, so the patched version protects production only once it is deployed. `package.json` now requires `^8.23.4`, so an install cannot resolve an affected version. The app's own copies (Metro and the developer tools, never shipped) were already on patched 6.x and 7.x releases. The server keeps `permessage-deflate` off (the library's default), which the third advisory needs.
- Automated dependency updates (Dependabot) and a generated SBOM are deferred.
- SOC 2 / ISO 27001 certification is out of scope for the current project stage.
