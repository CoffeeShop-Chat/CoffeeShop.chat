# Daily Operations

This page is a practical checklist for on-call engineers and operators. Work through it top-to-bottom at the start of each shift, and again at the end of any deploy.

---

## 1. Service Health

**Is the server process running and reachable?**

```bash
# Development / local
curl -s http://localhost:5000/api/health | jq .

# Production (host TBD — the app currently runs on a local machine, not Replit)
curl -s http://localhost:5000/api/health | jq .
```

The `GET /api/health` endpoint (`server/routes.ts`) checks database liveness (`select 1`) and returns:

```json
{ "status": "ok", "db": "up", "timestamp": "..." }       // HTTP 200
{ "status": "degraded", "db": "down", "timestamp": "..." } // HTTP 503 — DB unreachable
```

Expected: HTTP 200 with `"status":"ok"`. A `degraded`/503 response means the process is up but the database is unreachable. If the process is down entirely, consult [02_runbooks.md](02_runbooks.md) — "Restart the service."

---

## 2. Database Connectivity

The server aborts on startup if `DATABASE_URL` is missing (`server/db.ts` line 4). A successful startup log contains:

```
serving on port 5000
TriviaBot initialized successfully
SupportBot initialized successfully
All initialization complete, server is ready
```

If you see `Failed to start server` or `Error initializing TriviaBot`, check:

1. `DATABASE_URL` is set in the environment.
2. The database (Neon or Postgres) is accepting connections.
3. Run `npm run db:push` if schema is out of date.

---

## 3. Trivia Health Endpoint

```bash
GET /api/health/trivia
```

Responses:

| `status` | Meaning |
|---|---|
| `healthy` | All interests have at least one question |
| `degraded` | One or more interests have zero questions |
| `unhealthy` | No questions in database at all (HTTP 503) |
| `error` | Database query failed |

The response body includes `questionCount`, a per-interest `coverage` map, and an `emptyInterests` array. A `degraded` result does not prevent play (the difficulty-fallback logic in `TriviaGameEngine.getNextQuestion` will use other interests), but it is worth investigating. See [05_bot_operations.md](05_bot_operations.md) for the reseed runbook.

---

## 4. Bot User Records

Verify both bot accounts exist and are marked active in the `bot_users` table:

```bash
# Quick check via server logs at startup:
# "TriviaBot already exists with ID: <uuid>"
# "SupportBot already exists with ID: <uuid>"
```

If either bot is missing from the database, restart the server — `initializeTriviabot()` and `initializeSupportbot()` are called at startup and will recreate the bot user if absent.

---

## 5. Log Review

Production writes two rotating log files (max 10 MB each, 5 files kept):

| File | Contents |
|---|---|
| `logs/app.log` | General application events (Winston `appLogger`) |
| `logs/security.log` | Security events (Winston `securityLogger`) |

Both streams also print to the console. In development, only the console stream is active.

Scan for these patterns:

```
# Error-level entries
ERROR:
Uncaught Exception:
Unhandled Rejection:
CRITICAL: No trivia questions

# Security events to watch
RATE_LIMIT_EXCEEDED  (spike → possible abuse)
AUTH_FAILURE         (repeated → credential stuffing attempt)
USER_BANNED          (volume change vs. baseline)
```

Server-side errors are also captured by **Sentry** (`@sentry/node`, initialised in `server/instrument.ts`, gated by the `SENTRY_DSN` env var — a no-op if unset). For triage, open the Sentry project and review new/unresolved issues; each captured event is correlated with the request's `X-Request-Id` (also present on the response header and in the request log line as `[rid=...]`). Use the request id to pivot between a user report, the Winston log line, and the Sentry event.

For full logging details see [03_monitoring_and_logging.md](03_monitoring_and_logging.md).

---

## 6. Firebase Push Delivery

Open **Firebase Console → Cloud Messaging → Reports** and check:

- Delivery success rate vs. prior day.
- Spike in `Deactivated N invalid device tokens` in `logs/app.log` (means many users uninstalled or tokens expired — normal churn, but a large spike may indicate a deployment issue).

See [03_monitoring_and_logging.md](03_monitoring_and_logging.md) for the log patterns to watch.

---

## 7. Admin Panel Spot-Check

Sign in at `/admin` and verify:

- Pending post reports queue is not growing unboundedly.
- Bug reports and feature requests from SupportBot are being reviewed.
- No users with suspiciously many reports remain un-actioned.
- Invites tab: pending requests are being approved/denied in reasonable time. The daily summary email gives their number while any are waiting; no email is sent when one arrives. Decided rows are deleted automatically after 90 days; pending rows are not. See [Runbooks — RB-10](02_runbooks.md).
- Joining tab: the rule is what you expect. A change applies to new sign-ups immediately and is recorded in the admin log (`update_join_policy`; venue coordinates are not logged); existing members are never affected. In the Users tab, a "joined nearby" label marks accounts that joined by being near the venue, without an invitation. **Web and mobile:** the web client supports all four rules. The Android app supports all four rules. On iOS the location check is wired (`mobile/ios/Podfile` compiles in the `LocationWhenInUse` and `LocationAccuracy` handlers of `react-native-permissions`; `mobile/ios/CoffeeShopMobile/Info.plist` carries the two usage strings; "Precise: Off" is handled like Android's Approximate) and was run on the iOS simulator on 2026-12-02 with location pre-granted or revoked: inside the radius, outside it and permission refused all behave. **Not yet seen by anyone:** the system location prompt itself, the "Precise: Off" path, and a physical iPhone. An iOS build cannot launch without a `GoogleService-Info.plist` in the app bundle (not in the repo and not yet a member of the Xcode target). App versions 1.3 and earlier still understand only "code required or not": on a `nearby` server they stop at the code screen, where every code is reported invalid, and on a `nearby_or_code` server they can join with a code only. Sign-up limits are per IP address (`server/security.ts`): 5 account creations per hour and 10 location checks per minute, and refused attempts count too. Visitors on a venue's shared Wi-Fi usually share one address, so only about five people per hour can create accounts from the venue network. This is a known limit, not yet tuned for venues.

---

## 8. Background Job Health (in-process intervals)

The server runs the following in-process `setInterval` jobs (verified in `server/routes.ts`, `server/index.ts`, `server/inviteRequests.ts` and `server/reportEvidenceCleanup.ts`):

| Job | Interval | Log message on work |
|---|---|---|
| Expire anonymous sessions (`deleteExpiredAnonymousSessions`) | Every 1 minute | silent unless error |
| Clean up expired CSRF tokens (`cleanupExpiredCsrfTokens`) | Every 5 minutes | silent unless error |
| Clean up expired rate-limit rows (`cleanupExpiredRateLimits`) | Every 5 minutes | silent unless error |
| Expire stale trivia game sessions (idle > `TRIVIA_SESSION_IDLE_HOURS`, default 24h; marks `status='expired'`) | Every 5 minutes | `Cleaned up N stale trivia game sessions` |
| Expire stale duels (`expireStaleDuels`) | Every 5 minutes | silent unless error |
| Purge expired conversation-report evidence (`purgeExpiredReportEvidence`, 90-day retention) | At startup, then every hour | `Purged N expired report-evidence rows` |
| Delete invitation requests decided more than 90 days ago (`purgeDecidedInviteRequests`) | At startup, then every hour | `Deleted N old invitation request(s)` |

These run inside the server process. If the server was recently restarted, confirm no backlog of stale rows caused startup lag.

The report-evidence purge enforces the moderation-evidence retention policy: snapshots are deleted 90 days after their parent report reaches a terminal status (or, for evidence orphaned by a cascaded-away report, 90 days after capture). This is the operational half of the legal-obligation retention described in [Content Moderation §1](../08_security/05_content_moderation.md) and the GDPR retention table — a failing job means evidence is retained **past** 90 days, so treat a repeating `Report evidence purge error:` log line as a compliance issue, not just a health blip.

---

## 9. Nightly Database Backup

A launchd agent (`scripts/launchd/com.geowhisper.backup.plist`) runs `scripts/backup-db.sh` daily at 03:00, writing a `pg_dump` custom-format dump to the off-machine backups folder (`BACKUP_DIR`, 14-day rotation). Confirm last night's run succeeded:

```bash
# Tail the backup log in the backups folder — look for a recent "backup OK" line
tail -n 5 "$BACKUP_DIR/backup.log"
```

If `backup.log` shows `Operation not permitted` / exit 126, the launchd job lacks macOS Full Disk Access (a one-time grant to `/bin/bash` is required — until then the effective RPO is unbounded). Full setup, rotation, and restore details are in [../04_database/04_backup_restore.md](../04_database/04_backup_restore.md). RTO is ~minutes, RPO ~24 h.

---

## End-of-Day Sign-Off Checklist

- [ ] Service is responding (HTTP 200 with `"status":"ok"` on `GET /api/health`)
- [ ] `GET /api/health/trivia` returns `healthy` or acceptable `degraded`
- [ ] No unhandled `ERROR` or `CRITICAL` entries in logs
- [ ] No new unresolved issues in Sentry (or they are triaged)
- [ ] Security log shows no unusual `AUTH_FAILURE` or `RATE_LIMIT_EXCEEDED` spikes
- [ ] Firebase push success rate is within normal range
- [ ] Last nightly backup shows `backup OK` in `backup.log`
- [ ] Admin reports queue is being actioned
