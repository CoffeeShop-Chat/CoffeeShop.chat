# Secrets and Access Management

Secrets are supplied exclusively through environment variables. The `.env` file is listed in `.gitignore` and is never committed; git history has been verified to contain no secrets. A `.env.example` file at the repository root documents every variable with placeholder values only.

---

## 1. Required Secrets

| Variable | Used in | Notes |
|---|---|---|
| `DATABASE_URL` | `server/db.ts` | PostgreSQL connection string. Server refuses to start if absent. |
| `RESEND_API_KEY` | `server/emailService.ts` | Resend transactional email API key. Email features are silently disabled if absent; the server still starts. |

> **`SESSION_SECRET` removed.** The app uses a custom session-token scheme (random tokens stored in `anonymousSessions`), not `express-session`, so it has no session secret. `SESSION_SECRET` was confirmed unused and has been removed from `setup-production-env.sh` and the documented secret set. Do not reintroduce it.

## 2. Optional Secrets

| Variable | Used in | Notes |
|---|---|---|
| `FROM_EMAIL` | `server/emailService.ts` | Sender address for verification, magic-link, and password-reset emails. Defaults to `noreply@yourdomain.com` if absent. |
| `APP_URL` | `server/emailService.ts` | Base URL embedded in email links. Defaults to `http://localhost:5000`. Must be set correctly in production. |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | `server/notificationService.ts` | Path to Firebase service account JSON for FCM push notifications. |
| `FIREBASE_PROJECT_ID` | `server/notificationService.ts` | Firebase project identifier when using Application Default Credentials instead of a key file. |
| `ALLOWED_ORIGINS` | `server/index.ts` | Comma-separated list of allowed CORS origins. Defaults to localhost only; must be set to production domain(s). |
| `VITE_GA4_MEASUREMENT_ID` | `vite.config.ts` | Google Analytics 4 measurement ID (client-side only). |
| `DISABLE_HTTPS_REDIRECT` | `server/index.ts` | Set to `true` to skip the production HTTPS redirect (e.g., when TLS is terminated upstream). |
| `IP_HASH_SECRET` | `server/ipPseudonymization.ts` | HMAC-SHA-256 pepper for IP pseudonymisation. If absent, a process-local random key is generated at startup (suitable for development; in production this key will not survive restarts, breaking rate-limit correlation across restarts). Set to a long random value in production. |
| `TURNSTILE_SECRET_KEY` | `server/turnstile.ts` | **Secret.** Confirms sign-up tokens with Cloudflare. `TURNSTILE_SITE_KEY` beside it is public. Rotate in the Cloudflare dashboard, then update the setting and restart; sign-ups are refused while the two disagree. |
| `SENTRY_DSN` | error/monitoring integration | Sentry Data Source Name. **Not a secret** — a DSN is designed to be embedded (including in client bundles) and only authorizes event ingestion, so it does not require secret handling. |

---

## 3. Where Secrets Must NOT Live

- Source code, template literals, or default values in production code.
- Client-side bundles (Vite exposes only `VITE_*` prefixed variables; never add server secrets with that prefix).
- Log files — the security logger strips `password` and `token` fields before writing.
- Database columns in plain text — passwords are stored as bcrypt hashes (12 rounds); tokens are random bytes.

---

## 4. Rotation Guidance

**`DATABASE_URL`** — rotate by provisioning a new database user or changing the password at the provider, then updating the environment variable and restarting the server. There is no session data stored in the URL itself; existing user sessions remain valid.

**`RESEND_API_KEY`** — rotate in the Resend dashboard. Update the environment variable and restart. In-flight emails in transit are not affected; new emails will use the new key.

**`FIREBASE_SERVICE_ACCOUNT_PATH` / credentials** — generate a new service account key in the Firebase console, update the path or credentials, and restart.

**Session tokens** — session tokens are generated with `crypto.randomUUID()` or `randomBytes(32).toString('hex')` per session. They are not derived from any application secret, so rotating app secrets does not invalidate sessions.

**`IP_HASH_SECRET`** — rotate by provisioning a new secret value. Existing rate-limit keys and any stored hashed-IP values will no longer match the new key; this is acceptable (rate-limit windows reset, which is a minor operational trade-off). Update the environment variable and restart.

**Admin passwords** — hashed with bcrypt (12 rounds). Bootstrap passwords are generated with `crypto.randomInt` + Fisher-Yates shuffle (CSPRNG; `Math.random` is not used). Rotate by having the admin use the "Change Password" flow or, for a super admin, via the admin panel. Password reset tokens expire after a server-defined window.

---

## 5. Admin Security Controls

### Route authorisation

All `/api/admin/` endpoints require the `requireAdmin` middleware (`server/adminAuth.ts`) — no admin action can be performed without a valid `adminSessionToken`. Sensitive utility endpoints such as `POST /api/admin/populate-avatars` are additionally gated by CSRF protection and the `apiLimiter` rate limiter. Role-based access (`requireRole('super_admin')`) applies to destructive operations.

### Admin login brute-force protection

`POST /api/admin/auth/login` uses the `loginLimiter` (10 requests / 15 min per IP) rather than the more permissive general `apiLimiter`. This is in addition to the per-account 5-attempt / 15-minute lockout.

### Admin cookie `secure` flag

The `adminSessionToken` cookie is issued with `secure: true` in production (when `HTTPS_ENABLED` is set), matching the `sessionToken` cookie behaviour. All three set/clear sites (`POST /api/admin/auth/login`, `POST /api/admin/auth/logout`, and the middleware clear-on-expiry path) apply the flag consistently.

### Token-logging hygiene

The raw session token is not written to any log file. The security logger passes metadata through `sanitizeSecurityMetadata()`, which masks the `sessionId` field, before writing. See also [Security Baseline — Security Audit Logging](./01_security_baseline.md).

---

## 6. Local Development

Copy `.env.example` to `.env` and fill in real values for your local environment:

```bash
cp .env.example .env
# Edit .env — do NOT commit it
```

The server loads `.env` via `server/loadEnv.ts` (the first import in `server/index.ts`). This file must be the first import to ensure environment variables are available before any module-level code runs.

---

## 7. Production Deployment Checklist

- [ ] `DATABASE_URL` points to the production database over TLS.
- [ ] `NODE_ENV=production` is set.
- [ ] `ALLOWED_ORIGINS` contains only the canonical production domain(s).
- [ ] `RESEND_API_KEY`, `FROM_EMAIL`, and `APP_URL` are set for email flows.
- [ ] `IP_HASH_SECRET` is set to a long random value (e.g., `openssl rand -hex 32`) for stable, keyed IP pseudonymisation across restarts.
- [ ] Firebase credentials are set if push notifications are required.
- [ ] `.env` is not present in the deployed image or repository.
- [ ] Secrets are injected via your hosting provider's secret manager or environment variable UI, not shell scripts committed to git.
