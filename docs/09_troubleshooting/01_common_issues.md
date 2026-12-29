# Common Issues

This page maps observable symptoms to their most likely causes and concrete fixes. For environment variable details referenced throughout, see [../02_installation/01_prerequisites_and_environment.md](../02_installation/01_prerequisites_and_environment.md).

> **Before digging in — capture the request id and check Sentry.** Every response carries an `X-Request-Id` header, and the request log line includes `[rid=...]`. If a user reports an error, grab that id and `grep 'rid=<id>' logs/app.log` to find the exact request. Server-side exceptions are also captured in **Sentry** (when `SENTRY_DSN` is configured) — check the Sentry project for a matching event with a full stack trace. See [../05_operations/03_monitoring_and_logging.md](../05_operations/03_monitoring_and_logging.md). If data may be lost or corrupted, see the restore procedure in [../04_database/04_backup_restore.md](../04_database/04_backup_restore.md).

---

## Database Connection Failures

**Symptom:** Server exits immediately on startup with `DATABASE_URL must be set. Did you forget to provision a database?`, or connection errors like `ECONNREFUSED` or `SSL required`.

**Cause:** `DATABASE_URL` is missing, malformed, or points to an unreachable host. The check in `server/db.ts` is the very first thing evaluated at import time, so the process cannot start without it.

**Fix:**

1. Confirm the variable is exported in your shell or `.env` file:
   ```
   DATABASE_URL=postgresql://username:password@host:5432/database
   ```
2. For Neon cloud databases the connection string must contain `neon.tech`, `neon.database`, `.neon.`, or `neon.build`. The driver selection in `server/db.ts` uses this regex; using a Neon URL with the wrong hostname will fall back to the standard `pg` driver and may fail SSL negotiation.
3. Test reachability independently with `psql "$DATABASE_URL"` before starting the server.
4. If tables are missing after connecting successfully, run migrations: `npm run db:push`.

---

## Missing Required Environment Variables

**Symptom:** API calls return 500 errors, sessions are not persisted, or features silently fail.

**Cause:** One or more required variables are absent. The following are load-bearing at runtime:

| Variable | Required | Effect when missing |
|---|---|---|
| `DATABASE_URL` | Yes | Process refuses to start (hard throw in `server/db.ts`) |
| `SESSION_SECRET` | Yes | Present in `.env.example`; used to sign session cookies — omitting it leaves sessions unsigned/insecure |
| `ALLOWED_ORIGINS` | Production | CORS rejects all cross-origin API requests; see the CORS section below |
| `APP_URL` | Email features | Magic-link and password-reset URLs default to `http://localhost:5000`; links in emails will be wrong in production |
| `RESEND_API_KEY` | Email features | All transactional emails (verification, magic-link, password reset) silently fail with `Resend not configured` |
| `FROM_EMAIL` | Email features | Defaults to `noreply@yourdomain.com`; emails may be rejected by Resend without a verified sender |

**Fix:** Copy `.env.example` to `.env`, fill in the required values, and restart the server. Never commit `.env` to version control.

---

## CORS / Origin Rejected Errors

**Symptom:** Browser console shows `CORS: Rejected origin: <your-domain>` or a network error on `/api/*` requests. The server logs `CORS: Rejected origin: ... Allowed: [...]`.

**Cause:** The request's `Origin` header is not in the runtime allowlist. In production (`NODE_ENV=production`), the server (`server/index.ts`) evaluates each inbound `Origin` against a `Set` built from:

- `ALLOWED_ORIGINS` (comma-separated env var)
- `http://localhost:5000` and `http://127.0.0.1:5000` (always included)
- Replit deployment URLs derived from `REPL_SLUG` / `REPL_OWNER` (if present)
- `https://geo-whisper-monami.replit.app`, `https://coffeeshop.chat`, `https://www.coffeeshop.chat` (hardcoded)

In development, all origins are allowed and the check is bypassed.

**Fix:**

1. Add your production domain to `ALLOWED_ORIGINS`:
   ```
   ALLOWED_ORIGINS=https://yourdomain.com,https://www.yourdomain.com
   ```
2. Restart the server. The set is built once at startup from the env var.
3. Verify the rejected origin string exactly (scheme, subdomain, port) — a missing `www.` or `https` vs `http` mismatch will cause a rejection even if the domain looks correct.

---

## WebSocket Won't Connect

**Symptom:** The chat tab shows "reconnecting" indefinitely, browser console shows WebSocket close codes `1008` or errors like `WebSocket connection rejected: no session cookie` / `invalid session`.

**Cause:** The WebSocket endpoint (`/ws`, handled in `server/routes.ts`) performs two checks before allowing a connection:

1. **Origin check** — in production, the `Origin` header on the HTTP upgrade request must match the same allowlist used by CORS. Close code `1008` with reason `Unauthorized origin` means this failed.
2. **Cookie authentication** — the server reads the `sessionToken` cookie from the upgrade request's `Cookie` header. There is no token-based fallback for WebSocket; authentication is cookie-only. Close code `1008` with reason `Authentication required` means the cookie was absent; `Invalid session` means the token did not match any active session in the database.

The client (`client/src/contexts/WebSocketContext.tsx`) will retry up to 10 times with exponential backoff (base 1 s, max 60 s, ±25% jitter). After 10 attempts `connectionStatus` becomes `'failed'`.

**Fix — origin rejected:**

- Apply the same `ALLOWED_ORIGINS` fix described above. CORS and WebSocket origin checks share the same `runtimeOrigins` set.

**Fix — no session cookie / invalid session:**

1. Confirm the user is authenticated before the WebSocket connects. `WebSocketContext` only calls `connect()` when `user` is non-null; if the session API call is failing, the socket will never open.
2. Ensure the session cookie (`sessionToken`) is not being blocked by browser cookie settings, a `SameSite` policy mismatch, or a proxy stripping `Cookie` headers on WebSocket upgrades.
3. If sessions are expiring immediately, check that `DATABASE_URL` is correct and that the sessions table exists (`npm run db:push`).

---

## Trivia Questions Missing

**Symptom:** The trivia bot does not respond with questions, `/api/health/trivia` returns `{"status":"unhealthy","message":"No trivia questions in database","questionCount":0}`, or `TriviaBot` initialization logs show empty result sets.

**Cause:** The trivia questions table exists but contains no rows. This happens on a fresh database or after a destructive migration.

**Fix:**

```bash
npm run ensure:trivia
```

This runs `scripts/ensure-trivia-questions.ts`, which queries the question count and seeds the database only if it is empty. If seeding fails, run the explicit seed command directly:

```bash
npm run seed:trivia
```

After seeding, verify coverage by calling `GET /api/health/trivia`. A healthy response includes `"status":"healthy"` and per-interest coverage counts. A `"status":"degraded"` response means some interest categories have no questions; re-run `npm run fetch:all` to pull questions from the external APIs.

---

## HTTPS Redirect Loop Behind a Proxy

**Symptom:** The browser receives infinite 301 redirects to `https://`. Nginx/Caddy/ALB access logs show alternating HTTP and HTTPS requests cycling indefinitely.

**Cause:** `server/index.ts` enables an HTTPS redirect in production by checking `req.header('x-forwarded-proto') !== 'https'`. When `trust proxy` is set correctly (the server sets `app.set('trust proxy', 1)`), Express reads `X-Forwarded-Proto` from the proxy. If the proxy is not forwarding this header, or if there are multiple proxy layers, the value is always seen as `http` and every request is redirected.

**Fix — option A (preferred): configure the proxy to forward the header.**

Nginx example:
```nginx
proxy_set_header X-Forwarded-Proto $scheme;
```

**Fix — option B: disable the redirect when the proxy handles TLS termination.**

```
DISABLE_HTTPS_REDIRECT=true
```

Setting this env var causes the redirect middleware to be skipped entirely (`server/index.ts` checks `process.env.DISABLE_HTTPS_REDIRECT !== 'true'`).

There is no proxy setting to change: the app always trusts one proxy in front of it (`server/app.ts`), and an old `TRUST_PROXY` line in an env file is ignored. The redirect is suppressed only by `DISABLE_HTTPS_REDIRECT=true`.

---

## Email / Magic-Link Not Sending

**Symptom:** Users do not receive verification emails, magic-link emails, or password-reset emails. Server logs show `Cannot send magic link email: Resend not configured` or `Resend not configured`.

**Cause:** The application uses [Resend](https://resend.com) as its email provider (`server/emailService.ts`). The `RESEND_API_KEY` env var is required. If it is absent, `isEmailConfigured()` returns `false` and all email functions return `false` without throwing — so the user-facing API call may succeed with a generic message even though no email was dispatched.

**Fix:**

1. Create a Resend account and generate an API key.
2. Set the following variables:
   ```
   RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxx
   FROM_EMAIL=noreply@yourdomain.com
   APP_URL=https://yourdomain.com
   ```
3. The `FROM_EMAIL` domain must be verified in Resend's dashboard, otherwise Resend will reject the send request.
4. `APP_URL` controls the base URL embedded in email links. If omitted it defaults to `http://localhost:5000`, producing broken links in production.
5. Magic-link tokens expire after **15 minutes**; verification tokens after **24 hours**; password-reset tokens after **1 hour**. If users report expired links, confirm `APP_URL` is the correct public URL so the link reaches the right server.

Note: the `.env.example` file documents `SMTP_HOST`, `EMAIL_USER`, and `EMAIL_PASS` as legacy placeholders. These are not read by the current `emailService.ts` implementation, which exclusively uses Resend. Use `RESEND_API_KEY` and `FROM_EMAIL` instead.

---

## Build Directory Not Found (Production Start)

**Symptom:** Server exits with `Could not find the build directory: .../dist/public, make sure to build the client first`.

**Cause:** `npm start` runs the pre-built server bundle (`dist/index.js`) and expects the Vite client build to be present at `dist/public`. If the build step was skipped or failed, the directory is absent. (The app runs on a local machine or via Docker — not Replit — so the build is your responsibility, not a platform's.)

**Fix:**

```bash
# Local machine
npm run build   # builds both client (Vite) and server (esbuild)
npm start

# Docker — the image build runs npm run build; rebuild if the bundle is stale
docker compose up --build -d
```

In development use `npm run dev` instead; Vite is set up in middleware mode and no static build is required. The CI gate (`.github/workflows/ci.yml`) runs the build on push, so a broken build should be caught before it reaches the running host.
