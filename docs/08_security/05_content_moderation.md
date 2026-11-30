# Content Moderation

This document describes the human-review moderation loop ("Plan A") shipped per
`docs/superpowers/plans/2026-07-04-moderation-human-loop.md`. It covers evidence
capture, the enforcement ladder, and admin access controls. Proactive ML scanning
of message/post content ("Plan B") is designed but not yet implemented — see
`docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md`.

---

## 1. Conversation Reports with Evidence Snapshots

`POST /api/users/report` accepts an optional `contextType: 'profile' | 'conversation'`
(default `'profile'`). When a report is filed from a chat with `contextType: 'conversation'`,
the server captures an **immutable evidence snapshot** — the last 20 messages between
reporter and reported user (id, sender, content, `messageType`, `createdAt`; `audioData`
is never copied) — into the `reportEvidence` table (`shared/schema.ts`), keyed by `reportId`.

Key properties:

- **Server-captured, not client-supplied**: the endpoint reads the `messages` table itself
  (`storage.captureReportEvidence`), so evidence cannot be fabricated or altered by the
  reporter.
- **Survives deletion**: `reportEvidence` rows are copies with no foreign keys back to
  `messages`, `users`, or even their own parent `userReports` row (`messageId`/`senderId`/
  `reportId` are all plain UUID columns, not FK-constrained), so the transcript snapshot is
  unaffected by message deletion or `deleteUserCompletely` account erasure — including when
  the *reported* user deletes their account, which cascades away their `userReports` rows.
  This is deliberate **legal-obligation retention** — the evidence must remain available for
  a safety investigation even after the reported account and its report metadata are gone.
  Note the scope of what survives: the message transcript snapshot itself (content, sender
  id, timestamps) is retained; the *report's* own metadata (reasons, admin notes, review
  status) is lost when the parent `userReports` row cascades away with the reporter's or
  reported user's account.
- **Retention**: purged 90 days after the parent report reaches a terminal status
  (`dismissed` or `reviewed`), via a daily `setInterval` sweep
  (`storage.purgeExpiredReportEvidence`, `server/routes.ts`). Pending reports are never
  purged. Evidence **orphaned** by a cascaded-away report (parent `userReports` row gone)
  is purged 90 days after its own `capturedAt` instead, since there is no longer a report
  status to key off of.
- Existing profile-only reports (the default) are unaffected — no evidence is captured
  unless `contextType: 'conversation'` is explicitly set.

## 2. Enforcement Ladder

Between "dismiss" and "ban", two intermediate actions are recorded in the
`moderationActions` table (`userId`, `action: 'warn' | 'restrict' | 'ban'`, `reason`,
`source: 'admin' | 'auto'`, `expiresAt`, `createdBy`, `createdAt`) and audit-logged via
`storage.logAdminAction`:

- **Warn** — a recorded strike plus a SupportBot DM notice (§3). No capability change.
- **Restrict** — time-boxed, **default 72 hours**: the user cannot **initiate** DMs to
  users who have never messaged them; existing conversations (anyone who has messaged the
  restricted user before) keep working unaffected. Enforced identically in both message-send
  paths (WS `sendMessage` and `POST /api/messages`) via a shared
  `canSendUnderRestriction(senderId, receiverId)` helper (`server/routes.ts`) backed by
  `storage.getActiveRestriction` (lazy expiry, same pattern as ban checking) and
  `storage.hasEverMessaged`. The rejection is a neutral error — identical wording to the
  existing block/ignore rejection — so a restricted user cannot distinguish restriction from
  being blocked.
- **Ban** — the existing system, plus banning now also force-closes the user's live
  WebSocket (`disconnectUser`, `server/routes.ts`, close code 1008) so a banned user's open
  connection stops working immediately rather than only on next reconnect. **Both** ban entry
  points — the Reports queue (`ban_user`) and User Management (`POST /api/admin/users/:id/ban`)
  — route through `storage.banUserWithHistory`, which writes the `bannedUsers` row **and** a
  `moderationActions` ban strike in a single transaction, so a ban can never land in one table
  without the other and every ban leaves a moderation-history record.

**Invariant: bans are always human.** `moderationActions.source` supports `'admin' | 'auto'`
so a future automated scanner (Plan B) can act, but automation may **only ever insert
`restrict` rows** — never `warn` or `ban`. This bounds the blast radius of any false-positive
automated action to a time-boxed, reversible DM restriction; a ban always requires a human
admin decision.

Admin actions available from the Reports queue: `dismiss`, `warn_user`, `restrict_user`,
`ban_user` (`PATCH /api/admin/reports/:id/action`). `warn_user`/`restrict_user` set the
report to `reviewed` and create the corresponding `moderationActions` row;
`restrict_user` sets `expiresAt` to +72h; `ban_user` additionally calls `disconnectUser`.

## 3. Moderation Notices via SupportBot

`warn_user` and `restrict_user` actions send the affected user a DM from the existing
SupportBot (`server/moderationNotices.ts#sendModerationNotice`) — there is no new
notification surface; the notice reuses the existing bot-message persistence and delivery
path (persisted + pushed live if the user is online). Notice delivery is best-effort and
never throws or blocks the admin action. Bans keep their existing 403/WebSocket-close
messaging.

## 4. Admin Evidence Access — Audit-Logged

`GET /api/admin/reports/:id/evidence` returns the captured transcript for a conversation
report (`{ evidence: ReportEvidence[] }`; empty for profile-only reports). Every view is
recorded via `storage.logAdminAction` (`action: 'review_report'`, `details: { viewedEvidence:
true, rows }`) — humans see DM content **only** through this audited path (or a
report's own transcript view), never through a general message-browsing endpoint. Requires
`requireAdmin` + the standard `apiLimiter`.

## 5. Ignore/Block Semantics — Mutual, and Hidden Content 404s

Ignoring (the user-level block) is **mutual invisibility**: content is hidden from a viewer both
when the author has ignored the viewer *and* when the viewer has ignored the author. The union of
those two sets is computed in exactly one place — `getHiddenUserIds(viewerId)` (`server/routes.ts`,
`storage.getUsersIgnoringMe` ∪ `storage.getIgnoredUsers`).

**Rule: every read path that surfaces user-authored content must filter through that set, and
hidden content must return `404`, never `403`.** A 403 tells a blocked caller the content exists —
an oracle that defeats the point of the block. Current call sites: `GET /api/users/active`,
`/api/posts/local`, `/api/posts/global`, `/api/posts/:id`, and `GET /api/posts/:postId/comments`
(post author hidden → 404; hidden authors' comments filtered out of the thread). The comment write
path (`POST /api/posts/:postId/comments`) is gated the same way: you cannot comment on a post you
cannot see.

The failure mode this rule exists to prevent is *partial* coverage — a route added later that
sanitizes author fields but skips the ignore filter still renders a blocked user's content. That is
what happened to the web feed's comment route: it applied `sanitizeUserData` but no ignore filter,
so blocked users' comments kept appearing in the feed, and a direct
`GET /api/posts/<uuid>/comments` returned the full thread of a post the caller was blocked from.
When adding any content-returning route, wire it to `getHiddenUserIds` and cover it with a test
that keeps a **control** row visible (a filter test that passes by returning nothing is not a test).

## 6. Scope and What's Not Yet Built

This is Layer 1 (the human loop) only: reporting, evidence, the ladder, and notices work
with zero external vendors. Layer 2 — proactive ML scanning (`moderationFlags`, severity
thresholds, auto-restrict on high-severity flags, a Moderation queue tab, a daily digest
email) — is designed in
`docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md` but not implemented.
The ToS/Privacy disclosure that automated systems may scan content is already in place
(`client/public/TOS.md`, mobile `TermsOfServiceScreen`) ahead of that work, per that spec's
privacy-by-disclosure requirement.
