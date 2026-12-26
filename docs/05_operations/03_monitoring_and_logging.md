# Monitoring and Logging

---

## 1. Winston Logging Architecture

GeoWhisper uses [Winston](https://github.com/winstonjs/winston) (`server/logger.ts`) with two separate loggers:

| Logger | Export | Purpose |
|---|---|---|
| `appLogger` | `import { appLogger }` | General application events, request/response traces, bot lifecycle |
| `securityLogger` | `import { securityLogger }` | Authentication, rate-limiting, moderation, admin actions |

Both use JSON format with a `YYYY-MM-DD HH:mm:ss` timestamp and full error stack traces (`winston.format.errors({ stack: true })`).

**Log level** is controlled by the `LOG_LEVEL` environment variable (default: `info`).

### Transport configuration

In **development**, both loggers write to the console only (colourised, simple format).

In **production** (`NODE_ENV=production`), two file transports are added automatically:

| File | Logger | Max size | Rotation |
|---|---|---|---|
| `logs/app.log` | `appLogger` | 10 MB | 5 files, tailable |
| `logs/security.log` | `securityLogger` | 10 MB | 5 files, tailable |

The `logs/` directory must exist (or be created) on the server before first run. Winston will throw on startup if the path is unwritable.

### Request access log

`server/index.ts` instruments every `/api` request with a timing logger:

```
METHOD /path STATUS in Xms
```

In **development**, the JSON response body is also appended (truncated to 80 characters). In **production**, only method, path, status, and duration are emitted — response bodies are suppressed to prevent sensitive data from appearing in logs.

### Request-ID correlation (`X-Request-Id`)

A middleware in `server/app.ts` assigns every request a request id and surfaces it for end-to-end correlation:

- It reads the inbound `X-Request-Id` header; if present, the value is validated/clamped, otherwise a fresh id is generated (`crypto.randomBytes(4)`).
- The id is set on `res.locals.requestId` and echoed back on the **`X-Request-Id` response header**.
- The request access log line appends `[rid=<id>]`, so a single id ties together the client response, the Winston log entry, and (when configured) the Sentry event.

To trace a specific user report, ask for (or read from the response headers) the `X-Request-Id`, then grep the logs:

```bash
grep 'rid=<id>' logs/app.log
```

---

## 2. Security Event Logging

All security events go through `logSecurityEvent()` in `server/logger.ts`. The function strips `password` and `token` fields before writing. IP addresses arrive at this function **pre-hashed** by the `ipPseudonymizationMiddleware` (SHA-256, applied before any other handler — `server/index.ts` line 30).

### Structured event types (`SecurityEvent` enum)

| Category | Events |
|---|---|
| Authentication | `SESSION_CREATED`, `SESSION_EXPIRED`, `SESSION_DELETED`, `AUTH_FAILURE` |
| Rate limiting | `RATE_LIMIT_EXCEEDED` |
| Moderation | `USER_REPORTED`, `USER_RATED`, `USER_IGNORED` |
| User lifecycle | `USER_CREATED`, `USER_UPDATED` |
| Admin | `ADMIN_LOGIN`, `ADMIN_ACTION`, `USER_BANNED`, `USER_UNBANNED`, `USER_DELETED`, `POST_DELETED`, `REPORT_REVIEWED`, `REPORT_DISMISSED` |

Each event is logged with optional context fields: `userId`, `sessionId`, `requestId`, `ipAddress` (always a SHA-256 hash in production), `targetUserId`, and `additionalData`.

### Useful `grep` patterns for `logs/security.log`

```bash
# All auth failures
grep '"event":"AUTH_FAILURE"' logs/security.log

# All rate-limit hits (sorted by time)
grep '"event":"RATE_LIMIT_EXCEEDED"' logs/security.log

# Admin actions
grep '"event":"ADMIN_ACTION"\|"event":"USER_BANNED"' logs/security.log

# Activity for a specific (non-PII) user ID
grep '"userId":"<uuid>"' logs/security.log
```

---

## 3. Privacy Logging Policy

**This policy is enforced in production code, not just by convention.**

### What is NEVER logged in production

- Raw GPS coordinates (latitude/longitude)
- City or country names
- Any field that links a username to a physical location
- Passwords or session tokens (stripped by `logSecurityEvent`)
- Raw IP addresses (hashed to SHA-256 before any logging)

### What IS logged instead

- **Boolean flags** only: `GPS=true/false`, `City=true/false`
- Hashed IP addresses for security correlation
- User IDs (UUIDs, not usernames) for audit trail purposes

### Code evidence

From `server/routes.ts` (Local Posts route):

```typescript
// Privacy-safe logging: Only log boolean flags, never usernames with location
const hasGPS = user.latitude !== null && user.latitude !== undefined &&
               user.longitude !== null && user.longitude !== undefined;
const hasCity = user.country !== null && user.country !== undefined &&
                user.city !== null && user.city !== undefined;
// Development only:
if (process.env.NODE_ENV === 'development') {
  console.log(`[Local Posts] Request: GPS=${hasGPS}, City=${hasCity}`);
}
```

In **development mode**, more detail (including location booleans and some debug context) is logged to the console only. This detail is never written to `logs/security.log` or `logs/app.log`.

For the full GDPR privacy model see [../08_security/04_privacy_and_gdpr.md](../08_security/04_privacy_and_gdpr.md).

---

## 4. GA4 / Analytics Health

The client sends events to Google Analytics 4 via `https://www.googletagmanager.com`. The Content Security Policy (`server/index.ts`) explicitly allows:

```
scriptSrc: [..., "https://www.googletagmanager.com", "https://www.google-analytics.com"]
connectSrc: [..., "https://*.google-analytics.com", "https://*.analytics.google.com"]
```

**To verify GA4 is receiving data:**

1. Open the GA4 property → **Realtime** overview.
2. Navigate to the app in a separate browser window and perform a few actions.
3. Confirm events appear within 30–60 seconds.

If Realtime shows no data:
- Check browser console for CSP violations (`Content-Security-Policy` header blocked the GA script).
- Verify `VITE_GA_MEASUREMENT_ID` (or equivalent) is set in the build environment.

---

## 5. Firebase Cloud Messaging (Push Notification) Monitoring

Firebase Admin SDK initialises at module load time in `server/notificationService.ts`. Successful initialisation emits one of:

```
Firebase Admin SDK initialized with service account file
Firebase Admin SDK initialized with Application Default Credentials
```

If Firebase is not configured:

```
Firebase credentials not configured. Push notifications will not work.
```

### Log patterns to watch

| Log message | Meaning | Action |
|---|---|---|
| `Sent notification to user <id>: N success, 0 failure` | Healthy delivery | None |
| `Sent notification to user <id>: 0 success, N failure` | Every send was refused | Read the `Push refused` line that follows |
| `Push refused for user <id>: device no longer registered (<code>)` | Firebase says that device's push address is gone (app removed, address replaced) | None: the device is switched off and comes back when the app next registers |
| `Push refused for user <id>, device kept: <code>: <message>` | The refusal is not about the device: the server's Firebase permission (`messaging/mismatched-credential`, "Permission 'cloudmessaging.messages.create' denied" → give the service account the **Firebase Cloud Messaging API Admin** role), Apple's push key (`messaging/third-party-auth-error`), an outage, or a bad payload | Fix the cause; **no push reaches anyone until it is fixed**. Devices stay registered |
| `Deactivated N invalid device tokens` | Cleanup ran | Normal — unless N is unexpectedly large |
| `No active device tokens found for user <id>` | User has no registered devices | User may have uninstalled / not granted permission |

### Firebase Console checks

- **Cloud Messaging → Reports:** delivery rate, error types, token refresh rate.
- **Firestore / Realtime Database (if used):** not applicable — GeoWhisper stores tokens in the `device_tokens` PostgreSQL table only.

### Environment variables required

| Variable | Purpose |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Path to service account JSON (development) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | The service account key as one line of JSON (Docker / the single-VPS production stack) |
| `FIREBASE_PROJECT_ID` | Project ID for Application Default Credentials (Google infrastructure only) |

Never commit the service account JSON file. Add `serviceAccountKey.json` and `firebase-adminsdk-*.json` to `.gitignore`.

### Notification types supported

| Type | Trigger |
|---|---|
| `message` | New chat message while recipient is offline |
| `post_like` | Someone liked a post |
| `post_comment` | Someone commented on a post |
| `rating` | A user received a new star rating |

---

## 6. Background Job Monitoring

Three in-process intervals run for the lifetime of the server (no external scheduler). Failures are caught and logged to `console.error` (visible in `logs/app.log` in production):

| Job | Interval | Error log prefix |
|---|---|---|
| Anonymous session cleanup | 1 min | `Session cleanup error:` |
| CSRF token cleanup | 5 min | `CSRF token cleanup error:` |
| Rate-limit row cleanup | 5 min | `Rate limit cleanup error:` |
| Stale trivia session cleanup | 5 min | `Error cleaning up stale trivia sessions:` |

A restart always resets the interval timers. If a job fails repeatedly, investigate the database connection.

---

## 7. Sentry Error Tracking

Server-side exceptions are captured by **Sentry** (`@sentry/node`). Initialisation lives in `server/instrument.ts` and is **gated by the `SENTRY_DSN` environment variable** — if `SENTRY_DSN` is unset (e.g. in tests, which never import the module) the SDK is a no-op and nothing is sent. A live test event was verified end-to-end against the configured project.

**To use Sentry for triage:**

1. Open the Sentry project and review new/unresolved issues (grouped by stack trace).
2. Each event carries the request's `X-Request-Id`, so you can pivot to the matching `[rid=...]` line in `logs/app.log` (and vice-versa).
3. Sentry complements — does not replace — Winston structured logging. Winston remains the system of record for security events and the PII-safe request log; Sentry surfaces unhandled errors with stack traces for faster triage.

> **Uptime monitoring (done 2026-07-10):** UptimeRobot probes `GET /api/health` externally; public status page: <https://stats.uptimerobot.com/NRjJUsV7uv/803475007>.
> **Still TODO:** alerting beyond UptimeRobot's built-in notifications (paging on error spikes / in-log anomalies) is not yet wired up.

---

## 7a. Capacity signals (pool, timeouts, logs)

Settings added before open sign-up (2026-12-16) change what an overloaded server looks like:

- **Pool exhausted.** The app holds at most `DB_POOL_MAX` (default 30) connections. A request that waits more than 5 s for one fails with `timeout exceeded when trying to connect` instead of hanging. A burst of these in `docker compose logs app` means the database is the bottleneck.
- **Slow query cut off.** In production every statement is limited to `DB_STATEMENT_TIMEOUT_MS` (default 5000). A query that runs longer fails with `canceling statement due to statement timeout` (Postgres code `57014`). Occasional ones point at a missing index; a steady stream means the database is saturated. One-shot jobs in the container (the `migrate` service sets it already; any `docker compose exec app npx tsx scripts/...` run) should set `DB_STATEMENT_TIMEOUT_MS=0`.
- **Unhandled promise rejections** are logged as `[unhandledRejection] …` and the server keeps running (`server/globalErrorHandlers.ts`). Before 2026-12-16 a duplicate handler in `server/index.ts` exited the process on one. An uncaught exception still exits, and Docker restarts the container.
- **Docker logs** are capped at 5 × 20 MB per service (`docker-compose.prod.yml`), so `docker compose logs` only reaches back so far. Winston's own files under `/app/logs` are capped separately (10 MB × 5).
- **Load-test follow-ups (2026-12-16).** The local load test found the single Node process, not the database, to be the limit, with the conversation list the slowest endpoint. Three changes followed:
  - The list is now three queries whatever the number of chats. A single conversation returns its latest 500 messages.
  - A user's session row is kept in memory for `SESSION_CACHE_TTL_MS` (default 5 s). If a revoked session or changed profile ever seems to linger, set it to `0` and restart to rule the cache out.
  - The web client polls less often: discovery every 60 s, the feed every 45 s, and the chat list and tab badges every 60–90 s as a fallback to the WebSocket.
- **Quick look at the database:** `docker compose -f docker-compose.prod.yml --env-file .env.production exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select state, count(*) from pg_stat_activity group by 1"'`.

## 8. Health Endpoints

| Endpoint | Checks | Healthy response | Failure |
|---|---|---|---|
| `GET /api/health` | Database liveness (`select 1`) | `200 { "status":"ok", "db":"up", "timestamp":... }` | `503 { "status":"degraded", "db":"down", ... }` (no error detail — must not leak internals) |
| `GET /api/health/trivia` | Trivia question coverage per interest | `200 { "status":"healthy", ... }` | `503` when zero questions; `degraded`/`error` otherwise |

`GET /api/health` is the lightweight liveness/readiness probe (suitable for an external uptime monitor or Docker healthcheck). See [01_daily_operations.md](01_daily_operations.md) for the operator checklist and [09_troubleshooting/01_common_issues.md](../09_troubleshooting/01_common_issues.md) for the trivia coverage detail.
