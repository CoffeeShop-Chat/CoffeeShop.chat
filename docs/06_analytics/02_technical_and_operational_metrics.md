# Technical and Operational Metrics

This document describes the operational signals that matter for running GeoWhisper in
production, where each signal surfaces, and what to do when a threshold is crossed. For
the full logging configuration and log-file locations see
[../05_operations/03_monitoring_and_logging.md](../05_operations/03_monitoring_and_logging.md).

---

## Logging Infrastructure

### Winston loggers (`server/logger.ts`)

Two named Winston loggers are exported:

| Logger | Export name | Purpose |
|---|---|---|
| Application logger | `appLogger` | General server events, startup, bot init |
| Security logger | `securityLogger` | Auth, rate limits, moderation, admin actions |

Both use the same JSON format (`winston.format.json()` with a `YYYY-MM-DD HH:mm:ss`
timestamp and error stack capture). The log level for `appLogger` is read from the
`LOG_LEVEL` environment variable at startup, defaulting to `info`.

**Production file transports** are added automatically when `NODE_ENV=production`:

| File | Max size | Max files | Notes |
|---|---|---|---|
| `logs/security.log` | 10 MB | 5 (rotating) | `tailable: true` |
| `logs/app.log` | 10 MB | 5 (rotating) | `tailable: true` |

In development, output goes to the console only (colorized, simplified format).

### Structured security events

`logSecurityEvent()` writes a structured JSON record for every security-relevant action.
The full set of `SecurityEvent` enum values is:

```
SESSION_CREATED / SESSION_EXPIRED / SESSION_DELETED
AUTH_FAILURE
RATE_LIMIT_EXCEEDED
USER_REPORTED / USER_RATED / USER_IGNORED
USER_CREATED / USER_UPDATED
ADMIN_LOGIN / ADMIN_ACTION
USER_BANNED / USER_UNBANNED / USER_DELETED
POST_DELETED / REPORT_REVIEWED / REPORT_DISMISSED
```

IP addresses are pseudonymized before they reach this function — the
`ipPseudonymizationMiddleware` (registered before all other Express middleware in
`server/index.ts`) hashes client IPs with SHA-256 for GDPR compliance.

### HTTP request log line

Every API request is logged by the inline middleware in `server/index.ts`:

```
METHOD /path/to/route <status> in <ms>ms
```

Response bodies are included only in `NODE_ENV=development` to avoid leaking sensitive
data in production logs. Log lines are truncated to 80 characters.

---

## Rate-Limit Hits

All rate limiters live in `server/security.ts` and use `express-rate-limit`. When a limit
is exceeded the server returns HTTP 429 and (for WebSocket messages) fires a
`RATE_LIMIT_EXCEEDED` security event.

| Limiter | Window | Limit | Endpoint / context |
|---|---|---|---|
| `apiLimiter` | 15 min | 400 requests | All `/api` routes |
| `createUserLimiter` and `signupClientLimiter` | 1 hour | 50 per IP by default, 5 per cookie | Account creation |
| `messageLimiter` | 1 min | 30 | REST message routes |
| `postLimiter` | 15 min | 10 | Post creation |
| `reportLimiter` | 1 hour | 10 | User/post reports |
| `ratingLimiter` | 1 hour | 20 | User ratings |
| `userResetLimit` | 1 hour | 3 per email, 30 per IP | User password reset requests |
| `linkEmailLimiter` | 1 hour | 5 | Email linking |
| `userMagicLinkLimit` | 1 hour | 5 per email, 50 per IP | Magic link requests |
| `userLoginLimit` | 15 min | 10 per email, 100 per IP | User login attempts |
| WebSocket per-user | _(server/security.ts)_ | — | `sendMessage` via WS |

**What to watch** — Compare denials by endpoint and account. Many people may share a single mobile network address. Check independent evidence before intervening. See [Security baseline §2](../08_security/01_security_baseline.md) for the full limits.

---

## WebSocket Connection Health

WebSocket connections are held in a server-side `Map<userId, WebSocket>` declared in
`server/routes.ts`. This is a useful real-time gauge of connected users.

### Key behaviours to monitor

- **Authentication gate.** Connections that arrive without a valid `sessionToken` cookie or
  with an invalid/expired session are closed immediately with code `1008`. Each failed
  attempt is logged as `AUTH_FAILURE` in `security.log`. A spike here may indicate session
  hijacking attempts or a broken client cookie flow.
- **Origin validation.** In production, connections from origins not in `runtimeOrigins`
  are rejected with code `1008` and logged as `AUTH_FAILURE` with
  `reason: 'invalid_origin'`. In development the connection is allowed but warned.
- **Banned-user rejection.** When a banned user connects, the ban reason is sent to the
  client before the connection is closed. This is also logged as `AUTH_FAILURE`.
- **Heartbeat (ping/pong).** Clients send `{ type: 'ping' }`; the server replies with
  `{ type: 'pong', timestamp: Date.now() }`. Stale connections that stop responding do not
  send pings and will be caught by the cleanup interval.
- **Stale-connection cleanup.** A `setInterval` runs every 5 minutes and removes any
  `wsConnections` entries whose `readyState` is `CLOSED` or `CLOSING`. Each cleanup is
  logged via `console.log`. Monitoring for these log lines gives you a rough count of
  disconnections per interval.
- **Active connection count.** `wsConnections.size` is the live count. There is no
  built-in metrics endpoint exposing this value; add one to `/api/admin/stats` if needed.

---

## Database Health

The database layer (`server/db.ts`) uses Drizzle ORM over either the Neon serverless driver
(for `neon.tech` connection strings) or the standard `node-postgres` pool (for other
`DATABASE_URL` values). There is no application-level query-time instrumentation at present.

**What to watch:**

| Signal | Where it surfaces |
|---|---|
| Pool exhaustion / connection timeout | `console.error` from unhandled promise rejections in route handlers |
| Query errors | `console.error` calls inside `try/catch` blocks throughout `server/routes.ts` and `server/storage.ts` |
| Missing `DATABASE_URL` | Fatal throw at startup before any requests are served |
| Slow queries | Not yet instrumented — use Neon's built-in query insights or `pg_stat_statements` on self-hosted Postgres |
| Stale trivia-session cleanup errors | Logged as `console.error('Error cleaning up stale trivia sessions:', ...)` every 5 minutes |

The `uncaughtException` and `unhandledRejection` handlers in `server/index.ts` will
terminate the process on any unhandled database failure. In production, configure your
process manager (PM2, systemd, Replit Autoscale) to restart on exit and alert on repeated
restarts.

---

## Email Delivery

Email is sent via **Resend** (`server/emailService.ts`). The service is enabled only when
`RESEND_API_KEY` is set. If the key is absent, `isEmailConfigured()` returns `false` and
all send functions log a warning to `console.error`.

| Email type | Trigger |
|---|---|
| Verification email | Account email linking (`sendVerificationEmail`) |
| Welcome email | Successful email verification (`sendWelcomeEmail`) |
| Magic link | Passwordless login request (`sendMagicLinkEmail`) |
| Password reset | Password reset request (`sendPasswordResetEmail`) |

**What to watch:**

- Route handlers that call `sendVerificationEmail` return HTTP 500 to the client if the
  call fails, so email failures surface as 5xx errors in the HTTP request log.
- The Resend free tier allows 3,000 emails/month and 100/day. Approach either limit and
  transactional flows (email verify, magic link, password reset) will start failing.
  Monitor your usage in the Resend dashboard and set up their built-in delivery-failure
  webhooks.

---

## Push Notification Delivery

Push notifications use **Firebase Cloud Messaging** via the Firebase Admin SDK
(`server/notificationService.ts`). Firebase is initialized from
`FIREBASE_SERVICE_ACCOUNT_PATH` (service account JSON file) or `FIREBASE_PROJECT_ID`
(Application Default Credentials). If neither is set, `appLogger` emits a `warn` and all
push calls silently succeed (no-op).

Push notifications are sent when a chat message is delivered to an **offline** recipient
(i.e., not present in `wsConnections`). Failures are caught and logged as
`console.error('Failed to send push notification:', ...)` but do not fail the message
delivery itself — the message is always persisted to the database.

**What to watch:**

- A sustained stream of `Failed to send push notification` errors indicates a Firebase
  credential or quota problem; users with offline chat partners will receive messages but
  not be notified.
- Device tokens are stored in the `device_tokens` table. Stale tokens cause FCM to return
  `messaging/registration-token-not-registered`; check for that error string in logs and
  prune dead tokens from the table.

---

## Automatic flag quality

The admin panel shows confirmed, false positive and unassessed automatic cases closed in the last 30 days. Precision is confirmed divided by all explicitly assessed cases. A dismissal alone supplies no label. The denominator excludes unassessed cases, so the number depends on which cases moderators label. It cannot measure missed abuse or the false positive rate across all harmless messages. The [offline evaluation](../08_security/06_moderation_readiness.md) measures prompt behavior on labeled synthetic examples separately.

## Local model comparisons

The [observation dashboard](03_moderation_observation.md) measures agreement with independent staff labels on selected closed reports. Review the counts, abstentions and label disagreements by language and type of concern. The automatic flag precision metric above has a different population and denominator.

## Summary: Key Log Strings to Alert On

| Pattern in logs | Likely cause | Action |
|---|---|---|
| `AUTH_FAILURE` flood | Brute-force / invalid sessions | Rate-limit / block IP |
| `RATE_LIMIT_EXCEEDED` flood | Bot or broken client | Investigate hashed IP |
| `Failed to send push notification` | FCM credential / quota issue | Check Firebase console |
| `Resend not configured` / `Failed to send verification email` | Missing `RESEND_API_KEY` | Set env var; check Resend quota |
| `Error cleaning up stale trivia sessions` | DB connectivity issue | Check DB pool / connection string |
| `Uncaught Exception` / `Unhandled Rejection` | Fatal runtime error | Process will exit; check restart logs |
| `Could not find the build directory` | Missing `dist/public` | Run `npm run build` before starting |
