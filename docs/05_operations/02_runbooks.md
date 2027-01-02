# Runbooks

Step-by-step procedures for common operational tasks. Each runbook is self-contained — work through the numbered steps in order.

---

## RB-01: Restart the Service

**When to use:** Process is down, memory leak, unresponsive, or post-deploy.

**Development:**

```bash
# Kill the running dev process (Ctrl+C), then:
npm run dev
```

**Local machine / Docker (current hosting):**

The app no longer runs on Replit — it runs on a local machine and is reproducible via `docker compose up`; a production host is TBD. The process listens on `$PORT` (default `5000`) and handles `SIGTERM` / `SIGINT` with a 10-second graceful shutdown window (`server/index.ts` lines 432-446). A forced exit fires after 10 seconds if graceful shutdown hangs.

1. Send `SIGTERM` to the process (`docker compose restart`, or stop/start the local process).
2. Wait for log line: `HTTP server closed`.
3. Confirm the process restarts and you see:
   ```
   serving on port 5000
   TriviaBot initialized successfully
   SupportBot initialized successfully
   All initialization complete, server is ready
   ```
4. Run `GET /api/health` to confirm the DB is reachable (`"status":"ok"`), then `GET /api/health/trivia` to confirm the trivia database is healthy.

---

## RB-02: Reseed Trivia Questions

**When to use:** `GET /api/health/trivia` returns `unhealthy` (zero questions), or after a database wipe.

The safest path is `ensure:trivia`, which checks before seeding and exits cleanly if questions already exist.

```bash
# Idempotent check-then-seed (preferred)
npm run ensure:trivia

# Force-seed the built-in 225-question dataset (15 per interest) unconditionally
npm run seed:trivia

# Import questions from external APIs (adds to existing questions)
npm run fetch:trivia         # OpenTDB, normal mode
npm run fetch:trivia:max     # OpenTDB, maximum mode (many duplicates — see note below)
npm run fetch:food           # The Trivia API (food/other categories)
npm run fetch:all            # fetch:trivia:max + fetch:food combined

# View current coverage statistics
npm run trivia:stats
```

> **Note on `fetch:trivia:max`:** Maximum import mode hits the OpenTDB API repeatedly and discards a large number of duplicates (18,990+ were skipped on the last bulk import). Prefer targeted runs unless you specifically need a bulk refresh.

After seeding, re-check the health endpoint:

```bash
curl -s https://coffeeshop.chat/api/health/trivia | jq '{status, questionCount, emptyInterests}'
```

The `ensure:trivia` script (`scripts/ensure-trivia-questions.ts`) also calls `pool.end()` after completion, so it is safe to run standalone.

---

## RB-03: Rotate the Session Secret

**When to use:** Secret is exposed, compromised, or as part of periodic rotation policy.

The `SESSION_SECRET` environment variable is used to sign cookies and session tokens. Rotating it invalidates all existing sessions — all users will be logged out.

1. Generate a new secret (128 hex characters recommended):
   ```bash
   node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
   ```
2. Update `SESSION_SECRET` in your platform's secrets/environment manager (do **not** commit the value to version control).
3. Restart the server (follow RB-01). All current sessions become invalid immediately on restart.
4. Communicate the forced logout to users if warranted (e.g., post a notice in the app).
5. Monitor `logs/security.log` for `SESSION_EXPIRED` and `AUTH_FAILURE` events to confirm normal re-authentication traffic.

The `.env.production.example` file shows the expected format; `.env.example` line 18 contains the key name: `SESSION_SECRET`.

---

## RB-04: Clear Expired CSRF Tokens Manually

**When to use:** Unusual database table bloat, or after a mass session rotation where you want to clean up stale tokens immediately rather than waiting for the 5-minute interval job.

The server automatically calls `storage.cleanupExpiredCsrfTokens()` every 5 minutes (verified in `server/routes.ts` lines 3546-3552). To trigger a manual clean without restarting:

```bash
# Connect to the database directly and run:
DELETE FROM csrf_tokens WHERE expires_at < NOW();
```

Verify the cleanup ran:

```bash
SELECT COUNT(*) FROM csrf_tokens WHERE expires_at < NOW();
-- Expect: 0
```

---

## RB-05: Clear Expired Rate-Limit Rows Manually

Same pattern as RB-04. The server calls `storage.cleanupExpiredRateLimits()` every 5 minutes.

```bash
# Manual cleanup:
DELETE FROM rate_limits WHERE reset_time < NOW();

# Or: DELETE FROM rate_limit_entries WHERE window_start < NOW() - INTERVAL '1 hour';
# (Use the actual table name from your schema)
```

---

## RB-06: Clear Expired Anonymous Sessions Manually

The server calls `storage.deleteExpiredAnonymousSessions()` every 1 minute (verified in `server/routes.ts` lines 3536-3543).

```bash
# Manual cleanup (adjust table/column name to match schema):
DELETE FROM sessions WHERE is_anonymous = true AND expires_at < NOW();
```

---

## RB-07: Re-run Database Schema Push

**When to use:** Schema drift after a code deploy, or on a fresh database.

```bash
npm run db:push
```

This runs `drizzle-kit push` against `DATABASE_URL`. Review the migration diff before confirming in production.

---

## RB-08: Rebuild and Redeploy

The app runs on a local machine (production host TBD) and is reproducible via Docker.

```bash
# Local machine — build client + server bundle, then start
npm run build
npm start                       # or: NODE_ENV=production node dist/index.js

# Docker — rebuild image and bring the stack up
docker compose up --build -d
```

The production build is served from `dist/public/`. The server validates that directory exists at startup and throws a hard error if absent (see `server/index.ts` lines 270-277). A CI gate (`.github/workflows/ci.yml`) runs the build and type checks on push.

The production server is deployed in stages (backup, build, migrate, switch), as written in [Single-VPS deployment → Updating](../03_hosting/06_hetzner_deployment.md). Its last step is `./deploy/prune-docker.sh`, which removes old rollback images and build cache; a deploy that skips it leaves several GB behind each time. If `df -h /` on the server shows the disk filling, run that script (`DRY_RUN=1` first to see what it would remove).

---

## RB-09: Restore the Database from Backup

**When to use:** Data loss, corruption, or a botched migration. Backups are taken nightly (see [01_daily_operations.md](01_daily_operations.md) §9).

Restore into a **scratch** database first to verify the dump, then promote to live only if needed. `scripts/restore-db.sh` refuses to target the live `geowhisper` DB unless `ALLOW_LIVE_RESTORE=yes`.

```bash
# Verify the latest dump into a scratch DB (safe — never touches live)
bash scripts/restore-db.sh latest geowhisper_restore_check

# Promote to live (stop the app first):
ALLOW_LIVE_RESTORE=yes bash scripts/restore-db.sh latest geowhisper
```

Full procedure, off-machine location, rotation, and the periodic restore drill are documented in [../04_database/04_backup_restore.md](../04_database/04_backup_restore.md). RTO ~minutes, RPO ~24 h.

**Production (single-VPS stack):** the nightly dumps written by `deploy/backup.sh` are encrypted with `age` (`geowhisper-*.sql.gz.age`) and the private key is deliberately **not on the server**. A restore is run from the machine that holds the key — the exact pipeline is step 5 of [B8 in the deployment guide](../03_hosting/06_hetzner_deployment.md). Without the key no backup can be read. If the server itself is gone, use the copy on the remote instead: the same guide (B8, step 5) has the commands for a restore on another machine, proven on 2026-12-29.

---

## RB-10: Review the Invite Request Queue

**When to use:** Regularly during the closed beta (e.g. daily/weekly alongside the admin panel spot-check — [01_daily_operations.md](01_daily_operations.md) §7) — self-serve invite requests (`POST /api/invite/request`) accumulate in a `pending` queue that only an admin action clears. Nobody is told when one arrives. With staff mail configured (`MODERATION_ALERT_EMAIL`), the daily moderation summary (from 09:00 Dhaka time) has the line "Invitation requests waiting — N" until the queue is empty: a number only, no addresses or notes.

1. Sign in at the admin panel (the server's `ADMIN_PANEL_PATH` setting, default `/admin`; add `/login` for the sign-in form) → the **Invites** tab (`client/src/components/admin/InviteRequestsQueue.tsx`). It opens on the `Pending` filter.
2. For each pending row, decide:
   - **Approve** — mints a single-use invite code (label `invite-request`), links it to the request, and — if email is configured (`isEmailConfigured()`) — emails the code to the requester via `sendInviteCodeEmail`.
   - **Deny** — marks the row `denied`. No email is sent (silent; consistent with the generic public response the requester already saw at submission time). A denied requester can be re-considered later only if the row is deleted first (re-submitting the same email while the row exists is a silent no-op).
3. **"Not emailed" path**: after approving, check the row's `emailSent` flag in the queue. `emailSent: false` means Resend is unconfigured (`RESEND_API_KEY` unset) or the send failed — the approval still happened and the code is shown in the row (`XXXX-XXXX` format). Copy it and deliver it to the requester manually (e.g. by replying to whatever channel they used to reach you). The approval is **not** rolled back on a failed send, so don't re-approve — just resend the same code shown in the panel. Approved rows also show a `codeStatus` marker: `code used` means the requester already signed up with it; `code REVOKED` means it was revoked via the CLI — never hand out a used or revoked code.
4. **Old rows go by themselves**: `approved` and `denied` rows are deleted 90 days after the decision (`startInviteRequestCleanup`, hourly). `pending` rows stay until someone decides, so do not leave them: deny what you will not approve. To remove a row sooner, for example when the person asks, use the row's **Delete** action (`DELETE /api/admin/invite-requests/:id`). Either way the email is free for a new request. See [Privacy and GDPR §11](../08_security/04_privacy_and_gdpr.md).
5. Deleting a row never revokes an already-minted code — code revocation stays a separate, deliberate action via `scripts/mintInviteCodes.ts --revoke <CODE>` (see the Development Commands section of `CLAUDE.md`).

---

## RB-11: An Admin Lost Their Phone

**When to use:** an admin cannot produce a code from their authenticator app.

**Check reviewer coverage before planned changes.** A two-step reset temporarily removes review eligibility. For resets, suspensions, demotions or removals, run this read-only check inside the app container with the target admin's email.

```bash
npx tsx scripts/checkReviewerCoverage.ts --email admin@example.org
```

Check the number of pending reviews that would be blocked, upcoming tasks losing their only reviewer and tasks needing a new owner. Some tools hide PostgreSQL warnings. If a change is urgent, proceed immediately. Arrange an authorized replacement if needed and check [Reviewer readiness](../07_business_process/02_user_and_admin_management.md#525-reviewer-readiness) after the change.

**If shortage emails are missing**, check [Reviewer shortage history](../07_business_process/02_user_and_admin_management.md#526-proactive-reviewer-shortage-alerts), `RESEND_API_KEY` and `FROM_EMAIL`. If no eligible admins remain, use the usual access recovery process. Check the worker logs for delivery failures before changing mail settings.

**Emergency operator setup**

1. Set `REVIEWER_EMERGENCY_EMAIL` to one monitored operator mailbox in the server environment. Configure the same address on every app instance, with `RESEND_API_KEY` and a verified `FROM_EMAIL`. Leave it unset to disable operator mail. The worker never substitutes `MODERATION_ALERT_EMAIL`.
2. Apply the updated environment to all app instances. Inside the app container run `npm run moderation:mail` without arguments. The `reviewerEmergency` field should show `ready`. The check prints no address and sends nothing. `unset`, `invalid` and `mailDisabled` indicate missing contact, malformed address or unavailable staff email respectively.
3. Review [Emergency operator alerts](../07_business_process/02_user_and_admin_management.md#527-emergency-operator-alerts). On startup an existing outage can trigger email immediately. Only the current stage is sent. Failed sends retry after five minutes while still relevant. Recovery retries end after 24 hours or when a new outage begins.
4. When a super admin is available, arrange a [test email](../07_business_process/02_user_and_admin_management.md#528-testing-emergency-email-delivery) after setup or a mailbox change. Use the [test reference and receipt code](../07_business_process/02_user_and_admin_management.md#529-confirming-emergency-email-receipt) within 30 minutes to confirm delivery. If an accepted message is missing, check the provider's delivery log and the receiving mailbox's spam filters. The moderation queue test command targets a separate setting.

**Recover sign-in after losing a phone**

1. **They still have a backup code:** they sign in with it ("Use a backup code instead"). Moving to a new phone in **Security** needs a code from the old app, so if the old phone is gone for good, continue with step 2 to set the step up afresh.
2. **No app and no backup codes:** on the server, inside the app container (whoever can run this can already read the database):

   ```bash
   cd /opt/geowhisper
   docker compose -f docker-compose.prod.yml --env-file .env.production exec app \
     npx tsx scripts/resetAdminTwoStep.ts --email <their admin email>
   ```

   This clears their secret and backup codes, ends all their admin sessions and writes `reset_two_step` to the admin audit log. At their next sign-in (password) they set the step up again and get new backup codes.
3. Confirm who is asking before you reset: the reset is the only thing standing between a stolen password and the panel.

**If `ADMIN_TWO_STEP_KEY` itself is lost or changed:** every stored secret becomes unreadable, so no admin can finish signing in. Set a new key (`openssl rand -hex 32`), restart (RB-01), and run the reset for each admin.

---

## RB-12: The Backup Alert Arrived

**When to use:** an email "CoffeeShop backup problem" arrived. `deploy/backup-check.sh` sends it when the last backup run failed, or when no **complete** backup (dump, upload, read-back from the remote, prune) was recorded in the last 24 hours, and repeats it every night until one completes.

1. Read the last run in the log on the server:

```bash
tail -n 30 /opt/geowhisper/backups/backup.log
```

2. Match the `ERROR:` line:

| Line | Meaning | What to do |
|---|---|---|
| `HTTP error 401` or another rclone error at the upload | The remote refused the upload (often an expired sign-in). The dump is on the server's disk. | Renew the remote's sign-in (`rclone config reconnect onedrive:`), then run the backup by hand. |
| `the copy read back from … is missing or different` | The upload did not arrive intact. Nothing was pruned. | Run the backup by hand; if it repeats, check the remote's free space and its status page. |
| `pruning old copies on … FAILED` | The new backup is safe; old copies were not removed from the remote. | Check the remote, then run the backup by hand. Copies older than the retention must not pile up: the Privacy Policy gives a time limit for backups. |
| `is < 1KB` | The dump itself failed (database container down?). | `docker compose … ps`; fix the database, then run the backup by hand. |
| No run at all in the log for last night | cron did not start it, or the server was down at 02:15. | `crontab -l`; check the uptime monitor for last night. |

3. Run it by hand and confirm:

```bash
APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup.sh && APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup-check.sh
```

Expected: `backup complete: …` and `backup check: ok`.

**If the alert itself cannot be sent** the check logs `ERROR: cannot send the alert` (a mail setting is missing) or `ERROR: the alert email could not be sent` (the mail service refused) in the same log. `deploy/backup-check.sh --test` sends a test email.

