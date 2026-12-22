# User and Admin Management

This document covers how admin accounts are created, the two roles and their permissions, the admin panel's address (a server setting), account security mechanics, and ongoing maintenance tasks. All details are verified against `scripts/createAdmin.ts`, `server/adminAuth.ts`, `server/adminRoutes.ts`, and `shared/schema.ts`.

For authentication and session security details see `../08_security/03_authentication_and_authorization.md`.

---

## 1. Admin Account Creation

Admin accounts are fully independent of regular user accounts. Each admin has a dedicated email-and-password credential stored in the `admins` table; there is no dependency on Replit Auth or the regular user authentication flow.

### 1.1 Running the Create-Admin Script

The `scripts/createAdmin.ts` script is the only supported way to provision new admin accounts. Run it with `tsx` from the repository root:

```bash
# Minimal — generates a cryptographically secure 16-character password
npx tsx scripts/createAdmin.ts --email admin@example.com

# Explicit password (must meet complexity requirements — see section 3)
npx tsx scripts/createAdmin.ts --email admin@example.com --password "YourPassword123!"

# Create a moderator instead of a super_admin
npx tsx scripts/createAdmin.ts --email moderator@example.com --role moderator

# Skip sending a welcome email (useful when SMTP is not yet configured)
npx tsx scripts/createAdmin.ts --email admin@example.com --no-email
```

Replace `admin@example.com` and `YourPassword123!` with real values. **Never commit credentials to source control.**

**What the script does:**

1. Validates the email format and checks that no admin with that email already exists.
2. Generates or validates the password.
3. Creates a stub row in the `users` table (required by the schema's foreign-key constraint; the stub username is `admin_<timestamp>`).
4. Inserts a row into `admins` with `must_change_password = true` when the password was auto-generated, or `false` when an explicit password was supplied.
5. If SMTP is configured and `--no-email` was not passed, sends a welcome email containing the credentials.

The terminal output shows the generated password exactly once. Copy it immediately — it cannot be retrieved later.

**Prerequisites:**

- `DATABASE_URL` must be set in the environment.
- Database migrations must have been applied.

### 1.2 Welcome Email

A welcome email is sent automatically if SMTP environment variables are configured. Set the following in your `.env` file:

```
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=your-smtp-user@example.com
SMTP_PASS=<app-specific-password>
SMTP_FROM=noreply@yourapp.com
APP_URL=https://your-app-url.com
```

Supported providers: Gmail (use an app-specific password after enabling 2FA), SendGrid, AWS SES, Mailgun.

---

## 2. Admin Roles

Two roles are defined in `ADMIN_ROLES` in `shared/schema.ts`: `super_admin` and `moderator`. The default when `--role` is omitted is `super_admin`.

### 2.1 Capability Matrix

| Capability | Super admin | Moderator permission |
|---|---|---|
| Review reports and remove posts | Yes | Case review |
| Read conversation evidence and review decisions | Yes | Private evidence |
| Search user accounts, timelines and network links | Yes | Account investigations |
| Suspend, ban, unban and review appeals | Yes | Bans and appeals |
| Delete regular user accounts | Yes | Account deletion, off by default |
| Manage joining policy, invitations and server identity | Yes | Server management, off by default |
| Handle bug reports and feature requests | Yes | Support |
| Create, review and soft-delete trivia questions | Yes | Trivia management |
| Permanently delete trivia questions or delete moderator accounts | Yes | Never |
| Change moderator permissions | Yes, with a fresh authenticator code | Never |
| Export the security audit | Yes, with a fresh authenticator code | Never |
| Delete a super admin or oneself | No | Never |

The server enforces grants, conflicts and independent approvals. See [Moderator access](01_moderation_workflow.md#210-moderator-access) for defaults, dependencies and how to edit grants.

### 2.2 Checking the Admins Table

```sql
SELECT email, role, last_login, created_at FROM admins ORDER BY last_login DESC;
```

---

## 3. Password Requirements

All admin passwords — whether set via the script or changed in-panel — must satisfy:

- At least 12 characters
- At least one uppercase letter (A–Z)
- At least one lowercase letter (a–z)
- At least one digit (0–9)
- At least one special character: `!@#$%^&*()_+-=[]{};<>?`

Passwords are hashed with bcrypt at 12 salt rounds. Auto-generated passwords are 16 characters produced by `generateSecurePassword()` in `server/passwordUtils.ts`.

### 3.1 Second sign-in step (required for every admin)

After the password, every admin types a 6-digit code from an authenticator app (any free one: Google Authenticator, Microsoft Authenticator, 2FAS, Aegis, Passwords on iPhone). There is no way to turn it off.

- **First sign-in:** the panel shows a QR code (or a key to type), asks for one code to check it works, then shows 10 backup codes once. Keep them away from the phone, for example in a password manager.
- **Every sign-in:** password, then a code. A code works once. Five wrong codes or passwords in a row pause sign-in for 15 minutes.
- **In the panel, Security** (header): how many backup codes are left, **Make new codes** (the old ones stop working) and **Move to a new phone**. Both ask for a code from the current app.
- **Lost phone:** sign in with a backup code. With no backup codes left, someone with server access runs the reset ([Runbook RB-11](../05_operations/02_runbooks.md)).
- A password reset does not remove the second step.

---

## 4. Admin Panel URL

The admin panel's address is a server setting, `ADMIN_PANEL_PATH` (default `/admin`; one path segment of letters, digits, `-` and `_` — anything else keeps the default, and the startup log says so without printing the value). An operator who sets their own value keeps it out of everything a visitor receives:

- The client bundle contains no admin address. The server adds a `<meta name="admin-panel-path">` tag only to the page it serves **at** that address (`server/adminPanelPath.ts`); the router reads it (`client/src/lib/adminPanelPath.ts`) and registers the admin routes only then. On every other page there are no admin routes, so a wrong guess lands on the normal "not found" page.
- `robots.txt` does not list it. Admin pages are kept out of search engines with an `X-Robots-Tag: noindex, nofollow` header and a matching `<meta name="robots">` tag instead.
- Emailed admin links (password reset, welcome) and `scripts/createAdmin.ts` build their URLs from the same setting.

This is a small hurdle against automated scanning, **not** access control: an address leaks through browser history, screenshots and shared links. The admin password, the account lockout and the login rate limit are the real protection. Changing the value needs a restart, and links in admin emails sent before the change stop working.

With `<ADMIN_PANEL_PATH>` standing for the value in force, the routes registered in `client/src/App.tsx` are:

| Path | Purpose |
|---|---|
| `<ADMIN_PANEL_PATH>`/login | Admin login page |
| `<ADMIN_PANEL_PATH>` | Admin panel (requires active session) |
| `<ADMIN_PANEL_PATH>`/reset-password | Request a password-reset email |
| `<ADMIN_PANEL_PATH>`/reset-password/:token | Complete reset with token |

Both the login and panel pages inject a `<meta name="robots" content="noindex, nofollow">` tag at mount time to prevent search-engine indexing.

---

## 5. Login and Session Flow

### 5.1 Authentication

1. A successful password check at `POST /api/admin/auth/login` starts a ten-minute pending session. The `adminSessionToken` cookie is HTTP-only, SameSite Strict and secure in production.
2. Complete enrollment or enter an authenticator code or single-use backup code. Successful verification replaces the pending token with a fresh token valid for up to 24 hours. The old cookie cannot access the panel.
3. If `mustChangePassword` is true, the panel opens the password-change dialog.

### 5.2 Session Validation

Protected routes use `requireAdmin` to verify a completed sign-in and load the current role and permissions. A missing, pending or expired session returns 401. A missing grant returns 403. Changing permissions ends all of the affected moderator's admin sessions.

### 5.3 Logout

`POST /api/admin/auth/logout` deletes the session row from `admin_sessions` and clears the cookie.

### 5.4 Moderator sessions and emergency suspension

Open **Moderator sessions** as a super admin. Search by username or filter for signed-in, pending or suspended accounts. Signed-in and pending counts measure sessions. Suspended counts measure moderators. The dashboard includes moderators with no sessions so you can suspend access even while someone is offline. Super admins cannot target themselves or other super admins.

Use the device label, short session reference, start time and expiry to identify a session. Labels come from the browser and can be inaccurate. Older sessions may have no label. Last request is the latest recorded admin API request, including background refreshes. Writes are limited to once every 30 seconds. The session-status check does not update this timestamp. **Last interaction** shows the most recent activity the panel reported or the verification time if there has been none.

| Action | Effect |
|---|---|
| End session | Ends one session, including a sign-in waiting for a second step. Other devices keep access. |
| Sign out everywhere | Ends all current admin sessions and pending sign-ins. The moderator can sign in again. |
| Suspend access | Ends all sessions and blocks admin sign-in until explicitly restored. Releases claims and unfinished corrections, and cancels pending bulk bans and child-safety unban requests. Emergency interventions remain available for independent review. |
| Restore access | Allows a new two-step sign-in using the moderator's current permissions. Old sessions, cancelled requests and prior assignments stay closed. |

Each change requires a fresh code from your authenticator app, a reason of 10–500 characters and explicit confirmation. Check **Recent actions** for the latest 25 entries. Keep credentials, private messages and personal details out of the reason. If another administrator has changed access, refresh the list and reassess before resubmitting.

Revoked credentials stop authorizing new requests as soon as the database change commits. Visible panels check every 30 seconds and on focus. Existing regular user sessions are separate. If compromise is suspected, use **Suspend access**, review outstanding cases and ensure control of the account and authenticator has been recovered before restoration. Neither a password reset nor expiry of the failed-login lockout clears a suspension.

### 5.5 Inactivity sign-out and sign-in alerts

The server signs staff out of the panel after 30 minutes without interaction or 24 hours after verification, whichever comes first. Typing, clicking, tapping and scrolling in a visible panel count. The panel reports gestures at most once every 15 seconds. Background refreshes and switching tabs do not extend a session. All tabs sharing that session count toward the same deadline.

A warning appears two minutes before sign-out. Select **Stay signed in** to extend an idle session or **Sign out now** to leave. At the 24-hour limit you must sign in again. Save unfinished work before leaving the panel. A staff member already signed in at rollout may have to sign in again because older sessions use the time of two-step verification.

Super admins see a count on **Sign-in alerts**. It refreshes every 30 seconds while the panel is visible. Alerts appear after successful verification, including first enrollment and the first visit from each browser after rollout. Recognition lasts up to 90 days from that first visit. Clearing cookies, private browsing or a change of browser or operating system may produce a new alert.

1. Match the username, time, sign-in method, device label and short session reference. Contact the account owner separately if the sign-in is unfamiliar.
2. If immediate action is needed, use **Moderator sessions** to end sessions or suspend access. Ask the server operator to secure a super admin account.
3. Choose **Review sign-in**, select an outcome, confirm the details and enter a fresh authenticator code. Another active super admin must review your own sign-in when one is available.
4. **Review history** shows the outcome and reviewer. Flagging a concern forgets that browser. It leaves sessions and account permissions unchanged. Forced sign-out and suspension clear browser recognition across the account.

### 5.6 Automatic suspension for moderator inactivity

**Moderator sessions** shows a count of moderators within seven days of suspension. Use **Show due accounts** to see the earliest deadlines first. Check the last panel activity, deadline and reminder status for each account. **Recent actions** identifies automatic suspensions under **Inactivity policy**. Super admins and regular member accounts are exempt.

The 60-day period starts at account creation. Completing two-step admin sign-in or interacting with the admin panel restarts it. Passive polling, a password alone, a password reset and activity in the regular app do not count. On the first rollout, existing moderators have at least seven days to return. Restarting the server preserves that deadline.

The server checks for email reminders at startup and hourly. With `RESEND_API_KEY` and a verified `FROM_EMAIL`, it sends a reminder to the moderator's staff address during the last seven days and another during the last 24 hours. If the worker misses the first window, only the final reminder goes out. **Reminder sent** means the provider accepted the current reminder. If mail is unavailable, contact the moderator directly. The deadline still applies.

At the deadline, admin access stops. The next hourly check records the suspension and applies the same session and case cleanup as **Suspend access**. Emergency reviews stay open. To reinstate someone, verify they still need the role and use **Restore access** with a reason and a fresh authenticator code. This starts a new 60-day window and requires a fresh sign-in. Previous sessions and assignments stay closed.

### 5.7 Security audit exports

Super admins can open **Security audit** to download a CSV. The default range includes today and the previous six UTC days.

1. Select **From** and **Through**. Both dates are included, with a maximum of 90 days per report.
2. Choose **All administrators** or one staff account. The counts show matching events by type. Use **Refresh counts** to include recent activity.
3. Choose **All events** or one event type. If more than 10,000 events match, narrow the dates, administrator or event type. The server refuses oversized downloads to avoid incomplete files.
4. Enter a fresh authenticator code, confirm that you will keep the file private and choose **Download CSV**. Changing any filter clears your confirmation. Store the file only where authorized staff can access it.

| Event type | What the administrator filter matches |
|---|---|
| Admin actions | Actions performed by this account, including moderation decisions, access changes and audit views or exports |
| Sign-in alerts | The account that signed in and triggered an alert. Recognized sign-ins without alerts are outside this report |
| Inactivity suspensions | Automatic suspensions of this account. Manual suspensions appear among the acting administrator’s actions |

Rows are newest first. Use `administrator_user_id` to follow an account across username changes. The name reflects the current username. Match `access_request_id` to connect a sensitive permission request, decision and resulting grant. To trace a sign-in review, match its `target_id` to the alert’s `event_id`. The outcome column includes recorded sign-in review results, sensitive access decisions and session management actions.

The server logs each summary load and successful export. A summary covering today can include its own view. Downloads use current records and counts may change between preview and export. The export itself appears in subsequent reports. CSV files omit raw audit details, reasons, message content, staff email addresses, IP data and session identifiers.

### 5.8 Emergency administrator lockdown

Use **Emergency lockdown** at the top of the admin panel when moderator credentials may be compromised. Only super admins can use this control. For an isolated account, **Suspend access** can contain the incident without interrupting the rest of the team.

1. Check the active moderator session and unfinished sign-in counts. Choose 15 minutes, 1 hour (default) or 4 hours.
2. Enter a brief incident reason (10–500 characters), supply a fresh authenticator code and confirm the sign-out. Keep credentials, private messages and personal details out of the reason.
3. Check the banner for the deadline, the number of sessions ended and who last changed the lockdown. Review sign-in alerts and audit summaries. Suspend any moderator who should stay locked out after the deadline.
4. Use **Extend lockdown** to add time to the current deadline or **End lockdown** to release early. Both require a new reason, code and confirmation. If another super admin changes the state, close the form and review the latest status.

Activation ends all active and unfinished moderator sign-ins and blocks new ones. Routine admin changes and security audit CSV downloads are frozen for everyone. Super admins retain read access, account recovery, sign-in reviews, session revocation, moderator suspension, feature pauses and emergency holds with independent review. Existing member sessions and super-admin sessions continue.

Lockdown expires automatically. Eligible moderators must sign in again. Existing grants keep their original deadlines, individual suspensions remain in effect and pending permission proposals require a new request. Review outstanding moderation decisions before acting on them. After release, use **Security audit** to check who started, extended or ended lockdown.

### 5.9 Lockdown incident reports

Each new lockdown automatically creates one report. As a super admin, open **Incident reports** beside the lockdown controls. Use **Refresh report** for an updated snapshot or **Older incident** and **Newer incident** to browse the history. The server logs every successful report view. Dates appear in your local time.

| Report field | How to read it |
|---|---|
| Lockdown activity | See who started the lockdown, the number of extensions and the final scheduled deadline. Early release includes the time and acting super admin. Automatic expiry uses the deadline. |
| Moderators affected | Each moderator with at least one live admin session or pending sign-in counts once. The two session totals count individual devices or attempts. Expired sessions are excluded. |
| Blocked requests | Counts include moderator sign-ins stopped after password verification, frozen admin writes and eligible non-emergency approval decisions blocked by lockdown. Repeated attempts count separately. Invalid cookies, incorrect passwords and requests rejected for unrelated reasons are excluded. |
| Recovery actions | Counts include recorded moderator suspensions, session revocations, sign-in reviews, credential changes, feature pauses and emergency interventions during the lockdown. These totals reflect available audit records. |

Use the counts to guide review. A blocked request alone does not establish intent. The report does not identify the requester or include case evidence. A counter write failure can cause an undercount and leaves the operation blocked. Reports begin with the first lockdown started after reporting is installed. Earlier events remain in **Security audit** where retained.

### 5.10 Lockdown notifications

Super admins receive notices at the top of the panel when lockdown starts, is extended, ends early or expires. The panel shows up to five recent events from the past 24 hours. Use **Earlier alerts** to expand the history. Check the current lockdown banner for the latest deadline. A previous notice can refer to an earlier deadline.

A spike alert fires when the same incident records at least **10 blocked requests in a rolling 60 seconds**. All categories contribute. Each incident has a 15-minute cooldown between spike alerts. The cooldown does not suppress start, extension or end notices. Repeated requests from one person can trigger an alert. Open **Incident reports** to check the categories before deciding whether to intervene. Alerts do not change account access.

The live panel checks for changes every three seconds and falls back to the usual 30-second refresh. With staff email configured, active super admins who have completed two-step enrollment receive individual notices. **Staff email configured** indicates that sender settings are present. It does not confirm delivery. Email includes event timing and the applicable deadline or spike threshold. Open your usual admin panel to review details.

### 5.11 Acknowledging critical lockdown alerts

A new lockdown or a spike in blocked requests requires acknowledgment within **15 minutes**. Extensions, early releases and automatic expirations are informational. One super admin acknowledges each critical alert for the whole team.

1. Open **Critical alerts to acknowledge** in the admin panel. The count covers every open alert. The five oldest appear first, including alerts from closed incidents.
2. Check the event time and incident report. Select **Acknowledge** beside the event you reviewed, then **Confirm acknowledgment**.
3. Check the updated list. Recent notices show who acknowledged the alert and when. If another super admin acknowledged it first, the panel refreshes.

Acknowledgment records that someone reviewed the alert. It leaves lockdown, moderator permissions and active safety measures unchanged. Ending lockdown does not acknowledge alerts.

At 15 minutes, the panel marks an open alert overdue. When staff email is configured, the initial email includes the deadline in UTC. The worker sends one reminder per eligible super admin if the alert is still open at the deadline. An acknowledgment stops pending reminders. Mail already submitted to the provider may still arrive. Older alerts stay visible until acknowledged even if email is unavailable.

### 5.12 Incident follow-ups

Super admins can assign corrective actions during a lockdown or after it ends. Each action stays with its incident. Open work remains visible across incidents, independently of alert acknowledgments.

1. Open **Incident reports**, select the incident and choose **Manage follow-ups → Add follow-up**. Describe a concrete action in 10–500 characters. Keep personal details, credentials and private messages out of the description.
2. Choose an active super admin with two-step sign-in and a future deadline in local time. Select **Save follow-up**.
3. Open **Incident follow-ups → View tasks** to see all open work, earliest deadline first. The panel summary counts open, overdue and unassigned work and tasks awaiting review. Use **Refresh tasks** to update the list.
4. Use **Edit follow-up** to change the action, owner or deadline. When a task needs reassignment, the new owner can inherit the original deadline even if it has passed. If someone else edits a task, review their changes before saving again.
5. For standard tasks, the assigned owner chooses **Mark complete**, records the outcome in 10–500 characters and selects **Confirm completion**. The original incident report retains completed work and the completion note.

With staff email configured, an overdue standard task triggers one reminder to its owner for that deadline. If the owner is unavailable, eligible super admins receive a reassignment request. Reminders contain the UTC deadline and direct staff to the panel. Editing only the task description does not trigger another email.

### 5.13 Independent review of high-risk follow-ups

1. Select **High risk** when creating or editing an open follow-up that needs independent verification. Once saved, this requirement stays in place even if the owner changes. Existing tasks start as standard tasks.
2. The owner chooses **Submit for review**, records what they verified in 10–500 characters and selects **Confirm submission**. The task stays open with its original deadline. Edits and reassignment pause during review.
3. A different active super admin with two-step sign-in opens **View tasks → Review completion**. Check the work independently and enter a review note of 10–500 characters. Keep sensitive details out of both notes.
4. Choose **Approve completion → Approve and close** to finish the task, or **Request changes → Confirm request for changes** to return it. If the owner has lost access, request changes and then reassign the task.
5. After a return, the owner can read the review note, address the issues and submit again.

The editor shows how many active super admins with two-step sign-in can review the owner's work. An eligible reviewer can be offline. The person assigning the task can review it if someone else owns and submits it.

If no reviewer is eligible, ask the server operator to arrange a second authorized super admin with two-step sign-in. Select **Recheck availability** to refresh the list without losing your draft. If coverage disappears while you edit, the server leaves the task unchanged and the editor keeps your draft for another attempt.

- **Save without a reviewer** records the assignment. You can still edit the task until submission.
- **Submit and wait for review** keeps the task open and pauses edits and reassignment. The owner cannot approve it. An eligible independent reviewer can review the submission as soon as coverage returns.

If no second super admin is eligible, the submission stays open and a [coverage alert](#517-reviewer-coverage-alerts) appears. Eligible reviewers receive [escalations](#516-review-escalations) when a submission waits 24 hours. A returned task goes back to the owner for reminders, or to eligible super admins if it needs reassignment.

### 5.14 Review history

Super admins can open **View review history** once a high-risk task has a submission. For open work, go to **Incident follow-ups → View tasks**. For closed work, select the incident in **Incident reports → Manage follow-ups**. You can also open the timeline while drafting a review without losing the note or selected decision.

Read from the oldest submission to the newest. Each entry pairs the owner’s completion note with the reviewer’s decision and note, or shows that the submission is awaiting review. Times appear in your local time zone. Names reflect current usernames and **Former staff** appears if the account is gone.

Use **Later submissions** and **Earlier submissions** to move through five submissions at a time. **Hide review history** returns to the latest submission. If the task changes while you are paging, return to the task list, select **Refresh tasks**, then reopen the history.

### 5.15 Review turnaround

Open **Incident follow-ups → Review turnaround** to check high-risk reviews across incidents. Super admins can open this report during a lockdown and after all tasks have closed. **Refresh metrics** updates the report and any matching list you have open.

**Waiting now** includes every pending submission regardless of the selected period. **View pending reviews** opens the oldest submissions first. Check both the time spent waiting and the task deadline. A submission can wait 24 hours while its task still has time left, or reach the deadline shortly after submission. The 24-hour escalation leaves the task deadline unchanged.

**Decisions** covers the last 7, 30 (default) or 90 days, based on when the reviewer made the decision. Each submission starts a new clock. The median time to decision includes approvals and requests for changes. The median time to approval uses only submissions that were approved. Neither includes time the owner spent revising the work between submissions. A dash means there were no matching observations.

| List | What to check |
| --- | --- |
| **Slow approvals** | Approvals that took at least 24 hours, longest first. Look for work that waited for a second super admin. |
| **Repeated returns** | Tasks with at least two requests for changes during the selected period, most requests first. Open **View review history** to compare the notes and see what caused another round. |

The lists include closed work where relevant. The review and assignment rules are the same as in the original incident. Switching periods closes the current list. Finish or cancel an edit before changing filters.

### 5.16 Review escalations

When a high-risk submission has waited 24 hours without a decision, **Incident follow-ups** shows an alert to each eligible independent reviewer. Reviewers must be active super admins with two-step sign-in. The task owner and the person who submitted the work are excluded.

1. Select **View escalations** to see the submissions you can review, oldest first. This list is personal. The turnaround report still counts all pending reviews.
2. Use **View review history** to check earlier attempts, then **Review completion** to approve or request changes. If the owner has lost access, request changes so the task can be reassigned.
3. Either decision clears the escalation. A new submission starts a fresh 24-hour wait. If there is no independent reviewer, the task stays open until one becomes eligible.

The panel works with staff email disabled. With email enabled, the server sends one reminder per eligible reviewer per submission, at the earlier of the task deadline and the 24-hour mark. For example, if the task was due after six hours, reviewers receive the overdue email then and the panel alert at 24 hours. If the deadline is three days away, reviewers receive the escalation email after 24 hours. The later trigger does not send another email.

### 5.17 Reviewer coverage alerts

**Incident follow-ups** shows a warning on the next status refresh if any pending high-risk submission has no eligible independent reviewer. The check starts at submission and runs throughout the wait. It also catches a reviewer losing access. The 24-hour escalation threshold does not delay this warning.

1. Choose **View blocked reviews** to see the affected submissions across incidents, oldest first. The displayed wait starts at submission. **View review history** shows earlier decisions.
2. Ask the server operator to arrange a separate, authorized super admin with two-step sign-in. Suspended staff, moderators, the task owner and the submitting user cannot provide independent review. An eligible reviewer can be offline.
3. Select **Refresh tasks** to check coverage again. The warning clears when every pending submission has an eligible reviewer. The reviews remain open and keep their deadlines and original submission times. If a submission has already waited 24 hours, the new reviewer can find it under **View escalations**.

With staff email configured, the worker checks every minute and sends a coverage notice to each active super admin enrolled in two-step sign-in. A submitter may receive this notice to arrange coverage and still cannot approve their own work. Each submission generates at most one coverage notice per recipient, even if coverage returns and later lapses again. The panel warning returns for every lapse. A resubmission starts a new notification cycle.

The panel works without email. If no active enrolled super admin remains, the optional [emergency operator alert](#527-emergency-operator-alerts) asks the server operator to restore authorized access.

### 5.18 Reviewer coverage history

In **Incident follow-ups**, open **Review turnaround** to see how much time submissions spent waiting with an eligible independent reviewer, without one, or before tracking began. A reviewer can be eligible while offline. Covered time alone cannot tell you when someone saw a submission or started work.

**Waiting now** includes every pending submission through the last refresh. **Decisions** includes the full wait for each decision made in the selected 7, 30 or 90 days, even if the submission came earlier. The report adds waits across submissions. Two submissions blocked during the same hour contribute two hours and two gaps.

Open **View review history** on a task and expand **Periods without a reviewer** to see the latest 20 gaps for a submission in local time. An ongoing gap ends at “now” in the display. Totals include every recorded gap. Approval or a request for changes stops the clock. Resubmission starts a separate wait.

Tracking starts at rollout for pending work and at submission for new work. Earlier time appears as **Untracked**. Coverage changes leave deadlines, escalation thresholds and review permissions unchanged.

### 5.19 Weekly review trends

Open **Incident follow-ups → Review turnaround → Compare weeks** to see the last eight complete weeks. Each week starts on Monday at 00:00 UTC. Changing the decision filter leaves these weeks unchanged.

- **Median wait** measures time from submission to approval or a request for changes. Each decision counts once in the week it happened, including its full wait. The summary compares the latest two complete weeks when both have decisions. Check the decision counts alongside the medians, especially in quiet weeks.
- **Blocked share** is the percentage of tracked waiting time without an eligible independent reviewer. This includes pending reviews. The report splits waits at week boundaries and adds overlapping waits across submissions. A single gap that spans two weeks can count toward both weeks in the summary.
- **Untracked** time is excluded from the percentage. A week with only untracked waits has no percentage. A week with 0% had tracked waits and no recorded gaps during those waits. **No wait** means there was no waiting time that week.

For example, a submission made Sunday at 22:00 UTC and approved Monday at 02:00 UTC contributes two hours of waiting time to each week. Monday’s week gets one decision with a four-hour turnaround.

### 5.20 Investigating a weekly trend

In **Compare weeks**, select an underlined value to open the reviews behind it. Each list shows five submissions per page, with the longest waits first. Separate attempts on the same task appear separately.

| Select | Reviews shown | Sorted by |
| --- | --- | --- |
| Week date | All submissions that spent time waiting during that week, including untracked waits | Time waiting within the week |
| Median wait | Every approval and request for changes made that week | Full time from submission to decision |
| Blocked percentage | Submissions that spent time without an eligible reviewer during the week | Total blocked time within the week |

**Still waiting at week’s end** describes the submission at the close of that UTC week. A reviewer may have decided it since then. Choose **View review history** to open the page containing the selected submission and see its full timeline in local time. If the task changed, choose **Refresh weekly list** and reopen the review.

These lists are read-only. Use **View pending reviews** in the turnaround report for work that still needs a decision.

### 5.21 Weekly review alerts

By default, **Incident follow-ups** alerts super admins when the last two complete Monday-to-Sunday weeks in UTC show either of these patterns. The server checks on startup and every five minutes, even with staff email off or no pending tasks.

| Signal | When it appears | What to inspect |
| --- | --- | --- |
| Slower decisions | Each week had at least three decisions. The previous median was positive and the latest median rose by at least 25% and at least one hour. | Compare the decision counts and medians. Select each median to see the longest waits. |
| Recurring gaps | Some tracked wait time lacked an eligible independent reviewer in each week. One continuous gap across Monday can affect both weeks. | Select each blocked percentage to see affected reviews. Check **View blocked reviews** for current needs. |

Choose **View weekly trends** to open the comparison at the top of the turnaround report. For example, a rise from four hours to five hours meets both slowdown thresholds. A rise from one hour to 90 minutes meets only the percentage threshold. Missing decisions or untracked coverage cannot establish a trend for the affected signal.

The alert expires at the next Monday boundary. The next check evaluates the latest complete weeks. A recovered signal clears automatically. No acknowledgment is required. The alert does not change deadlines, review eligibility or escalation rules.

With staff email enabled, each eligible super admin receives one combined notice for the latest completed week when either or both signals apply. A continuing problem can generate another notice the following week. The notice is separate from reminders for individual submissions.

### 5.22 Configuring weekly alert thresholds

Open **Incident follow-ups → Review turnaround → Weekly alert thresholds**. Settings apply to all super admins. The editor accepts whole numbers.

| Setting | Default | Range | How it works |
| --- | ---: | ---: | --- |
| Decisions per week | 3 | 1–100 | Each of the last two complete weeks must have at least this many decisions. |
| Median increase (%) | 25 | 1–500 | Compares the latest median wait with the preceding week's positive median. |
| Median increase (hours) | 1 | 0–168 | The increase must also meet this minimum. Set 0 to use only the percentage increase. |
| Consecutive weeks | 2 | 2–8 | Every week in this period, ending with the latest complete week, must meet the coverage rule. |
| Blocked share per week (%) | 0 | 0–100 | Set 0 for any recorded blocked time. Otherwise the blocked share of tracked wait time must reach this percentage each week. A week without tracking breaks the sequence. |

1. Edit the values and check the preview against the latest report. For example, choose three consecutive weeks and 10% blocked time to alert only when each of the last three weeks reached 10%. The server uses the full share before display rounding.
2. **Restore defaults** changes only the draft. Any edit clears confirmation. **Cancel** discards the draft. During emergency lockdown you can preview changes and must wait for lockdown to end to save them.
3. Confirm and select **Save thresholds**. If another admin saved first, select **Reload saved values** and review the new settings before editing again.

The dashboard uses the saved thresholds at its next status refresh. Email checks use them on the next scheduled run. A newly qualifying week can generate a notice. Changing thresholds cannot resend a weekly notice already delivered to the same recipient.

### 5.23 Threshold change history and rollback

Open **Incident follow-ups → Review turnaround → Threshold history**. Super admins can see five changes per page, newest first. Each entry shows the administrator’s current username, the change time in your local time zone, and before-and-after values for each field that changed. **Older changes** and **Newer changes** move between pages. Rollbacks appear alongside ordinary edits.

1. Find the change you want to reverse and select **Review rollback**. The preview compares the active settings with all five values in use immediately before that change. Restoring an older entry also replaces edits made since then.
2. Check the weekly alert preview. Choose **Back to history** to leave the settings unchanged. To proceed, tick the confirmation box and select **Confirm rollback**.
3. The restored values take effect like an ordinary settings change. The original entries remain in history. To reverse the rollback, select **Review rollback** on its new entry.

History remains readable during emergency lockdown. Rollbacks are paused until lockdown ends. If another admin saved first, return to history, refresh and check the new values before confirming. The panel skips the rollback control when the earlier values are already active.

History comes from retained audit entries, including edits made before this panel was available. Account erasure can remove an administrator’s entries. Missing or incompatible records cannot be restored.

### 5.24 Previewing weekly alert impact

Before saving an edit or confirming a rollback, review **Alert impact**. The preview applies the current and proposed thresholds separately to each of the last eight completed UTC weeks. Each week counts once even if both rules trigger. These counts estimate which weeks would have qualified. They do not show email deliveries.

Open **Compare weekly alerts** to see which weeks would gain or lose an alert and why. Check the coverage warning even when the totals match. For example, a week could still trigger a slowdown alert while losing its warning about recurring reviewer shortages.

The comparison uses only data through the end of each week. Seven earlier weeks supply context for the longest coverage rule. They do not contribute to the totals. A slowdown comparison needs enough decisions in both weeks and a positive previous median. Coverage needs tracked wait time in every required week. **Insufficient data** means the preview could not evaluate a rule. Only confirmed triggers count.

You can adjust the draft and compare again. Previewing changes sends no email and leaves the active thresholds unchanged.

### 5.25 Reviewer readiness

Open **Incident follow-ups → Reviewer readiness** as a super admin. The panel checks open high-risk tasks across incidents. **Eligible super admins** counts everyone active with two-step sign-in set up, including you. They can be offline. Each task excludes its owner and anyone who submitted its pending review from the independent reviewer count.

Select a count to inspect the tasks. The lists overlap, so avoid adding the counts together.

- **At-risk tasks** need an eligible owner or have fewer than two independent reviewers. The list excludes blocked reviews and shows the earliest deadlines first.
- **Awaiting review** includes every pending submission, even those at risk or blocked.
- **Blocked reviews** shows only submissions waiting without an eligible independent reviewer.

Before changing access, check each person's open tasks and how many submissions and unsubmitted tasks would lose their only reviewer. A second eligible super admin allows independent review of a new assignment. A third provides backup. Emergency suspensions can proceed immediately.

To restore coverage, ask an operator to arrange another authorized super admin with two-step sign-in. Select **Refresh readiness** after any staff change. If an owner lost access, have an independent reviewer return pending work for changes before reassigning it.

### 5.26 Proactive reviewer shortage alerts

The monitor checks at startup and every minute. It looks at the smallest number of independent reviewers available for any open high-risk task or a new assignment. Even with no tasks, a new assignment needs one eligible super admin as owner and two others for review with backup.

- **Warning** means only one independent reviewer is available.
- **Critical** means an existing or new assignment has no independent reviewer.
- **Escalation** follows 24 continuous hours below two independent reviewers, measured from first detection. A change between warning and critical keeps the same clock running.
- **Recovery** means every current and new assignment has at least two independent reviewers. A later shortage starts a new clock.

With staff email configured, eligible super admins receive at most one email per stage per continuous shortage. A simultaneous [blocked-review notice](#517-reviewer-coverage-alerts) also serves as the critical alert. A later loss of the last reviewer can still trigger a critical alert after escalation. Recovery goes only to eligible admins who received a shortage notice. Delivery attempts for recovery stop after 24 hours or when a new shortage begins.

Open **Incident follow-ups → Reviewer readiness → Reviewer shortage history** for the latest ten changes. Expand email counts for acceptance times. The mail provider can accept a message before it reaches an inbox. History continues when email is disabled or no eligible recipient remains. A live roster change may take until the next check to appear in history. Changes that reverse between checks may go unrecorded.

### 5.27 Emergency operator alerts

The monitor checks at startup and every minute for periods with no eligible super admins. It sends the configured operator an alert as soon as it detects one and a single reminder after 24 continuous hours. The clock starts at first detection, independently of any earlier shortage. An operator email grants no permissions.

When the first eligible super admin returns, the operator receives a recovery notice if the current mailbox received an alert or reminder for that period. The team may still need more reviewers. The ordinary shortage monitor continues until independent review has backup.

Open **Incident follow-ups → Reviewer readiness → Emergency operator alerts** to see configuration status and the ten most recent periods without eligible admins. Each entry shows the start and any return time. Email records show when the provider accepted a message, the number of failed attempts and the latest failure time. The monitor records outages even when email is disabled. See [operator setup](../05_operations/02_runbooks.md#rb-11-an-admin-lost-their-phone).

### 5.28 Testing emergency email delivery

As a super admin, open **Incident follow-ups → Reviewer readiness → Emergency operator alerts**. The panel shows the latest provider acceptance and failure times for live alerts across all contacts. Test results refer to the current mailbox. **Test due** appears if that mailbox has no accepted test in the past 30 days. The reminder appears in the panel and sends no automatic mail.

Choose **Test operator email**, check the confirmation and select **Confirm test email**. The server sends one clearly labeled test to the configured operator. Follow the [receipt confirmation steps](#529-confirming-emergency-email-receipt) with the operator. Tests leave reviewer eligibility and emergency notifications unchanged. All super admins share a 15-minute cooldown from the start of each attempt, even if it fails. Lockdown pauses new tests.

**Recent email tests** shows the ten latest attempts across contacts with the requesting administrator, time and result. **Accepted** means the provider accepted the message. **Failed** means the provider did not confirm acceptance. **Unconfirmed** means the send is still in progress or the server could not record its result. Refresh readiness and check the mailbox before repeating an unconfirmed test. The server never retries tests automatically.

### 5.29 Confirming emergency email receipt

1. Ask the operator to locate the expected **[TEST] Emergency operator email check** message. Use a trusted channel to get its eight-character test reference and the full code starting with `RCPT-`. Never request or share a sign-in or backup code.
2. In **Reviewer readiness → Emergency operator alerts**, match the reference beside **Receipt code**. If two tests overlap, each has a separate code and expiry. Enter the matching code and choose **Confirm receipt**. An eligible super admin can confirm a test that another super admin requested.
3. Check **Last confirmed receipt** for the current mailbox. **Recent email tests** shows the original provider acceptance time, who requested the test and who confirmed it. A confirmed receipt shows that someone relayed the emailed code. The operator receives no account or permissions.

Each code works once for 30 minutes from recorded provider acceptance. Five incorrect codes across all admins lock that test. **Expired** and **Receipt locked** require a fresh test after the existing send cooldown. Changing the operator mailbox prevents confirmation for the old address. Tests accepted before this feature have no receipt codes. Lockdown pauses confirmations.

---

## 6. Account Lockout

After **5 consecutive failed login attempts** the account is locked for **15 minutes** (`lockedUntil = NOW() + 15 minutes`). During a lockout the login endpoint returns HTTP 403 with the remaining lock time in minutes.

The login form (`adminLogin.tsx`) shows the remaining attempts after each failed attempt and displays the lock duration once the account is locked.

To manually unlock an account via the database:

```sql
UPDATE admins
SET failed_login_attempts = 0, locked_until = NULL
WHERE email = 'admin@example.com';
```

On a successful login, `failed_login_attempts` is reset to 0 and `last_login` is updated.

---

## 7. Forced Password Change on First Login

When `must_change_password = true` on the admin record (set automatically for auto-generated passwords), logging in redirects the browser to `<ADMIN_PANEL_PATH>`?changePassword=required. The change-password modal (`ChangePasswordModal.tsx`) opens immediately and cannot be dismissed — the admin must supply their current (temporary) password and a new compliant password before accessing any other panel functionality.

`POST /api/admin/auth/change-password` verifies the current password, validates the new password's strength, re-hashes it, saves it, and sets `must_change_password = false`. The action is logged to `admin_action_logs` with action `change_password`.

---

## 8. Password Reset via Email

If an admin forgets their password they can request a reset from the login page:

1. Navigate to `<ADMIN_PANEL_PATH>`/reset-password and enter the admin email.
2. The server generates a cryptographically secure 64-character hex token, stores it in `admin_password_reset_tokens` with `expires_at = NOW() + 1 hour`, and sends a reset email.
3. The email contains a link to `<ADMIN_PANEL_PATH>`/reset-password/<token>.
4. Submitting the new password marks the token as used (`used_at = NOW()`), updates the password hash, sets `must_change_password = false`, and **invalidates all existing sessions** for that admin.

Tokens expire after 1 hour and are single-use. The endpoint always returns the same success message regardless of whether the email exists, preventing email enumeration.

If SMTP is not configured the endpoint returns HTTP 503; use the database unlock procedure above as a fallback.

---

## 9. Database Schema Reference

Key tables involved in admin management (from `shared/schema.ts`):

**`admins`**

| Column | Notes |
|---|---|
| `id` | UUID primary key |
| `user_id` | FK to `users` (schema compatibility; a stub user row is created) |
| `email` | Unique login email |
| `password_hash` | bcrypt, 12 rounds |
| `role` | `super_admin` or `moderator` |
| `permissions` | Null inherits the moderator defaults. An empty array grants no tools. |
| `permission_revision` | Changes on permission edits, forced sign-outs, suspension or restoration to detect stale commands. |
| `suspended_at` | An explicit suspension remains active until a super admin restores access. |
| `must_change_password` | `true` triggers forced change on next login |
| `failed_login_attempts` | Reset to 0 on successful login |
| `locked_until` | NULL when unlocked; future timestamp during lockout |
| `last_login` | Updated on every successful login |
| `created_by` | UUID of admin who created this account (NULL for the first admin) |

**`admin_sessions`** — Ten minutes while sign-in is pending, then at most 24 hours with a 30-minute idle timeout. The server tracks `last_interaction_at` separately from `last_seen_at`.

**`moderator_inactivity_suspensions`** — Automated actions retain the moderator ID, deadline, suspension time and number of sessions ended. Human actions, including restoration, remain in `admin_action_logs`.

**`admin_sign_in_alerts`** — Unfamiliar verified sign-ins, recognition digests and review decisions. Alerts survive session deletion.

**`admin_password_reset_tokens`** — 1-hour single-use tokens for email-based reset.

**`admin_action_logs`** — Immutable audit trail. All admin mutations write here. IP addresses are SHA-256 hashed before storage (GDPR compliance).

---

## 10. Maintenance Queries

### Clean up expired sessions and tokens

```sql
-- Expired sessions
DELETE FROM admin_sessions WHERE expires_at < NOW();

-- Used or expired reset tokens
DELETE FROM admin_password_reset_tokens
WHERE expires_at < NOW() OR used_at IS NOT NULL;
```

### Audit recent admin actions

```sql
SELECT
  a.email,
  aal.action,
  aal.target_type,
  aal.target_id,
  aal.details,
  aal.created_at
FROM admin_action_logs aal
JOIN admins a ON aal.admin_id = a.user_id
ORDER BY aal.created_at DESC
LIMIT 50;
```

### Review accounts with failed login attempts or active locks

```sql
SELECT email, role, failed_login_attempts, locked_until
FROM admins
WHERE failed_login_attempts > 0 OR locked_until > NOW()
ORDER BY failed_login_attempts DESC;
```

---

## 11. Best Practices

- **Limit super_admin accounts.** Create only one or two; use the `moderator` role for day-to-day community moderation.
- **Use strong, unique passwords.** Use a password manager; never reuse passwords from other services.
- **Monitor `last_login`.** Accounts that have never logged in or have not logged in for an extended period should be reviewed.
- **Access reviews.** Periodically run `SELECT email, role, last_login FROM admins` to confirm that only active, known people have access.
- **Session hygiene.** Admin sessions expire after 30 minutes of inactivity or 24 hours total. Log out when finished on shared or non-personal devices.

---

## 12. Cross-References

- Report review actions and ban management: `./01_moderation_workflow.md`
- Authentication security details (CSRF, cookie flags, rate limiting): `../08_security/03_authentication_and_authorization.md`

---

## 13. Spam Waves: Same Network, Bulk Ban, Network Bans

Added 2026-12-16 for open sign-up (`server/adminRoutes.ts`; all `requireAdmin` + `apiLimiter`, writes also `csrfProtection`), with screens in the admin panel (design approved 2026-12-16 from `docs/design/2026-12-16-admin-abuse-tools-design-prompt.md`).

**Using it in the admin panel (Users tab):**

1. **Find a wave.** On any row press **Same network** (also offered on the reported user in **User Reports**). A side panel lists the other accounts that signed up from the same network — created / last active, already-banned ones stamped. Switch on **"Also show accounts created within an hour"** for a second, dashed list from *any* network: a weaker signal, look before ticking. An account created before 16 December 2026 has no network on record; the panel says so and blocking is unavailable.
2. **Ban the accounts.** Tick them in the panel (or press **Select** on the Users list for a checkbox column, select-all-on-page and a bottom bar) and press **Ban selected…**. The confirm dialog lists the first five names, needs a reason, and bans permanently; the toast reports "Banned X · skipped Y" (skipped = already banned, gone, or an admin). At most 200 per ban — the selection stops there.
3. **Stop new sign-ups from that network.** In the panel press **Block this network for new sign-ups…**: a reason, a length (1 day, 3 days, 1 week, 30 days, or 1–365 custom) and the end date. Existing accounts are not touched. The panel defaults to one day and requires acknowledging the impact on unrelated subscribers. Prefer account-level action when a carrier or venue shares one address.
4. **Review and lift.** **Users › Blocked networks** lists active blocks by reason, end date ("in 6 days" plus the exact time), how many accounts came from that network, and when it was made; **Lift…** ends a block at once.

The screens never show an IP address or a hash. The shared-network caution is shown wherever a ban or block starts. Code: `client/src/components/admin/SameNetworkPanel.tsx`, `BulkBanDialog.tsx`, `BlockNetworkDialog.tsx`, `BlockedNetworks.tsx`, `SharedNetworkCaution.tsx`; requests in `client/src/lib/abuseToolsApi.ts`; pure helpers (durations, the five-name preview, the 200 cap, relative times) in `client/src/lib/abuseTools.ts`, pinned by `tests/unit/abuseTools.test.ts`.

The endpoints, for scripting:

Each account records the **hashed** IP it signed up from (`users.signup_ip_hash`; no raw IP is stored). Admins never see or handle that hash: every tool takes a **user** and works on that user's network server-side.

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/admin/users/:id/same-network` | Other accounts that signed up from the same network as this user → `{ networkKnown, users: [{ id, username, createdAt, lastActive, isBanned }] }`. Add `?window=1h` to also get `createdNearby`: accounts created within one hour either side of this one, from any network. `networkKnown: false` for accounts created before 2026-12-16. |
| `POST` | `/api/admin/users/bulk-ban` | `{ userIds: uuid[] (1–200), reason }` → `{ banned, skipped }`. Each ban is permanent and goes through the same path as a single ban (`banUserWithHistory`, live socket closed, a `ban_user` audit row with `details.bulk = true`). Missing accounts, accounts already banned, and admin accounts are skipped. |
| `POST` | `/api/admin/ip-bans` | `{ userId, reason, days (1–365) }` → refuses **new sign-ups** from that user's sign-up network until it expires. Existing accounts on that network are not touched — ban them with bulk ban. `409` if the account's network is not known. Audit row `create_ip_ban`. |
| `GET` | `/api/admin/ip-bans` | Unexpired network bans, newest first: `{ id, reason, createdBy, expiresAt, createdAt, accountCount }` (accounts that signed up from that network). |
| `DELETE` | `/api/admin/ip-bans/:id` | Lift a network ban. Audit row `delete_ip_ban`. |

A refused sign-up gets the generic "We can't create an account right now" (`403`), so the visitor cannot tell their network is banned.

**Caveats.** A network is a shared thing: a café's Wi-Fi, a campus, a mobile carrier's shared address (CGNAT) can put many real people behind one IP. Prefer short bans (a day or two) and check `accountCount` and the same-network list before banning. Hashes only match while `IP_HASH_SECRET` is unchanged; rotating it makes every stored hash and ban useless.
