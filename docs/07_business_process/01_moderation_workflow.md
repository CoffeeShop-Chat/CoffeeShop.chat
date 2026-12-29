# Moderation Workflow

This document describes the end-to-end lifecycle for every report and moderation action in GeoWhisper. All state transitions and actions described here are verified against `server/adminRoutes.ts` and `shared/schema.ts`.

---

## 1. Report Types

GeoWhisper has four distinct queues that land in the admin panel, each backed by its own database table:

| Queue | Table | Submitted by | Admin panel component |
|---|---|---|---|
| User reports | `user_reports` | Any registered user, about another user | `ReportQueue.tsx` |
| Post reports | `post_reports` | Any registered user, about a post | `PostReportsQueue.tsx` |
| Bug reports | `support_bug_reports` | SupportBot conversation | `BugReportsQueue.tsx` |
| Feature requests | `support_feature_requests` | SupportBot conversation | `FeatureRequestsQueue.tsx` |

---

## 2. User Report Lifecycle

### 2.1 Submission

A user opens the report dialog (`client/src/components/user-report-dialog.tsx`) from the Active Users tab or a chat window. They select one or more reasons (grouped into five categories: Harassment & Abuse, Inappropriate Content, Deceptive Behavior, Privacy & Safety, Platform Violations) and optionally add a free-text `customReason`. The client `POST`s to `/api/users/report` (a regular user-facing route in `server/routes.ts`), which inserts a row into `user_reports` with:

```
status  = 'pending'
reasons = <string[]>   -- JSON array
customReason = <text | null>
contextType = 'profile' | 'conversation'   -- default 'profile'
reportTimestamp = NOW()
```

**Conversation reports carry an evidence snapshot.** The request accepts an optional `contextType`; when a report is filed from a chat with `contextType: 'conversation'`, the server captures an **immutable, server-read snapshot** of the last 20 messages between reporter and reported user into the `report_evidence` table (`storage.captureReportEvidence`) — content is read from the `messages` table itself, never client-supplied, so it can't be fabricated. Profile reports (the default) capture no evidence. The snapshot is FK-less and survives account/message deletion; see [Content Moderation §1](../08_security/05_content_moderation.md) for the retention and legal-obligation rationale.

The `ignoredUsers` table is separate from the report system: ignoring a user hides them from your feed and chat, but does not create a report. A report must be filed explicitly. On web, Android and iOS, users can also choose to block while reporting. That choice applies Ignore and removes any friendship. A repeat report can add reasons, details and new evidence to the pending case.

### 2.1a Automatic reports

Some reports are filed by **SupportBot** rather than a person: the content flagger
(`server/contentFlagReports.ts`) files a pending report with `context_type = 'auto'` and a reason
like `auto: contact_or_offplatform, link` when a post, comment, bio or first-contact DM matches its
word lists (any DM for `csae` or `direct_threat`). Open the evidence to read the captured text. Treat these exactly
like a person's report — dismiss false positives, act on real ones; nothing has been done to the
user automatically. Prioritise `csae` (24-hour standard). Details:
[Content Moderation §6](../08_security/05_content_moderation.md).

### 2.2 Admin Review

**Multiple conversations.** In an urgent child-safety case, open **View conversation evidence** and then **Compare conversations**. The panel groups open cases by other participant over 30 days. It counts people asked their age among the last 500 outgoing texts, excluding current friends and bots. This is a limited sample. People may ask ages to stay safe. Different accounts can belong to one person. Neither a count nor a prior flag proves misconduct.

1. Open the second exchange and assess each conversation independently. Confirm the speaker, age context and timing. Look for corrections, quotes, attempts to stop contact or reports of abuse. Ask for language help if unsure.
2. If both exchanges independently show credible inappropriate contact involving a possible minor, check the confirmation and choose **Limit new contact for 24 hours**. Open both current snapshots within 30 minutes. If the evidence changes, reopen it. Do not use this control to renew a prior limit.
3. Review both pending cases promptly. The person can still reply to someone who messaged first unless separately restricted. Resolving either case ends this paired limit. Other restrictions stay in effect. A permanent ban requires a separate human decision. Follow child-safety escalation and preservation procedures for confirmed abuse.

**Possible ban evasion** enters the high-priority queue. The report explains the strongest match and shows the original username and ban date while the ban is active. A valid banned session can limit new contact and public posting for up to one hour. Other matches only prompt review. Check for shared devices, copied bios and shared networks. Dismiss an unsupported match promptly to release its limit. Dismiss stale cases when the source ban has ended. A confirmed ban requires an explicit assessment and notes describing independent evidence, such as a separate report documenting the same continuing abuse. Never paste private messages, cookies or addresses into notes. A match alone does not establish who is using the account. Use **Ban appeals** for in-app requests or **appeals@coffeeshop.chat** for email requests.

**Age and child-safety cases** enter the urgent queue. Check who made each statement, the time it describes and whether the speaker is quoting or reporting someone else. Never infer the account holder's age from a third party's claim. A suspected underage account report is a request to investigate. Review ambiguous findings without presuming wrongdoing.

When enabled, **Request 18+ verification** appears only on pending age concerns. Confirm current, first-person evidence before requesting it. A request pauses access until a moderator resolves that case. Do not request a check based on report volume, appearance, language, or another participant’s age. Never collect IDs through support or enter identity details in case notes. Explain the manual review option and check the source evidence again, including any corrections or context the person supplies.

Use **Check Veriff result** while a check is pending. The account holder can also refresh the result. A successful result supports release of the age hold after review. A link may have been shared, so consider conflicting evidence. A timeout, decline or inability to provide ID is inconclusive. Resolve errors promptly and route uncertain cases to a second reviewer. See [targeted age verification](../08_security/07_fair_play_and_contact_safety.md#targeted-age-verification).

A clear self-disclosure pauses account access until a decision. An explicit exploitation or high-confidence grooming match starts a 24-hour hold. Review these promptly even if the timer expires. **Dismiss and release** ends only that case's hold and keeps other restrictions intact. **Ban User** permanently bans the account after staff confirmation. Both decisions preserve audit history. A dismissal does not publish withheld text. For a confirmed underage user follow the existing child-safety process for account removal and appropriate evidence handling. A ban alone does not erase data.


The **Moderation** tab combines unresolved user, automatic and post reports. Bug reports and feature requests stay in their own tabs. Open a row to use the existing evidence viewer and actions. **Oldest** opens the longest-waiting case across all pages. Counts refresh every 30 seconds while the panel is active. The opened and closed counts cover the past 24 hours.

**Case ownership**

- Select **Claim for 30 min** to reserve an open case. **My cases** shows your current claims. You can still resolve an available case directly. Other staff can read a claimed case, but only its owner can act on it while the claim is active.
- Use **Renew for 30 min** to start a fresh 30 minutes or **Release case** to return it to the team immediately. Reading or leaving the tab open does not extend the claim. The server checks expiry at decision time. Ownership refreshes every 30 seconds on visible report screens.
- Use **Request second review** when a different moderator should decide. Confirm that a colleague is available. The request releases the claim, moves the case to urgent and prevents you from deciding it yourself. This remains true if another reviewer releases their claim. The option requires a second staff account. Pilot cases use their existing evidence and classification process.
- **Needs a reviewer** highlights unclaimed requests for second review and unclaimed urgent cases within four hours of their deadline or overdue. Claiming removes this highlight. The deadline and reminders still apply. An expired claim returns eligible cases to the filter automatically. No account penalties follow from waiting.
- Open **Case activity** to see the latest 50 recorded staff events, including claims, renewals, releases, evidence views, handoffs and decisions. It shows staff usernames, event labels and timestamps. It omits private notes, email addresses and evidence content.

Use **Due soon** or **Overdue** to see matching open cases across the entire queue, earliest deadline first. Urgent cases are due 24 hours after the original report and enter **Due soon** four hours before that deadline. High and standard cases are due after five days and enter **Due soon** one day before the deadline. Updating a reason or escalating a case can shorten the deadline without resetting the clock. Resolution removes the case from both filters. The dashboard works with email disabled.

On other admin tabs, a reminder appears above the active tab’s content when cases are due soon or overdue. Select either count to open the corresponding queue. This check refreshes every 30 seconds while the page is active. If the check fails, use **Retry** or open **Moderation** to check directly.

Open **Risk timeline** in Users or from a user or post report to see the account’s current access and newest events first. **Reports** includes dismissed cases and review requests. **Actions** shows warnings, restrictions, bans and reversals. The recorded end of a restriction may differ from current access if it was lifted early. Deleted posts can be linked only while their author can be identified from retained evidence. Independent pilot reviews omit the timeline shortcut.

The queue shows a count when the same account has at least **two confirmed cases in the last 90 days**. Select **Confirmed** in the risk timeline to check the individual decisions. Assess the current report on its own evidence. The count never changes queue priority, deadlines or access. Independent pilot reviews hide the count.

- A reviewed user report counts once if its reviewer issued a warning, restriction or ban against that account. A post counts once if its reviewer deleted it and retained evidence identifies the author.
- The window starts at the review decision. A ban must still match the original reviewer and exact ban time. A pending appeal removes the ban from the count until upheld. Lifted or replaced bans stay excluded. Some older bans lack an exact match.
- Open reports, dismissals, false positives, automatic holds, temporary contact limits during review and actions without a linked case do not count. **Multiple conversations** is a separate prompt to compare open reports.

Select **Case history** next to an event to see the report, review and any actions directly linked to it, even if they span several timeline pages. From a report, **Current case** opens that history immediately. **Back to timeline** restores the previous filter and loaded events. Pending reports show the priority and deadline at the time of the lookup. Use **Refresh** for updated access and deadlines.

Each page of history is audited, including case-specific lookups. Report volume alone cannot establish misconduct. Check the original evidence in the case viewer. The timeline omits message content, reporter identities, private notes and free-text reasons.

1. Review **urgent** cases first. The queue puts reported threats, child abuse or exploitation, inappropriate contact with minors, self-harm, doxxing and automatic child exploitation or direct threat flags here.
2. Review **high** cases next, including targeted abuse, scams and privacy violations. The other reasons are **standard**. Within a priority, the queue sorts by deadline status, need for a reviewer, repeat-contact indicators and then age. Priority follows selected reasons, including updates to an open case. Private notes can contain serious concerns the ranking missed.
3. Check the original evidence, including speaker and context, before acting. A phrase may be quoted or exchanged between friends. Ask a fluent reviewer when Bengali, English or Banglish meaning is uncertain. Optional AI summaries cover only excerpts and can misread humour or miss relevant context.
4. When closing an automatic case, optionally record whether a rule identified a real issue. Use **false positive** only when dismissing an incorrect match. If the evidence is missing, ambiguous or incomplete, leave it unassessed. The last 30 days of assessments appear in the panel.
5. Use **Emergency controls** for an incident. Super admins can independently pause registrations including new email links, new conversations, posting, commenting and friend requests for 15 minutes, 1 hour, 6 hours or 24 hours. Resume any one early. Each change creates an audit record. Sign-in, existing chats, bots and reporting stay available.

For independent evaluation, assign separate fluent reviewers the [offline forms](../06_analytics/04_independent_moderation_review.md). These contain synthetic conversations only. Keep returned judgments private and separate from the incident queue.

When [AI observation](../06_analytics/03_moderation_observation.md) is enabled, summaries are unavailable. Keep the evidence open while choosing a resolution to record an optional independent assessment. Label the reported speaker’s words and select a language. Use **Insufficient context** for ambiguity. For ordinary comparisons the model sees the excerpts after closure.

The optional [DM pilot](../06_analytics/05_moderation_pilot.md) adds **Context review** cases. Some are independent checks of unflagged messages. Open the evidence and classify the sender’s conduct and language before closing. The prediction stays hidden. Use **Second review** for an independent decision by a different moderator. This moves the case to urgent. Escalate only when a second moderator is available. Staff can finish pending cases after the pilot stops.

The **User Reports** tab (`ReportQueue.tsx`) fetches `GET /api/admin/reports?status=pending&limit=20&offset=<n>`. The status filter accepts `pending`, `reviewed`, or `dismissed` (the full set defined by `REPORT_STATUSES` in `shared/schema.ts`).

Each row shows the reported username, their average rating, the reporter's username, the timestamp, and the reason badges. Admin notes can be added before acting.

For **conversation reports**, the row also exposes a **"View conversation evidence"** control that expands the captured transcript inline (fetched from `GET /api/admin/reports/:id/evidence`), with the reported user's messages visually distinguished from the reporter's. Every evidence view is itself audit-logged — see [Content Moderation §4](../08_security/05_content_moderation.md). Profile-only reports have no evidence and show no viewer.

### 2.3 Actions

Review the current evidence first. Dismiss unsupported reports at any stage. **Suggested if confirmed** is advice for a moderator. The account stays unchanged until a moderator confirms an action.

The suggestion counts confirmed cases in the **same category over the past 90 days**, including qualifying post removals. The account-wide count in the queue may be higher. Guidance covers spam, automation, harassment, fraud, impersonation, misinformation and copyright. Cases with mixed or unknown categories require individual judgment. Pilot reviews stay independent.

| Prior confirmed cases in this category | Suggested action if the new report is supported |
|---|---|
| 0 | Warn the account holder |
| 1 | Restrict new contact and public posting for 72 hours |
| 2 | Suspend account access for seven days |
| 3 or more | Review whether a permanent ban is justified |

For urgent child-safety concerns, review immediately and use **Request second review** when another moderator is available. Age concerns, safety holds and suspected ban evasion keep their dedicated review procedures. Never wait for a repeat offense to escalate an urgent case.

If a different penalty fits the evidence, explain why in the confirmation dialog. Keep private messages and identifying details out of the explanation. Appeals and recent decisions can change the count. If the suggestion changes during review, refresh the case before acting.

| Report action | Effect | Result |
|---|---|---|
| `dismiss` | Close without a penalty. No override reason is required. | `dismissed` |
| `warn_user` | Send a SupportBot warning. Access stays unchanged. | `reviewed` |
| `restrict_user` | Send a SupportBot notice. For 72 hours the user can reply to previous contacts but cannot initiate new conversations, post, comment, send friend requests or challenge other people to duels. | `reviewed` |
| `suspend_user` | Disconnect the account for seven days. Access returns at expiry unless another restriction applies. The account holder can appeal. | `reviewed` |
| `ban_user` | Disconnect the account and apply a permanent ban. | `reviewed` |

The server records the review, action and any override in the same transaction. **Case activity** identifies an override without displaying the private explanation. See [Content Moderation](../08_security/05_content_moderation.md) for enforcement mechanics.

### 2.4 Audit Trail

Every mutation writes a row to `admin_action_logs`:

| Column | Value |
|---|---|
| `admin_id` | UUID of the acting admin's linked user record |
| `action` | e.g. `ban_user`, `dismiss_report`, `review_report` |
| `target_type` | `'user'` or `'report'` |
| `target_id` | UUID of the target |
| `details` | JSON (reason list, report ID, notes, etc.) |
| `ip_address` | SHA-256 hash of the request IP (GDPR-compliant) |

The moderation actions in `ADMIN_ACTIONS` in `shared/schema.ts` include the following values.

```ts
["ban_user", "unban_user", "delete_user", "delete_post",
 "review_report", "dismiss_report",
 "review_post_report", "dismiss_post_report",
 "warn_user", "restrict_user", "suspend_user", "pause_feature", "resume_feature",
 "request_local_summary"]
```

### 2.5 Moderator accountability

Super admins can open **Moderator accountability** next to **Ban appeals**. Choose the last 7, 30 or 90 days. Each load or refresh is audited. Staff names come from active admin accounts. **Unattributed** covers former staff and decisions without a reliable match.

| Measure | What counts |
|---|---|
| Closed reports | User and post reports closed during the period, including dismissals. Multiple actions on one case count once. |
| Bans lifted on appeal | Bans or suspensions lifted out of appeals decided during the period, attributed to the moderator who issued the penalty. This excludes pending appeals, manual unbans and expired appeals without a decision. Older appeals require an exact match to the original ban. |
| Overrides | Different penalties chosen out of decisions with recorded guidance. **Explained overrides** shows how many have a saved reason. Dismissals are excluded. |
| Evidence opened | Cases with a logged view of the full retained snapshot by the deciding moderator before closure, out of conversation, automatic and pilot cases with retained evidence. Purged snapshots drop out of this measure. |

Use **Decisions on similar reports** to compare outcomes for one category and recommended action. Groups with only one decision are available to inspect but excluded from the mixed-outcome comparison. Start with a group showing different outcomes and check whether the policy needs clarification. Consider sample sizes and case severity. An appeal reversal, a guidance override or an absent evidence view alone cannot establish misconduct. The dashboard never changes staff access or member penalties.

### 2.6 Sign-up pause while reports wait

New sign-ups close automatically while any urgent report is past its 24-hour deadline, or while more than 50 reports are pending (`SIGNUP_PAUSE_PENDING_REPORTS`). Existing users are not affected. The moderation inbox receives one message when the pause starts and one when it ends. Reviewing the overdue reports reopens sign-ups within a minute. See [Automatic pauses](../05_operations/08_launch_capacity.md#automatic-pauses) for the settings.

---

## 3. Post Report Lifecycle

### 3.1 Submission

Users report posts from the feed via `PostReportDialog.tsx`. Reason categories include Harassment & Abuse, Inappropriate Content, Misinformation, Privacy & Safety, and Platform Violations. The client `POST`s to `/api/posts/:id/report`, creating a row in `post_reports` with `status = 'pending'`.

### 3.2 Admin Review

The **Post Reports Queue** tab fetches `GET /api/admin/post-reports?status=pending&limit=20&offset=<n>`. Each card shows the post content, post author (with rating), reporter, timestamp, and reason badges colour-coded by severity.

### 3.3 Actions

`PATCH /api/admin/post-reports/:id/action` accepts:

| `action` value | What happens | Report `status` set to |
|---|---|---|
| `review` | Record review without deleting anything | 'reviewed' |
| `dismiss` | Report dismissed without further action | `'dismissed'` |
| `delete_post` | `storage.deletePost()` called; post permanently removed | `'reviewed'` |

Two audit log entries are written on `delete_post`: one for `delete_post` (target_type `post`) and one for `review_post_report` (target_type `report`). Admin notes are stored in `post_reports.admin_notes`.

**Telling the author.** After a post is removed (from a report or from the Content Moderation tab), an author who is registered, meaning a linked email they have verified, receives one plain-text email (`server/postRemovalEmail.ts`, founder decision 2026-12-27). It says when the post was published and, for a report, the report form's reasons; it never carries the post's words, the username, the reporter or a report's free text. An anonymous author, or one whose email is not verified, is not told, and there is no in-app notice. The email is sent after the decision is saved and a mail failure never affects the decision. Admin notes are never sent.

The queue retains a snapshot when the post disappears. A deleted post has no Delete button. Review the snapshot and record the decision in admin notes when closing the report. Retrying deletion through the API returns 404. See [evidence retention](../08_security/05_content_moderation.md).

---

## 4. Ban Management

### 4.1 Banning from the Report Queue vs. User Management

- **Report Queue** offers a seven-day suspension for routine cases and a permanent ban. The decision and moderation history are recorded together. The account is disconnected after the transaction commits.
- **User Management** lets an admin enter a reason and choose 1 hour, 24 hours, 1 week, 30 days or permanent. These direct actions are outside report guidance.

### 4.2 Ban Record

A row is inserted into `banned_users`:

```
user_id     -- unique: one active ban per user
banned_by   -- admin's linked user UUID
reason      -- sanitized text, max 500 chars
banned_at   -- NOW()
expires_at  -- NULL for permanent, otherwise a future timestamp
is_active   -- true
```

### 4.3 Enforcement

The session middleware blocks normal app access with HTTP 403 and `ACCOUNT_BANNED`. The account holder can see the expiration and review options. Internal reasons stay with moderators.

### 4.4 Reviewing ban appeals

1. Select the correct category when banning from Users. General violations allow one in-app request per ban. Confirmed child-safety violations are excluded. Age mistakes go to **safety@coffeeshop.chat**. Older bans without a category use the existing email process. Use bulk bans only for spam waves.
2. Open **Ban appeals** or use **Review appeals** in Moderation. This queue contains active appeals, oldest first. It refreshes every 30 seconds while visible. The statement and original staff reason load only when you open an appeal. Each opening is audited.
3. Check the original evidence, **Risk timeline** and statement. A different moderator should decide. The server blocks the original reviewer when there is another administrator. A sole super admin may decide after explicitly acknowledging the exception, which is recorded. Nobody may decide their own account’s appeal.
4. Confirm the review, then choose **Uphold ban** or **Lift ban**. The latter releases only the original ban. Other safety holds and restrictions remain. The decision removes the statement. If someone has already acted or the ban changed, reload the queue.
5. The account holder can use **Check status** on web or mobile. A lifted ban restores ordinary access if there are no other holds. An upheld ban shows the outcome. No email is sent automatically.

### 4.5 Unbanning

`POST /api/admin/users/:id/unban` calls `storage.unbanUser(id)` and logs an `unban_user` action.

---

## 5. Post Moderation (Direct Delete)

Admins can delete any post directly from the **Content Moderation** tab without a prior report, using `DELETE /api/admin/posts/:id`. This logs a `delete_post` action against the post.

---

## 6. SupportBot Queues

Bug reports and feature requests reach the admin panel through the in-app SupportBot conversation flow rather than a user-to-user report mechanism.

### 6.1 Bug Reports (`support_bug_reports`)

Status lifecycle: `pending` → `in_progress` → `resolved` | `dismissed`

Priority levels: `low`, `medium` (default), `high`, `critical`

The admin updates both `status` and `priority` together via `PATCH /api/admin/support/bug-reports/:id`. Admins can add internal `adminNotes`. A `resolvedAt` timestamp is recorded when status reaches `resolved`.

### 6.2 Feature Requests (`support_feature_requests`)

Status lifecycle: `pending` → `under_review` → `planned` → `in_progress` → `completed` | `dismissed`

Priority levels: `low`, `medium`, `high`

Feature requests additionally track `votes` (community up-votes) which are visible to the admin as a triage signal. A `completedAt` timestamp is recorded when status reaches `completed`.

Both queues log admin updates to `admin_action_logs` with action strings `update_bug_report` and `update_feature_request`.

---

## 7. Moderation Principles

The following guidelines are drawn from the project's established practices:

- **Investigate before acting.** Review a user's full report history and ratings before issuing a ban.
- **Document decisions.** Always populate the admin notes field; notes are stored on the report record and appear in future reviews.
- **Proportionate response.** Use temporary bans for first offences; escalate to permanent bans for repeat offenders; delete accounts only for severe or irreversible violations.
- **Privacy.** All IP addresses stored in `admin_action_logs` are SHA-256 hashed before storage. Deleting a user account cascades to all their data.

---

## 8. Cross-References

- Content moderation human loop (evidence capture, enforcement ladder, SupportBot notices, audited evidence access): `../08_security/05_content_moderation.md`
- Admin authentication and session security: `../08_security/03_authentication_and_authorization.md`
- Creating admin accounts and role capabilities: `./02_user_and_admin_management.md`
- Schema definitions: `shared/schema.ts` — `userReports` (incl. `contextType`), `reportEvidence`, `moderationActions`, `postReports`, `bannedUsers`, `adminActionLogs`, `supportBugReports`, `supportFeatureRequests`
