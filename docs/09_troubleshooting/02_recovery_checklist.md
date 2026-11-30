# Recovery Checklist

Use this checklist after an unplanned outage, a failed deployment, or any situation where the service is not responding. Work through the steps in order — each step assumes the previous one passed.

The app runs on a local machine (production host TBD) and is reproducible via `docker compose up`; the commands below target that environment, not Replit.

For individual issue details (error messages, cause analysis, env-var reference) see [01_common_issues.md](01_common_issues.md). If the outage involves lost or corrupted data, restore from the nightly backup per [../04_database/04_backup_restore.md](../04_database/04_backup_restore.md) (verify into a scratch DB first; restoring over the live DB needs `ALLOW_LIVE_RESTORE=yes`).

---

## Step 1 — Verify environment variables are present

All required variables must be set before starting the server. The process will refuse to boot without `DATABASE_URL`.

```bash
# Print the current values (mask secrets in shared terminals)
echo "DATABASE_URL:    ${DATABASE_URL:+SET}"
echo "SESSION_SECRET:  ${SESSION_SECRET:+SET}"
echo "ALLOWED_ORIGINS: ${ALLOWED_ORIGINS:-NOT SET}"
echo "RESEND_API_KEY:  ${RESEND_API_KEY:+SET}"
echo "APP_URL:         ${APP_URL:-NOT SET}"
```

Minimum required for the server to start:

- [ ] `DATABASE_URL` is set and points to the correct host/database
- [ ] `SESSION_SECRET` is set (any non-empty secret string)
- [ ] `ALLOWED_ORIGINS` contains your production domain (production only)
- [ ] `APP_URL` matches the public-facing URL (required if email features are in use)
- [ ] `RESEND_API_KEY` and `FROM_EMAIL` are set (required if email features are in use)

If any variable is missing, set it in your environment or `.env` file, then restart.

---

## Step 2 — Confirm the database is reachable

```bash
psql "$DATABASE_URL" -c "SELECT 1;"
```

- [ ] Command exits `0` and returns `1`

If the connection fails, fix the host, credentials, or network path in `DATABASE_URL` before proceeding. There is no point starting the server if the database is unreachable.

---

## Step 3 — Run database migrations

After confirming connectivity, apply any pending schema changes:

```bash
npm run db:push
```

- [ ] Command exits without error
- [ ] Expected tables are present (verify with `psql "$DATABASE_URL" -c "\dt"` or equivalent)

This is safe to run on a database that is already up to date — Drizzle Kit will no-op if no changes are needed.

---

## Step 4 — Ensure trivia questions are seeded

```bash
npm run ensure:trivia
```

- [ ] Output ends with `Found N questions. No seeding needed.` **or** `Seeding complete!` followed by a non-zero question count

If this step fails with a database error, revisit Step 2 and Step 3. If it fails with `process.exit(1)`, check the error output — the most common cause is a missing table (run `npm run db:push` again).

---

## Step 5 — Build the client (production deployments only)

Skip this step if deploying in development mode (`npm run dev`).

```bash
npm run build                 # local machine
# or, under Docker:
docker compose up --build -d  # the image build runs npm run build
```

- [ ] `dist/public/index.html` exists after the build
- [ ] `dist/index.js` exists after the build

A missing `dist/public` directory causes the server to exit immediately with `Could not find the build directory`.

---

## Step 6 — Start (or restart) the server

**Development:**
```bash
npm run dev
```

**Production:**
```bash
npm start
```

- [ ] Server logs `serving on port 5000` (or the value of `PORT`)
- [ ] Server logs `TriviaBot initialized successfully`
- [ ] Server logs `SupportBot initialized successfully`
- [ ] Server logs `All initialization complete, server is ready`

If the server exits immediately, read the last lines of output before the exit. The most common causes are a missing `DATABASE_URL` (hard throw) or a missing build directory (production only).

---

## Step 7 — Verify the health endpoints

```bash
# DB liveness (lightweight readiness probe)
curl -s http://localhost:5000/api/health | jq .

# Trivia coverage
curl -s http://localhost:5000/api/health/trivia | jq .
```

- [ ] `GET /api/health` returns `"status": "ok"` and `"db": "up"` (a `503`/`"degraded"` means the DB is unreachable — return to Step 2)
- [ ] `GET /api/health/trivia` contains `"status": "healthy"` and a non-zero `questionCount`
- [ ] `emptyInterests` array is empty

A `"status": "unhealthy"` response means the trivia table is empty — return to Step 4. A `"status": "degraded"` response means some interest categories have no questions; run `npm run fetch:all` to import questions from external APIs, then re-run `npm run ensure:trivia`.

---

## Step 8 — Check application logs for ongoing errors

Once the process is running, scan logs for the following patterns:

| Pattern | Meaning |
|---|---|
| `CORS: Rejected origin:` | A client domain is not in `ALLOWED_ORIGINS` — update the env var and restart |
| `WebSocket connection rejected: no session cookie` | Proxy is stripping `Cookie` headers on WebSocket upgrades |
| `WebSocket connection rejected: unauthorized origin` | WebSocket origin not in the CORS allowlist — same fix as above |
| `Resend not configured` | `RESEND_API_KEY` is missing or blank — set it and restart |
| `Failed to initialize TriviaBot` | Usually a database error; check DB connectivity |
| `Uncaught Exception:` / `Unhandled Rejection:` | Fatal errors that caused `process.exit(1)` — read the full stack trace |

Also check **Sentry** (when `SENTRY_DSN` is configured) for captured exceptions with stack traces, and use the `X-Request-Id` / `[rid=...]` value to correlate a specific failing request across the response, `logs/app.log`, and the Sentry event. See [../05_operations/03_monitoring_and_logging.md](../05_operations/03_monitoring_and_logging.md).

---

## Step 9 — Smoke-test core user flows

After the server is healthy, perform a basic functional check:

- [ ] Landing page loads in a browser at your production URL
- [ ] A new anonymous session can be created (onboarding flow completes)
- [ ] The feed tab loads without errors
- [ ] The chat tab connects (WebSocket `connectionStatus` reaches `'connected'`)
- [ ] If email is configured: request a magic-link and confirm the email arrives

If the WebSocket does not connect, open the browser console. Close codes and reasons are logged there. Common values:

- `1008 Unauthorized origin` — add the domain to `ALLOWED_ORIGINS` and restart
- `1008 Authentication required` — the session cookie is missing; check cookie `SameSite` / `Secure` settings and proxy headers
- `1008 Invalid session` — the session token is not in the database; confirm Step 3 completed cleanly

---

## Quick-reference command summary

```bash
# 1. Check env vars
echo "DB: ${DATABASE_URL:+SET}, SECRET: ${SESSION_SECRET:+SET}"

# 2. Test DB connectivity
psql "$DATABASE_URL" -c "SELECT 1;"

# 3. Apply migrations
npm run db:push

# 4. Seed trivia
npm run ensure:trivia

# 5. Build (production only)
npm run build

# 6. Start server
npm start          # production
# or
npm run dev        # development

# 7. Health checks
curl -s http://localhost:5000/api/health | jq .          # DB liveness
curl -s http://localhost:5000/api/health/trivia | jq .   # trivia coverage
```
