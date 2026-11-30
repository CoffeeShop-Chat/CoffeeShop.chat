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

The `ignoredUsers` table is separate from the report system: ignoring a user hides them from your feed and chat, but does not create a report. A report must be filed explicitly.

### 2.2 Admin Review

The admin panel's **Report Queue** tab (`ReportQueue.tsx`) fetches `GET /api/admin/reports?status=pending&limit=20&offset=<n>`. The status filter accepts `pending`, `reviewed`, or `dismissed` (the full set defined by `REPORT_STATUSES` in `shared/schema.ts`).

Each row shows the reported username, their average rating, the reporter's username, the timestamp, and the reason badges. Admin notes can be added before acting.

For **conversation reports**, the row also exposes a **"View conversation evidence"** control that expands the captured transcript inline (fetched from `GET /api/admin/reports/:id/evidence`), with the reported user's messages visually distinguished from the reporter's. Every evidence view is itself audit-logged — see [Content Moderation §4](../08_security/05_content_moderation.md). Profile-only reports have no evidence and show no viewer.

### 2.3 Actions

The admin issues `PATCH /api/admin/reports/:id/action` with one of four valid action values — a graduated enforcement ladder from dismiss to ban:

| `action` value | What happens | Report `status` set to |
|---|---|---|
| `dismiss` | Report is closed with no further action | `'dismissed'` |
| `warn_user` | Records a `moderation_actions` strike (`action: 'warn'`) and sends the user a SupportBot DM notice; no capability change | `'reviewed'` |
| `restrict_user` | Records a `moderation_actions` strike (`action: 'restrict'`, `expiresAt` = +72h) and sends a SupportBot DM; while active the user cannot **initiate** DMs to strangers (existing conversations still work) | `'reviewed'` |
| `ban_user` | `storage.banUserWithHistory()` bans permanently (`expiresAt: null`) **and** writes a `moderation_actions` ban row in one transaction, then `disconnectUser()` force-closes the user's live WebSocket (close code 1008); report is closed | `'reviewed'` |

The warn/restrict rungs are backed by the `moderation_actions` ladder table and the `sendModerationNotice` SupportBot path; restriction is enforced in both message-send paths via `canSendUnderRestriction`. See [Content Moderation §2–§3](../08_security/05_content_moderation.md) for the enforcement mechanics and the **"bans are always human"** invariant (automation may only ever insert `restrict` rows).

Every path calls `storage.logAdminAction()` for the report action (`dismiss_report` or `review_report`); `warn_user`/`restrict_user`/`ban_user` additionally log the corresponding user action (`warn_user`, `restrict_user`, or `ban_user`). The `adminNotes` text (up to 500 characters, sanitized) is written to `user_reports.admin_notes`.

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

The full set of logged action strings is defined in `ADMIN_ACTIONS` in `shared/schema.ts`:

```ts
["ban_user", "unban_user", "delete_user", "delete_post",
 "review_report", "dismiss_report",
 "review_post_report", "dismiss_post_report",
 "warn_user", "restrict_user"]
```

---

## 3. Post Report Lifecycle

### 3.1 Submission

Users report posts from the feed via `PostReportDialog.tsx`. Reason categories include Harassment & Abuse, Inappropriate Content, Misinformation, Privacy & Safety, and Platform Violations. The client `POST`s to `/api/post-reports`, creating a row in `post_reports` with `status = 'pending'`.

### 3.2 Admin Review

The **Post Reports Queue** tab fetches `GET /api/admin/post-reports?status=pending&limit=20&offset=<n>`. Each card shows the post content, post author (with rating), reporter, timestamp, and reason badges colour-coded by severity.

### 3.3 Actions

`PATCH /api/admin/post-reports/:id/action` accepts:

| `action` value | What happens | Report `status` set to |
|---|---|---|
| `dismiss` | Report dismissed, post remains live | `'dismissed'` |
| `delete_post` | `storage.deletePost()` called; post permanently removed | `'reviewed'` |

Two audit log entries are written on `delete_post`: one for `delete_post` (target_type `post`) and one for `review_post_report` (target_type `report`). Admin notes are stored in `post_reports.admin_notes`.

Note: if the post has already been deleted before the report is resolved, the API returns 404 and the admin should dismiss the report manually.

---

## 4. Ban Management

### 4.1 Banning from the Report Queue vs. User Management

Bans can be issued in two places:

- **From the Report Queue** (`ban_user` action): always permanent (`expiresAt: null`), reason is auto-generated from the report reasons. Goes through `storage.banUserWithHistory()`, which writes the `banned_users` row **and** a `moderation_actions` ban strike in one transaction, then force-closes the live WebSocket.
- **From User Management** (`POST /api/admin/users/:id/ban`): admin provides a free-text reason and chooses a duration (1 hour, 24 hours, 1 week, 30 days, or permanent). Duration is stored as `expiresAt` timestamp; `null` means permanent. This path also routes through `banUserWithHistory` so both entry points record a moderation-history row and drop the socket.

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

The `checkIfBanned` middleware (in `server/adminAuth.ts`) is called on authenticated user requests. It calls `storage.getActiveBan(user.id)` and returns HTTP 403 with the ban reason and expiry if active.

### 4.4 Unbanning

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
