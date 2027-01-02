# Authentication and Authorization

GeoWhisper supports four authentication modes. All modes ultimately produce a session token stored as an `httpOnly` cookie. See [User and Admin Management](../07_business_process/02_user_and_admin_management.md) for operational procedures around account creation and admin provisioning.

---

## 1. Anonymous Session (Default)

Most users authenticate anonymously. The flow is:

1. Client calls `POST /api/users/anonymous` with username, interests, and optional location data.
2. Server creates a row in the `users` table and a row in the `anonymousSessions` table containing a `crypto.randomUUID()` session token and an expiry timestamp of **30 days from creation** (was 2 hours; raised by founder decision 2026-07-16 so returning registered users aren't bounced back through the closed-beta invite gate every couple of hours — closed-beta gate UX). The lifetime is a single `SESSION_TTL_MS` constant in `server/routes.ts`, overridable via the `SESSION_TTL_DAYS` env var (default 30), and it drives both this DB `expiresAt` and the cookie `maxAge` so the two can never drift apart. The expiry is enforced on every lookup using a parameterized `gt(expiresAt, new Date())` comparison (timezone-safe on non-UTC Postgres).
3. The token is set as an `httpOnly`, `sameSite=strict` cookie (`sessionToken`). In production the `secure` flag is also set. The browser clears any legacy copy in local storage on startup and logout. Authentication responses omit the token from JSON.
4. All subsequent requests are authenticated by `authenticateSession` middleware in `server/routes.ts`, which reads the cookie (falling back to the `Authorization: Bearer` header) and validates it against the `anonymousSessions` table.

The `anonymousSessions` schema (`shared/schema.ts`):

```
anonymousSessions(id, userId, sessionToken [unique, varchar 255], expiresAt, createdAt)
```

There is no generic `sessions`/`connect-pg-simple` table — the app uses custom session tokens only. (The vestigial express-session table and dependency were removed.)

---

## 2. Email + Password Authentication

Users who link an email address gain password-based login:

1. A user links an email to their account via `POST /api/users/link-email`, supplying email and password. There is no separate email registration route.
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

### Password reset

The emailed link opens the website's `/password-reset/:token` page, which posts `{ newPassword }` to `POST /api/auth/password-reset/:token`. The token is the credential, so both clients send this request (and the reset request itself) without a CSRF token: the visitor is signed out and cannot have one. Pinned by `tests/integration/passwordResetFromClient.test.ts`.

### Password reset invalidates existing sessions

After a successful password reset, the server calls `storage.deleteUserSessions` to delete **all** of the user's session rows. Any session token issued before the reset is therefore immediately unusable — a stolen or pre-reset cookie cannot survive a password change. This forces re-authentication on every device following a reset.

The live connections of those sign-ins are closed too (`endLiveSessions` in `server/routes.ts`, since 2027-01-02). A live connection is checked only when it opens, and since a person may have several at once, an intruder's would otherwise go on receiving every message. Signing out closes the connections of that sign-in, linking an email or deleting one's account those of the others, an admin's deletion all of them. Pinned by `tests/integration/severalDevices.test.ts`.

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
5. On password success, set a ten-minute pending cookie. Require authenticator enrollment, a fresh app code or a single-use backup code. After verification, replace the token, reset failed attempts, update `lastLogin` and grant a session lasting at most 24 hours with a 30-minute idle timeout.
6. Return `mustChangePassword` flag — the client enforces the password-change gate.

### Admin session validation (`requireAdmin` middleware, `server/adminAuth.ts`)

- Reads `adminSessionToken` cookie.
- Looks up the session in `adminSessions`; returns 401 if missing or expired and clears the cookie.
- Rejects pending sessions with 401. Attaches `req.admin = { id, userId, role, permissions }` for completed sessions.
- `requireAccess` checks the required tool against the current grants. See [Moderator access](../07_business_process/01_moderation_workflow.md#210-moderator-access).

### Emergency administrator lockdown

The [lockdown control](../07_business_process/02_user_and_admin_management.md#58-emergency-administrator-lockdown) stores a shared deadline and revision in `server_settings`. Database time determines whether lockdown applies. Visible panels refresh every 30 seconds. Each change requires a super admin, CSRF protection, a fresh authenticator code, a reason and explicit confirmation. A transaction serializes changes and records the actor, reason, deadlines, revision and number of sessions ended. Automatic expiry requires no scheduled job or manual release.

Starting lockdown rotates moderator access revisions and deletes moderator sessions in the same transaction. Once committed, revoked cookies cannot authorize new requests. Moderator eligibility checks also cover sign-in and assignments. Previously authorized operations may finish. Lockdown does not undo earlier actions or remove information already displayed.

Authenticated admin writes default to HTTP 423 (`ADMIN_LOCKDOWN`) during the freeze. The exceptions in `server/lockdownPolicy.ts` cover incident response, session maintenance and account security. The approval transaction allows only emergency reviews while locked. Other decisions return 409. Check the policy and add tests when introducing an emergency operation or a new admin route outside `requireAdmin`.

### Lockdown incident reports

The startup migration creates `admin_lockdown_incidents`. Activation records session counts and a stable incident ID in the same transaction as revocation. The ID survives extensions and release. The deadline closes the report automatically. Lockdowns already active during the upgrade remain enforced without creating a partial report.

[Report reads](../07_business_process/02_user_and_admin_management.md#59-lockdown-incident-reports) require a super-admin session, disable caching and commit a `view_lockdown_incident` entry before returning data. The server groups selected audit actions from activation up to, but excluding, release or expiry. The counts can change if underlying audit records are erased. Only the initiating and releasing administrators' current usernames appear, with a fallback for removed accounts.

Rejected requests increment fixed categories on the incident observed during authorization. Some rejections occur before CSRF validation. The counters omit requester identities, request bodies, URLs, reasons and credentials. A failed counter update logs a generic error and the request stays blocked.

### Lockdown notifications

The startup migration adds `admin_lockdown_alerts` and schedules expiry for any ongoing incident. The lockdown transaction records each change, replaces scheduled expiry on extension and removes it on early release. Database time controls visibility. Blocked-request counters share an incident row lock with spike detection. Only the nine most recent request timestamps and last spike time are needed for the rolling check.

The [live notices](../07_business_process/02_user_and_admin_management.md#510-lockdown-notifications) use a separate admin-only server-sent event stream. Each server with subscribers checks the latest visible event every three seconds. The stream revalidates the session and super-admin role before each signal or heartbeat. The signal contains only a refresh instruction. The status endpoint supplies the latest five events within 24 hours. Allow streaming without proxy buffering and keep the existing status poll enabled.

Staff email uses `RESEND_API_KEY` and a verified `FROM_EMAIL`. Lockdown mail goes to individual staff addresses independently of `MODERATION_ALERT_EMAIL`. The worker wakes after a committed change or spike and checks every 15 seconds for expirations and missed work. It claims each event and recipient pair once across workers, rechecks the current role, suspension, two-step enrollment and address before sending, and reuses the same provider delivery key on retries. Failed claims are eligible again after five minutes. Events older than one hour are excluded from email. No private panel URL, member data, recipient list, incident reason or request details appear in the message body.

### Lockdown alert acknowledgment

New start and spike events store an acknowledgment deadline 15 minutes after the event. The startup migration leaves historical events informational. The panel tracks outstanding work independently of the recent history limit. Server-sent refresh signals cover changes to pending and overdue counts.

The [acknowledgment action](../07_business_process/02_user_and_admin_management.md#511-acknowledging-critical-lockdown-alerts) requires a completed super-admin session, current two-step enrollment, CSRF validation and explicit confirmation. The first accepted update records the acting user and database time and writes an `acknowledge_lockdown_alert` audit event in the same transaction. A deleted account cannot reopen an alert because acknowledgment status uses the timestamp.

Once a critical alert is due, the worker replaces any unsent initial notice with a reminder. It uses a distinct delivery key per event and recipient and checks the acknowledgment again immediately before delivery. Only active super admins enrolled by the reminder deadline are eligible. Reminders use the existing five-minute retry lease and one-hour email window measured from the original event. The window does not expire the panel task.

### Incident follow-ups

[Follow-up tasks](../07_business_process/02_user_and_admin_management.md#512-incident-follow-ups) require a signed-in super admin. The startup migration creates `incident_follow_ups` with a link to the original incident. Writes require CSRF protection and an active, two-step-enrolled super admin. The server verifies owner eligibility and locks the staff and task rows during changes. It checks the task revision and permits only the assigned owner to record completion. Completed tasks stay closed. Identical open action text within an incident is rejected regardless of capitalization.

The server audits list views and mutations. Task text, completion notes and review notes stay out of the audit metadata and reminder emails. The worker checks deadlines and pending review age every minute using database time. It claims individual deliveries and rechecks ownership, eligibility, deadline and completion before sending. Failed deliveries can retry after five minutes with the same delivery key. Open tasks retain their delivery records across the 30-day cleanup. A message already submitted to the provider may still arrive after completion.

For [high-risk corrective actions](../07_business_process/02_user_and_admin_management.md#513-independent-review-of-high-risk-follow-ups), the server rejects downgrades and direct completion. Each owner submission creates a row in `incident_follow_up_reviews`. A partial unique index permits one pending submission per task. Pending work cannot be edited, reassigned or resubmitted. The reviewer must be an eligible super admin distinct from both the owner account and the submitting user. There is no single-admin override.

For high-risk assignments and submissions the server checks reviewer availability against the active, two-step-enrolled staff roster under lock. The owner cannot count as a reviewer. Acknowledgment permits recording work during a coverage gap. It confers no review permissions. The audit records `acknowledgedNoReviewer: true` only when the write proceeds without a reviewer.

Only super admins can read the [reviewer readiness roster](../07_business_process/02_user_and_admin_management.md#525-reviewer-readiness). The server records aggregate counts in the `view_reviewer_readiness` audit details and withholds the response if the audit fails. A database trigger warns operators before a suspension, demotion, deletion or two-step reset removes the sole reviewer for pending or assigned upcoming work. The warning contains counts only and permits emergency action. Review permissions stay unchanged.

The [shortage monitor](../07_business_process/02_user_and_admin_management.md#526-proactive-reviewer-shortage-alerts) serializes observations across workers with a transaction lock. The startup migration creates `reviewer_shortage_events`. Its history contains timestamps, severity, escalation status, an episode identifier and staff counts. Emails omit task details, identities and panel URLs. Delivery keys include the episode, stage and admin ID. Workers recheck eligibility and current coverage before sending, retry failed claims after five minutes and preserve deduplication records during long shortages and the recovery window. Normal 30-day cleanup resumes afterward.

The [emergency operator contact](../07_business_process/02_user_and_admin_management.md#527-emergency-operator-alerts) is a server setting and grants no admin role or login capability. Operator messages omit staff identities, case information and links. The startup migration creates `reviewer_emergencies` and `reviewer_emergency_mail`. Each delivery uses an outage-specific mailbox fingerprint, stage and stable provider key. Before sending, the worker checks the current roster, outage and destination again. The panel receives only the configuration state, timings, delivery stages and failure counts. Raw provider errors and mailbox addresses stay out of audit records.

[Emergency email tests](../07_business_process/02_user_and_admin_management.md#528-testing-emergency-email-delivery) require super admin credentials, CSRF and explicit confirmation. The server checks enrollment and reserves the shared cooldown under a database lock. It commits a `test_reviewer_emergency_mail` audit entry and the corresponding `reviewer_emergency_tests` row before contacting the provider. The security audit export includes the outcome. A mailbox fingerprint scopes the 30-day reminder. The panel and export receive no mailbox address, fingerprint or provider error text. Erasing an administrator can remove attribution without clearing the cooldown.

[Receipt confirmation](../07_business_process/02_user_and_admin_management.md#529-confirming-emergency-email-receipt) stores a test-specific digest. The server checks the current mailbox and locks the test row before comparing the code. Each valid submission records a `confirm_reviewer_emergency_mail` audit action with its administrator, test ID and outcome. The transaction clears the digest on confirmation or the fifth wrong attempt. Expiry uses the database clock and takes effect before hourly cleanup removes stale digests. The receipt code cannot grant access, satisfy sign-in checks or trigger real emergency alerts. Audit exports preserve the original send outcome and show confirmations separately.

The server checks the task revision and submission ID under lock. Approval also requires the submitter to remain the eligible owner. A reviewer may still request changes when the owner loses access. The decision, task update and audit event commit together. The audit records the submission ID and decision. The server calculates [personal escalations](../07_business_process/02_user_and_admin_management.md#516-review-escalations) from open high-risk submissions pending for at least 24 elapsed hours. It checks the current reviewer’s enrollment, role, suspension status and independence from the owner and submitter. The panel requires no email configuration.

The worker uses the earlier of the task deadline and the escalation time to choose the email and order deliveries. Both triggers share the existing delivery key for the task, submission, review stage, frozen deadline and recipient. Workers claim that key atomically and reuse it for provider retries. The worker rechecks the pending submission and reviewer eligibility before sending each message. A decision invalidates unsent review reminders, and a new submission receives a distinct key.

[Reviewer coverage alerts](../07_business_process/02_user_and_admin_management.md#517-reviewer-coverage-alerts) check the current staff roster for each pending high-risk submission. The count, blocked list and email worker use the same eligibility check. Coverage notices go only to active, two-step-enrolled super admins, including a submitter who needs to arrange coverage. They contain no names, task details, notes or panel URLs. They grant no review rights.

Coverage notices have a separate delivery key per task, submission and recipient. The worker rechecks eligibility and the absence of an independent reviewer before each delivery. Restoring coverage stops unsent notices while leaving the submission and the normal reminder schedule intact. Coverage is computed from live records. Reviewers remain eligible while offline.

Only super admins can read [review history](../07_business_process/02_user_and_admin_management.md#514-review-history), including after closure. Each page request checks the task revision under a shared lock. The server records `view_incident_follow_up_reviews` with the actor, task, revision, offset and returned count. It withholds the page if the audit transaction fails. Responses use `no-store` and the panel drops inactive history pages from the query cache.

The [turnaround report](../07_business_process/02_user_and_admin_management.md#515-review-turnaround) is available only to super admins. It returns aggregate counts, durations and the reporting period. It excludes names, task IDs and notes. Each read records `view_incident_review_turnaround` and the selected number of days. If the audit transaction fails, the server withholds the report. Opening a matching task list makes a separate audited request for follow-ups, including the queue and period in the audit metadata. These reads use `no-store` and leave the existing approval rules unchanged.

The startup migration creates `incident_review_coverage` for [reviewer coverage history](../07_business_process/02_user_and_admin_management.md#518-reviewer-coverage-history). PostgreSQL triggers record intervals in the same transaction as a submission, decision or change to staff eligibility. The roster trigger checks additions, removals and changes to role, linked user, suspension or two-step enrollment. Intervals store the review reference, timestamps and whether any independent reviewer was eligible. They contain no reviewer identities or session activity. Pending reviews start tracking at migration time. Earlier waits remain untracked. History and turnaround reads use the same super-admin restrictions and audits described above.

Only super admins can open [weekly review lists](../07_business_process/02_user_and_admin_management.md#520-investigating-a-weekly-trend). The server validates each requested week against the eight complete UTC weeks in the chart. The read-only response includes task actions, submission references and timing information. It omits staff names, submission text and review notes. Opening the history performs the separate revision check and audited history read described above.

Each weekly list request that returns data, including an empty page, records `view_incident_weekly_reviews` with the actor, week start, metric, offset and returned count. An audit failure withholds the page. Responses use `no-store` and inactive pages are removed from the query cache.

The [weekly review alert](../07_business_process/02_user_and_admin_management.md#521-weekly-review-alerts) worker reads eight completed UTC weeks on startup and every five minutes. Each server caches the eight aggregate rows in memory. Status requests evaluate these aggregates using the current [weekly thresholds](../07_business_process/02_user_and_admin_management.md#522-configuring-weekly-alert-thresholds). A failed check leaves the last successful result available until the week rolls over. The next successful check replaces it. Opening the comparison still requires the audited turnaround read. The [threshold preview](../07_business_process/02_user_and_admin_management.md#524-previewing-weekly-alert-impact) runs locally using that report and seven earlier weeks of aggregate data. Editing a draft makes no additional requests.

Only super admins can save weekly thresholds. The server requires CSRF protection, explicit confirmation and the revision from the most recent status read. Emergency lockdown blocks saves. A transaction lock serializes changes, including the first edit. Each change writes a fresh revision to `server_settings` under `review_trend_thresholds` and records `set_review_trend_thresholds` with the actor and previous and new thresholds. Both writes commit together. Missing or invalid settings fall back to the defaults.

Weekly notices use the existing staff mail configuration. The worker rechecks the saved settings, the week and the recipient’s active super-admin role and two-step enrollment before delivery. Both reasons share a delivery key per week and recipient. The database claim and provider idempotency key prevent duplicate sends during retries and overlapping worker runs. Notices omit staff names, task details, counts, review text and panel URLs.

Only super admins can read [weekly threshold history](../07_business_process/02_user_and_admin_management.md#523-threshold-change-history-and-rollback). The server records `view_review_trend_threshold_history` with the viewer, revision, offset and count. If the audit transaction fails, the server withholds the page. Responses use `no-store` and the client drops inactive history pages. The history uses current usernames and retained `set_review_trend_thresholds` records. The server returns only validated threshold values, attribution, timestamps and change references.

Rollbacks require the same authorization, CSRF protection, confirmation and current revision as a save. The server reads and validates both snapshots from the selected settings change inside the write transaction. Only the earlier values can be restored. A successful rollback that changes settings creates a new revision and a `set_review_trend_thresholds` entry attributed to the administrator performing the rollback. Its `rollbackOf` field references the original change. The weekly delivery key stays unchanged.

### Security audit exports

Only super admins can load [audit summaries and CSV reports](../07_business_process/02_user_and_admin_management.md#57-security-audit-exports). The server checks CSRF, explicit confirmation and a fresh authenticator code for each export. The response uses `no-store`. A completed database transaction records the actor, filters and row count before the server returns the file. The browser may still cancel the download after the server records it.

The server selects a fixed set of metadata columns. It extracts only specific decision codes and validated access request IDs from audit details. CSV generation quotes values, escapes embedded quotes, replaces line breaks and control characters, and prefixes formula-like values with an apostrophe.

### Administrator activity alerts

The [Staff alerts](../07_business_process/01_moderation_workflow.md#28-staff-alerts) scanner groups recorded exports, applied permission changes and sensitive access submissions by the acting administrator’s user ID. This preserves attribution if staff roles change. Reviews require a different super admin. If there is only one super admin, alerts about their activity remain unavailable until someone else holds that role.

The alert stores audit references and fixed labels. The detail endpoint can show the affected moderator’s username or a numeric export row count. It omits raw audit details, reasons, exported content and session data. Alerts never change permissions, suspend accounts or approve requests.

### Temporary moderator permissions

The server keeps temporary tools separate from permanent grants. Both request authorization and assignment queries check `moderator_temporary_grants` against the current database time. Only unexpired, open grants count. Manual changes lock the moderator row, validate the displayed revision and record the decision and session revocation in one transaction. Each grant retains its issuing user, start, deadline, end time and closure reason. An automatic expiry uses the scheduled deadline even if cleanup runs later. See [the operator workflow](../07_business_process/01_moderation_workflow.md#212-temporary-moderator-access).

### Independent approval for sensitive grants

The server compares each proposed permanent grant with the moderator’s locked permanent permissions and checks all requested temporary additions. New `deleteAccounts` or `settings` grants go to `moderator_access_requests`. Authorization and assignment queries ignore these proposals. Each signer must be a super admin and supply a fresh authenticator code. Only the requester can withdraw.

A decision locks the proposal and staff rows, verifies the original revision, permissions, eligibility and deadline, and applies only the stored selection. Approval, session invalidation, any dependent grant cleanup and audit entries commit together. The original temporary end time remains an upper bound. The request ID links submission, decision and grant records. See [Sensitive access requests](../07_business_process/01_moderation_workflow.md#213-sensitive-access-requests).

Access request email goes to enrolled, unsuspended super admins. The worker checks the current request, recipient and alert stage again before sending. The delivery key combines the request, recipient and stage. Workers claim each key atomically in `moderation_deliveries`, reuse it for provider retries and retry unsent claims after five minutes. On restart only the current stage is eligible. These messages use staff addresses independently of `MODERATION_ALERT_EMAIL`. They do not change the shared moderation inbox’s last delivery time. See [access request alerts](../07_business_process/01_moderation_workflow.md#access-request-alerts).

### Quarterly access reviews

The server applies the [quarterly review deadline](../07_business_process/01_moderation_workflow.md#211-quarterly-moderator-access-reviews) alongside inactivity checks. Super admins are exempt. An overdue moderator cannot open or finish an admin session, use protected APIs or receive assignments. Review confirmation locks the moderator row, checks the revision, verifies that every approved grant already exists and records the new deadline and audit entry together. The deadline uses calendar months in UTC. Expiry preserves the grant list and any separate suspension.

### Moderator inactivity

Panel interactions persist on the moderator account after session deletion. The server checks the [60-day inactivity deadline](../07_business_process/02_user_and_admin_management.md#56-automatic-suspension-for-moderator-inactivity) when issuing a pending session, completing sign-in and authorizing requests. The hourly worker rechecks eligibility under a row lock and records the suspension and work release atomically. Only a super admin can restore access. A password reset cannot reopen an expired account.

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
Returns: { "csrfToken": "<64-hex-char token>", "userId": "<account id>" }
```

The server atomically creates or reuses a private key in `csrf_tokens` for up to one hour. It derives a token from the authenticated session using HMAC-SHA256. Multiple tabs with the same session receive the same token. A separate sign-in receives a different token. Staff requests use a separate namespace.

### Using the token

Clients must include the token as a request header:

```
X-CSRF-Token: <token>
```

The `csrfProtection` middleware in `server/security.ts`:
1. Extracts the authenticated user or admin ID from `req.user` / `req.admin`.
2. Retrieves the unexpired key and derives the expected token.
3. Checks the token format and compares the values with `crypto.timingSafeEqual()`.
4. Rejects invalid tokens with HTTP 403 and code `CSRF_INVALID` before the route handler runs. The web client refreshes and retries the user request once if the account is unchanged.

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
| `adminSessionToken` | yes | production or HTTPS enabled | strict | 10 minutes pending, 24 hours verified, 30-minute idle limit enforced server-side |
| `adminBrowser_<admin ID>` | yes | production or HTTPS enabled | strict | 90 days |

The two session cookies use `path=/`. The recognition cookie uses `path=/api/admin/auth/two-step` and survives normal logout. It never replaces either sign-in step. On logout, server-side session rows are deleted before the cookie is cleared to prevent token reuse from captured cookies.
