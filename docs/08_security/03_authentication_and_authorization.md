# Authentication and Authorization

GeoWhisper supports four authentication modes. All modes ultimately produce a session token stored as an `httpOnly` cookie. See [User and Admin Management](../07_business_process/02_user_and_admin_management.md) for operational procedures around account creation and admin provisioning.

---

## 1. Anonymous Session (Default)

Most users authenticate anonymously. The flow is:

1. Client calls `POST /api/users/anonymous` with username, interests, and optional location data.
2. Server creates a row in the `users` table and a row in the `anonymousSessions` table containing a `crypto.randomUUID()` session token and an expiry timestamp of **30 days from creation** (was 2 hours; raised by founder decision 2026-07-16 so returning registered users aren't bounced back through the closed-beta invite gate every couple of hours — closed-beta gate UX). The lifetime is a single `SESSION_TTL_MS` constant in `server/routes.ts`, overridable via the `SESSION_TTL_DAYS` env var (default 30), and it drives both this DB `expiresAt` and the cookie `maxAge` so the two can never drift apart. The expiry is enforced on every lookup using a parameterized `gt(expiresAt, new Date())` comparison (timezone-safe on non-UTC Postgres).
3. The token is set as an `httpOnly`, `sameSite=strict` cookie (`sessionToken`). In production the `secure` flag is also set. The token is also returned in the JSON response body for backward compatibility during migration.
4. All subsequent requests are authenticated by `authenticateSession` middleware in `server/routes.ts`, which reads the cookie (falling back to the `Authorization: Bearer` header) and validates it against the `anonymousSessions` table.

The `anonymousSessions` schema (`shared/schema.ts`):

```
anonymousSessions(id, userId, sessionToken [unique, varchar 255], expiresAt, createdAt)
```

There is no generic `sessions`/`connect-pg-simple` table — the app uses custom session tokens only. (The vestigial express-session table and dependency were removed.)

---

## 2. Email + Password Authentication

Users who link an email address gain password-based login:

1. User registers or links an email via `POST /api/auth/register`, supplying email, password, and optional username.
2. The server creates a row in `userCredentials` with a bcrypt hash (`bcrypt.hash(password, 12)` — **12 salt rounds**, defined as `SALT_ROUNDS = 12` in `server/passwordUtils.ts`).
3. A verification token is emailed via Resend. The account cannot log in with a password until `emailVerified = true`.
4. On login (`POST /api/auth/login`), the server runs bcrypt unconditionally — a dummy hash is used when the account does not exist or has no password — so response time does not reveal whether the email is registered. The response returns a **uniform generic 400** for unknown email, wrong password, unverified account, and passwordless accounts alike. Lock state and email-verification state are disclosed only after a correct password is supplied.
5. On a valid password: checks `lockedUntil`, then resets or increments `failedLoginAttempts`.
6. **Lockout**: after 5 consecutive failed attempts the account is locked for **15 minutes** (`storage.lockUserAccount(userId, 15)`).
7. On success a new session token is created (`randomBytes(32).toString('hex')`), stored in `anonymousSessions` with the same `SESSION_TTL_MS` expiry (30 days by default), and set as an `httpOnly` cookie.

Password strength requirements enforced by `validatePasswordStrength()` in `server/passwordUtils.ts`:
- Minimum 12 characters
- At least one uppercase letter
- At least one lowercase letter
- At least one digit
- At least one special character

### Password reset invalidates existing sessions

After a successful password reset, the server calls `storage.deleteUserSessions` to delete **all** of the user's session rows. Any session token issued before the reset is therefore immediately unusable — a stolen or pre-reset cookie cannot survive a password change. This forces re-authentication on every device following a reset.

### Session rotation on email linking

When an anonymous user links an email address (`POST /api/users/link-email`), the server invalidates all existing sessions for that user and issues a fresh session token + cookie. This prevents a token captured during the anonymous phase from being replayed once the account has been upgraded to a credential-backed account. (Multi-device sessions are intentionally preserved by the login and verify-email flows, which do not rotate.)

---

## 3. Magic Link (Passwordless)

1. Client calls `POST /api/auth/magic-link` with an email address.
2. Server always returns a success message to prevent email enumeration.
3. If the email exists and is verified, the server generates a 32-byte hex token (`randomBytes(32).toString('hex')`), stores it in `magicLinkTokens` with an expiry of **15 minutes from creation**, and emails a link via Resend.
4. User clicks the link; client calls `GET /api/auth/magic-link/:token`.
5. Server validates the token atomically: `storage.useMagicLinkToken()` executes an `UPDATE … SET usedAt = now() WHERE usedAt IS NULL AND expiresAt > now()` and returns the number of affected rows. A session is created only if that claim succeeded (rows = 1). This closes a replay race where two near-simultaneous requests could both read `usedAt IS NULL` before either had written it.

`magicLinkTokens` schema (`shared/schema.ts`):
```
magicLinkTokens(id, userId, token [unique, varchar 64], expiresAt, usedAt, createdAt)
```

Tokens are single-use: `usedAt` is set atomically on first use via the guarded UPDATE above.

---

## 4. Admin Authentication

Admin authentication is entirely separate from the user session system.

### Admin account structure

The `admins` table (`shared/schema.ts`) holds:
- `userId` (FK to `users`) — one admin record per user
- `role` — `super_admin` or `moderator`
- `email`, `passwordHash` (bcrypt, 12 rounds)
- `mustChangePassword` — if `true`, the admin UI prompts for a password change before granting access
- `failedLoginAttempts`, `lockedUntil` — same lockout logic as user accounts (5 attempts → 15-minute lock)

### Admin login flow (`POST /api/admin/auth/login`)

1. Look up admin by email.
2. Check `lockedUntil`.
3. Verify password with bcrypt.
4. On failure: increment `failedLoginAttempts`; lock if ≥ 5.
5. On success: reset attempts, update `lastLogin`, create a row in `adminSessions` with a **24-hour** expiry, set `adminSessionToken` as an `httpOnly`, `sameSite=strict` cookie.
6. Return `mustChangePassword` flag — the client enforces the password-change gate.

### Admin session validation (`requireAdmin` middleware, `server/adminAuth.ts`)

- Reads `adminSessionToken` cookie.
- Looks up the session in `adminSessions`; returns 401 if missing or expired and clears the cookie.
- Attaches `req.admin = { id, userId, role }` for downstream middleware.

### Role-based access control (`requireRole`, `server/adminAuth.ts`)

- `super_admin` passes all role checks.
- `moderator` is rejected for any endpoint that requires `super_admin`.

---

## 5. CSRF Token Flow

CSRF protection applies to all state-changing HTTP methods (POST, PUT, PATCH, DELETE). GET, HEAD, and OPTIONS are skipped.

### Obtaining a token

```
GET /api/csrf-token
Requires: valid session cookie (authenticateSession middleware)
Returns: { "csrfToken": "<64-hex-char token>" }
```

The token is generated by `storage.generateCsrfToken(userId)` in `server/storage.ts`:
- `randomBytes(32).toString('hex')` produces a 64-character hex string.
- Token is upserted atomically into `csrfTokens(userId, token, expiresAt)` with expiry **1 hour from generation** (one token per user — concurrent calls replace the previous token).

### Using the token

Clients must include the token as a request header:

```
X-CSRF-Token: <token>
```

The `csrfProtection` middleware in `server/security.ts`:
1. Extracts the authenticated user or admin ID from `req.user` / `req.admin`.
2. Fetches the stored token for that user from PostgreSQL, filtering out expired rows (`expiresAt > NOW()`).
3. Compares stored and submitted tokens using `crypto.timingSafeEqual()` (imported from Node's `crypto` module in `server/storage.ts`) to prevent timing attacks. If the buffer lengths differ, `timingSafeEqual` would throw — this is caught and returns `false`.
4. Returns 403 `{ "message": "Invalid CSRF token" }` on failure.

### Token storage on the client

The token is held in React context state only — it is not persisted to `localStorage` or cookies. It is fetched once after login and cleared on logout.

### Token cleanup

Expired CSRF tokens are deleted by `storage.cleanupExpiredCsrfTokens()`. This is called periodically by the application's cleanup routines.

### Protected endpoints

All endpoints that modify state require CSRF protection. Examples:
- `PUT /api/users/profile`
- `POST /api/users/location`
- `POST /api/posts`
- `DELETE /api/posts/:id`
- `POST /api/posts/:postId/comments`
- `DELETE /api/posts/:postId/comments/:commentId`
- `POST /api/ratings`
- `POST /api/users/report`
- Admin mutating endpoints (POST/PATCH/DELETE under `/api/admin/`)

---

## 6. Authorization Model for Profile Access

Authenticated users may fetch another user's profile via `GET /api/users/:id`. This is **intended functionality**, not an IDOR: the chat UI displays the conversation partner's profile, so cross-user profile reads are a core feature. The response passes through `sanitizeUserData()` (see [Privacy and GDPR](./04_privacy_and_gdpr.md)), which strips `email`, exact GPS coordinates, real names (`firstName`/`lastName`), and other sensitive fields before transmission — so no private data is exposed by this access.

> A prior audit flagged `GET /api/users/:id` as a possible IDOR. That finding is a **false positive**: the endpoint returns only the sanitized public profile, and a regression test now asserts that `email`, exact coordinates, and real names never appear in its output. The authorization behaviour and the sanitization contract are covered by automated tests.

### Comment authorization rules

`POST /api/posts/:postId/comments` and `DELETE /api/posts/:postId/comments/:commentId` both require a valid session and a CSRF token. Additionally, a user who has been ignored by the post author is blocked from commenting on that author's posts (the server checks the `ignoredUsers` relationship before inserting the comment row). Comment content is run through `sanitizeText` before storage.

---

## 7. Session Cookie Attributes Summary

| Cookie | `httpOnly` | `secure` | `sameSite` | Max-Age |
|---|---|---|---|---|
| `sessionToken` (user) | yes | production only | strict | 30 days (`SESSION_TTL_DAYS`) |
| `adminSessionToken` | yes | production only | strict | 24 hours |

Both cookies use `path=/`. On logout, server-side session rows are deleted before the cookie is cleared to prevent token reuse from captured cookies.
