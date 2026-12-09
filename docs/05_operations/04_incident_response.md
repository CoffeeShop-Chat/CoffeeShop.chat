# Incident Response

Ordered playbooks for the most likely operational incidents. Each playbook ends with a "confirm resolved" step.

---

## IR-01: Abuse / Report Spike

**Symptoms:** Admin panel shows a sudden increase in pending post or user reports; `logs/security.log` shows elevated `USER_REPORTED` events; users DM complaining about harassment or spam.

### Response steps

1. **Triage the queue.** Sign in at `/admin` → Post Reports (or User Reports). Sort by newest. Look for a pattern: same reporter, same reported user, same content type.

2. **Check for a single bad actor.** If one user is filing all reports (report bombing), dismiss the reports and consider a temporary ban via the admin panel.

3. **Check for coordinated spam.** If multiple users are reporting the same poster:
   - Review the flagged posts.
   - Delete posts that violate guidelines (logged as `POST_DELETED` in `security.log`).
   - Ban the posting user if confirmed (`USER_BANNED`).

4. **Check rate-limit logs.** A spike in `RATE_LIMIT_EXCEEDED` on the report endpoints alongside a spike in reports may indicate automated submission:
   ```bash
   grep '"event":"RATE_LIMIT_EXCEEDED"' logs/security.log | tail -50
   ```

5. **Monitor after actioning.** Watch for new reports over the next 30 minutes. If the volume does not drop, the user may have created new accounts — check for users with similar usernames or creation timestamps.

6. **Confirm resolved.** Report queue returns to baseline; `USER_REPORTED` event rate returns to normal in `security.log`.

---

## IR-02: Bot Outage (TriviaBot or SupportBot)

**Symptoms:** Users report the bot is not responding; `logs/app.log` shows `TriviaBot not found` or `SupportBot not found`; startup logs show `Failed to initialize TriviaBot`.

### Diagnosis

```bash
# Check app.log for initialization errors
grep -i "triviabot\|supportbot\|initialize" logs/app.log | tail -30

# Check the trivia health endpoint
curl -s https://coffeeshop.chat/api/health/trivia | jq .
```

### Response steps

**Case A: Bot user record missing from database**

The bot initializers (`initializeTriviabot`, `initializeSupportbot`) run at every startup and recreate the record if absent. A restart is sufficient:

1. Restart the server (see [02_runbooks.md — RB-01](02_runbooks.md)).
2. Confirm startup log shows `TriviaBot initialized successfully` and `SupportBot initialized successfully`.

**Case B: TriviaBot responds but game cannot start — "No trivia questions in database"**

The health endpoint will return `{ "status": "unhealthy" }`. Reseed:

1. Follow [02_runbooks.md — RB-02](02_runbooks.md).
2. After seeding, confirm `GET /api/health/trivia` returns `status: healthy`.
3. Test a game manually: open a chat with TriviaBot and type `start`.

**Case C: Trivia degraded (some interests have zero questions)**

The bot can still function — the difficulty-fallback logic will pull from other interests. This is non-urgent but should be remediated:

1. Run `npm run trivia:stats` to identify which interests are depleted.
2. Run a targeted import (e.g., `npm run fetch:trivia`) or manually add questions via the admin panel.

**Case D: SupportBot FAQ not found**

SupportBot seeds 13 FAQ entries from `server/seedSupportFaqs.ts` on first run. If the entries are missing:

1. Restart the server. `seedSupportFaqsIfEmpty()` runs at startup and will reseed.
2. Confirm in logs: `✓ Successfully seeded 13 FAQ entries`.

**Confirm resolved.** Type `help` to the affected bot in chat and verify it responds correctly.

---

## IR-03: Database Down

**Symptoms:** Server returns 500 on all API calls; startup log shows `DATABASE_URL must be set` or connection errors; `logs/app.log` shows repeated database errors.

### Response steps

1. **Verify the connection string.** Check that `DATABASE_URL` is still set and points to the correct host:
   ```bash
   echo $DATABASE_URL | sed 's/:\/\/.*@/:\/\/***@/'   # mask credentials
   ```

2. **Check database provider status.** For Neon (`*.neon.tech`), visit [https://neonstatus.com](https://neonstatus.com). For self-hosted Postgres, check the service:
   ```bash
   pg_isready -h <host> -p <port>
   ```

3. **Test connectivity directly:**
   ```bash
   psql "$DATABASE_URL" -c "SELECT 1;"
   ```

4. **If the database is up but the schema is missing:** run `npm run db:push` to apply the latest Drizzle schema.

5. **Restart the server** once database connectivity is confirmed. The server will abort on startup if the database is unreachable (`server/db.ts` throws immediately).

6. **Confirm resolved.** Hit `/api/health/trivia` — a `healthy` or `degraded` response (not `error`) confirms database connectivity.

---

## IR-04: Leaked Secret Rotation

**When triggered:** A secret (session secret, Firebase service account, database URL, or API key) is accidentally committed to the repository, exposed in logs, or otherwise compromised.

### General principles

- Assume the secret is already being used by an attacker from the moment of exposure.
- Rotate first, investigate second.
- All secret rotation requires a service restart that invalidates in-flight operations.

### SESSION_SECRET

1. Generate a new 128-character hex secret:
   ```bash
   node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
   ```
2. Update the value in your platform secrets manager.
3. Restart the server. All existing user sessions are immediately invalidated.
4. Users will be prompted to log in again — communicate this if necessary.
5. Follow [02_runbooks.md — RB-03](02_runbooks.md) for the full procedure.

### DATABASE_URL

1. Rotate the database password in your provider's console (Neon: **Database → Connection Pooling → Reset password**).
2. Update `DATABASE_URL` in the platform environment.
3. Restart the server.
4. Revoke or invalidate any old connection strings that were exposed.

### FIREBASE_SERVICE_ACCOUNT_PATH / FIREBASE_SERVICE_ACCOUNT_JSON (service account key)

1. In Firebase Console → **Project Settings → Service Accounts**, revoke the compromised key.
2. Generate a new private key and download the JSON file.
3. Store the new file in a secure, non-version-controlled location with `chmod 600`.
4. Update the environment: `FIREBASE_SERVICE_ACCOUNT_PATH` where the server reads a key file, or — on the Docker production stack — replace the value of `FIREBASE_SERVICE_ACCOUNT_JSON` in `.env.production` with the new key as one line (`jq -c . <file>`, single-quoted).
5. Restart the server. Confirm log: `Firebase Admin SDK initialized with service account file`, or `… with the service account in FIREBASE_SERVICE_ACCOUNT_JSON`.

### After any rotation

- Check GitHub for any commits containing the old secret and request a secret-scanning alert review.
- Add the exposed secret patterns to your secret-scanning blocklist.
- Document the incident date, scope, and remediation in your incident log.
- Review `logs/security.log` for any `AUTH_FAILURE` or anomalous `ADMIN_LOGIN` events during the exposure window.

---

## Escalation Reference

| Severity | Criteria | Action |
|---|---|---|
| P1 | Service completely down; database unreachable; active exploit underway | Page on-call engineer immediately; initiate rotation/restart within 15 minutes |
| P2 | Bot outage; degraded trivia coverage; push notifications failing | Respond within 1 hour during business hours |
| P3 | Report queue spike; single user abuse; log warning patterns | Action within 24 hours |
