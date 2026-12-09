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

In production, inline `<script>` and `<style>` tags in `index.html` are rewritten at serve time by a Node HTML parser to carry the per-request nonce.

> **Deferred hardening:** `scriptSrc` still includes `'unsafe-inline'`. The per-request nonce machinery exists and is wired for production HTML injection, but removing `'unsafe-inline'` from `scriptSrc` (full nonce-only enforcement) is deferred until host selection, since it requires verifying that all third-party tags carry the nonce in the chosen production environment.

CORS is restricted to `/api/*` routes only. Allowed origins are built at startup from `ALLOWED_ORIGINS` env var plus hard-coded Replit and custom-domain entries (`geo-whisper-monami.replit.app`, `coffeeshop.chat`). In production, requests with an unknown `Origin` header are rejected.

HTTPS redirect is enabled in production unless `DISABLE_HTTPS_REDIRECT=true`. The server sets `trust proxy 1` for correct IP resolution behind a reverse proxy. (A review of whether `DISABLE_HTTPS_REDIRECT` should remain available in production is deferred to host selection.)

The redirect does **not** reflect the client-supplied `Host` header (open-redirect guard, CWE-601). The requested host is validated against an allow-list (`allowedRedirectHosts`, derived from the same CORS origin allow-list); an unknown or spoofed host falls back to a canonical host (`CANONICAL_HOST`, default `coffeeshop.chat`) rather than being echoed into the `Location`. Source: `server/app.ts`; covered by `tests/integration/https-redirect.test.ts`.

---

## 2. Multi-Tier Rate Limiting

All limiters use `express-rate-limit` with `standardHeaders: true` and `legacyHeaders: false`. State is stored in PostgreSQL (the `rate_limits` table) for the WebSocket path; HTTP limiters use the default in-process store.

Source: `server/security.ts`

| Limiter | Window | Max | Applies to |
|---|---|---|---|
| `apiLimiter` | 15 min | 400 requests | General API endpoints |
| `createUserLimiter` | 60 min | 5 (default; `SIGNUP_LIMIT_PER_HOUR`) | Account creation (`POST /api/users/anonymous`). Every attempt counts, refused ones included (a taken username, a missing or wrong invite code) — so it also slows invite-code guessing |
| `messageLimiter` | 1 min | 30 | Message sends |
| `postLimiter` | 15 min | 10 | Post creation |
| `reportLimiter` | 60 min | 10 | User/post reports |
| `ratingLimiter` | 60 min | 20 | Rating submissions |
| `passwordResetLimiter` | 60 min | 3 | Password reset requests |
| `linkEmailLimiter` | 60 min | 5 | Email linking |
| `magicLinkLimiter` | 60 min | 5 | Magic link requests |
| `loginLimiter` | 15 min | 10 | Login attempts (user **and** admin) |
| `inviteValidateLimiter` | 1 min | 20 | Invite-code validation (`POST /api/invite/validate`) — prevents brute-force code enumeration |
| `joinCheckLimiter` | 1 min | 10 | Nearby pre-check (`POST /api/join/check`) — slows probing of the venue position |
| `inviteRequestLimiter` | 60 min | 3 | Self-serve invite requests (`POST /api/invite/request`), keyed per IP. `skipFailedRequests: true` — a `400` (malformed body) does not consume the budget, only requests that pass validation and attempt a write count, so retrying a typo isn't punished |

**Sign-up limit and shared addresses.** The limiters are keyed per client IP, so everyone behind one address (a venue's Wi-Fi, an office, a campus) shares a single budget. The default of 5 sign-up attempts an hour suits a server where invitation codes are the real control (coffeeshop.chat). A server that expects many people to join from one shared address should raise it with `SIGNUP_LIMIT_PER_HOUR` (about `30` for a venue). Only a positive whole number is accepted; anything else keeps the default of 5, and the startup log states the value in force (`Sign-up limit: N attempts per hour per address`) and says when a set value was ignored. Raising it weakens spam-account and code-guessing protection in proportion, so raise it only as far as the room needs. `tests/unit/signupLimit.test.ts` pins the parsing, the default, and that refused attempts count.

**Backups.** Production dumps hold everything the database holds, including locations and messages. `deploy/backup.sh` encrypts each one with `age` to a public key (`BACKUP_AGE_RECIPIENT`) before it is written, so neither the copy on the server's disk nor the copy in OneDrive is readable without the private key, which is kept off the server. This protects the copies; it does not protect the live database on the same machine. The script fails closed: with no key configured it writes nothing unless `BACKUP_ALLOW_PLAINTEXT=yes`.

**Admin panel address.** The panel is served at the server's `ADMIN_PANEL_PATH` (default `/admin`). A custom value is kept out of the client bundle, `robots.txt`, the startup log and every page except the one served at that address (`server/adminPanelPath.ts`). Treat this as a reduction in scanner noise only — the address is not a secret once anyone has used it. The controls that matter are the admin password (bcrypt), the second sign-in step, the account lockout and `loginLimiter`.

**Admin second sign-in step (required for every admin).** After the password, an admin session is half-open: `admin_sessions.second_step_at` is null, it lasts 10 minutes, and `requireAdmin` refuses it (`401`, `code: "SECOND_STEP_REQUIRED"`). It becomes a full 24-hour session only after a code from an authenticator app (TOTP, RFC 6238: 6 digits, 30-second steps, one step of drift, each step accepted once per secret — `server/totp.ts`) or a single-use backup code. The authenticator secret is stored AES-256-GCM-encrypted and the 10 backup codes as HMAC-SHA-256, both keyed by `ADMIN_TWO_STEP_KEY` from the server's settings (`server/adminTwoStepSecrets.ts`), so a database copy holds nothing usable. In production, no valid key means admin sign-in answers `503` — it fails closed. Set-up, new backup codes, moving to a new phone, signing in with a backup code and a reset are audit-logged. A password reset does not remove the step; for a lost phone with no backup codes, `scripts/resetAdminTwoStep.ts --email …` on the server clears it and signs that admin out. The sign-in routes of the second step carry no CSRF token (none can be issued before sign-in completes); the admin cookie is `SameSite=Strict`, as for the password login. Design: `docs/superpowers/specs/2026-12-10-admin-two-step-signin-design.md`.

**WebSocket rate limit** (PostgreSQL-backed): 30 messages per minute per user, enforced via `checkWebSocketRateLimit()` in `server/security.ts`. The key is `ws:<userId>`.

Account-level lockout (separate from rate limiting) applies after 5 failed password login attempts, locking the account for 15 minutes. Admin accounts have the same 5-attempt / 15-minute rule via `server/adminRoutes.ts`, and wrong second-step codes count in the same counter as wrong passwords; it is cleared only by a complete sign-in, not by the password alone. Admin login (`POST /api/admin/auth/login`) uses the strict `loginLimiter` (10 req / 15 min) rather than the general `apiLimiter`.

---

## 3. Input Validation and Sanitization

All API inputs are validated at the server boundary using Drizzle-generated Zod schemas from `shared/schema.ts`. The following helper functions in `server/security.ts` are applied on top:

- **`sanitizeUsername(username)`** — strips any character that is not alphanumeric, underscore, or hyphen; truncates to 15 characters.
- **`validateUsername(username)`** — enforces the regex `^[a-zA-Z0-9_-]{3,15}$`.
- **`sanitizeText(text, maxLength)`** — strips `<` and `>` characters (HTML injection prevention) **plus** C0 control characters, `DEL`, and the byte-order mark (BOM); trims whitespace; truncates to `maxLength` (default 1000). It deliberately **preserves** zero-width joiners (`U+200C`/`U+200D`) so emoji sequences and Indic/Bengali text are not corrupted. Used on message content, post content, bios, report reasons, and post comment content. Primary XSS protection remains the client rendering all such content as plain text (no `dangerouslySetInnerHTML`); `sanitizeText` is defense-in-depth.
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

The `checkIfBanned` middleware in `server/security.ts` and `server/adminAuth.ts` queries `bannedUsers` for an active ban on every authenticated request. Banned users receive a `403` response including the ban reason and expiry (if set). Permanent bans have `expiresAt = null`.

---

## 7. Security Audit Logging

Security events are logged via Winston (`server/logger.ts`). The logger strips `password` and `token` fields before writing; `sessionId` is additionally masked via `sanitizeSecurityMetadata()` so raw session tokens are never written to log files. IP addresses are always the pre-hashed value from `req.hashedIp` (see [Privacy and GDPR](./04_privacy_and_gdpr.md)), never the raw IP.

In production, logs are written to `logs/security.log` and `logs/app.log` (10 MB max, 5 rotating files). In development, output is console-only.

Logged event types include: `SESSION_CREATED`, `SESSION_EXPIRED`, `SESSION_DELETED`, `AUTH_FAILURE`, `RATE_LIMIT_EXCEEDED`, `USER_REPORTED`, `USER_RATED`, `USER_IGNORED`, `USER_CREATED`, `USER_UPDATED`, `ADMIN_LOGIN`, `ADMIN_ACTION`, `USER_BANNED`, `USER_UNBANNED`, `USER_DELETED`, `POST_DELETED`, `REPORT_REVIEWED`, `REPORT_DISMISSED`.

Production API responses omit response-body echo from access logs; the access logger only records method, path, status code, and duration. Full request/response bodies are only logged in `NODE_ENV=development`.

> **Deferred:** an immutable / append-only audit log is not yet implemented (Tier 2). The current log files are mutable on disk; integrity protection and tamper-evidence are future work.

---

## 8. Dependency and CI Security Posture

A GitHub Actions CI gate runs on every pull request and **fails the build** on any high-or-critical dependency advisory (`npm audit --audit-level=high`). The repository also has a root ESLint configuration enforced via `npm run lint` in CI.

- All critical and high `npm audit` vulnerabilities are currently cleared. Notably, `drizzle-orm` was upgraded to **0.45.2**, which fixes a SQL-injection CVE.
- Re-cleared on 2026-12-01 after the gate had drifted red: non-breaking `npm audit fix`, the **Zod 3 → 4** migration (every Zod 3 release is affected by a memory-exhaustion advisory fixed in 4.6.6), and a `package.json` `overrides` pin of `@grpc/grpc-js` to a patched release. The pin exists because the `firebase` web SDK bundles Firestore, which still requires a vulnerable gRPC line; this app imports only `firebase/app` and `firebase/messaging` in the browser, so gRPC never ships. Drop the override once `firebase` depends on `@grpc/grpc-js` ≥ 1.13.6.
- **2 moderate** advisories remain (`postcss-selector-parser` via `@tailwindcss/typography`, build-time only) and are tracked but not build-blocking.
- Automated dependency updates (Dependabot) and a generated SBOM are deferred.
- SOC 2 / ISO 27001 certification is out of scope for the current project stage.
