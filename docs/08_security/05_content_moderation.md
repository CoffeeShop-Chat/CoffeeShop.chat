# Content Moderation

This document describes the human-review moderation loop ("Plan A") shipped per
`docs/superpowers/plans/2026-07-04-moderation-human-loop.md`. It covers evidence
capture, the enforcement ladder, and admin access controls, plus the minimal local keyword
flagger added on 2026-12-16 (§6), which files automatic reports into the same queue. Full
proactive ML scanning of message/post content ("Plan B") is designed but not yet implemented —
see `docs/superpowers/specs/2026-07-04-text-moderation-pipeline-design.md`.

---

## 1. Conversation Reports with Evidence Snapshots

`POST /api/users/report` accepts an optional `contextType: 'profile' | 'conversation'`
(default `'profile'`). When a report is filed from a chat with `contextType: 'conversation'`,
the server captures an **immutable evidence snapshot** — the last 20 messages between
reporter and reported user (id, sender, content, `messageType`, `createdAt`; `audioData`
is never copied) — into the `reportEvidence` table (`shared/schema.ts`), keyed by `reportId`.

**One open report per reporter and target.** The server serializes submissions by reporter, target and context. Repeats merge reasons and notes, keeping the original and most recent entries (up to 40 reasons and eight note paragraphs). A repeat conversation report checks the latest 20 messages and appends only unseen IDs. Retrying cannot pull in older messages outside that window. A failed snapshot can be retried by reporting again. Profile and conversation reports stay separate. After review or dismissal a new report creates another case.

**Optional block.** Web and mobile reports offer a separate, unchecked block option. `blockUser: true` applies Ignore in the same transaction as filing or updating the report. This stops incoming messages and removes friendship in either direction. Only `blockApplied: true` confirms the requested block. A report alone leaves contact permissions unchanged.

**Post reports.** The server captures the post ID, text, author ID and original timestamp in `report_evidence` when saving the report. Post deletion leaves the report available for review. The admin queue marks deleted posts, logs access to deleted content by report ID and disables duplicate deletion. The same pending, terminal and orphan evidence purge rules apply. Deleting the reporter still removes the parent report.

**Startup migration.** `preservePostReports` (lock 8472013008) backfills available pending and recently reviewed posts and removes the cascading post foreign key in one transaction. The `preserve_post_reports` marker prevents recreating expired snapshots. If migration fails, startup stops to protect reports. Older evidence already lost to deletion cannot be recovered.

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
  (`dismissed` or `reviewed`), by a job that runs at startup and
  every hour (`storage.purgeExpiredReportEvidence`, started by
  `server/reportEvidenceCleanup.ts`; until 2027-01-02 a 24-hour timer that every deploy
  started again). Pending reports are never
  purged. Evidence **orphaned** by a cascaded-away report (parent user or post report gone)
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
  being blocked. **Since 2026-12-16 a restriction also covers every other way to reach
  strangers:** creating a post, commenting, sending a friend request and challenging a
  person to a duel (including rematch) all answer `403` with a plain "your account is
  restricted" message (the user already knows from the SupportBot notice; there is no block
  to hide here). DuelBot practice duels stay allowed. Pinned by
  `tests/integration/openSignupAbuse.test.ts`. The SupportBot notice names all of these, not
  only messages, and gives the report's reasons without the form's catch-all label
  (`server/moderationNoticeText.ts`, since 2026-12-27; before that it said only that messages
  were limited). On the web each refusal shows the server's sentence
  (`client/src/lib/errorText.ts#serverSentence`): a refused reply or duel challenge used to say
  "try again". A first message to a stranger keeps its neutral "Unable to send message", for
  the reason above. Pinned by `tests/unit/restrictionWording.test.ts`.
- **Suspension and ban** — a moderator confirms a seven-day suspension or permanent ban. Both disconnect the live WebSocket and use the ban and appeal mechanisms. A suspension has an expiry in both the ban row and action history. Report decisions run through `resolveReport`, safety holds through `resolveSafetyHold`, and direct user-management bans through `storage.banUserWithHistory`.

**A suspension or permanent ban requires a human decision.** The pre-publication check can only create a reversible restriction linked to a pending automatic case. The account-wide checks in §8 are distinct from a moderator's 72-hour restriction.

Routine guidance uses confirmed cases in the same category within 90 days. The server recomputes the suggestion under a per-account transaction lock before applying a report penalty. A different penalty requires a reason in the private audit record. Dismissals stay available without a reason. For the full sequence see [moderator guidance](../07_business_process/01_moderation_workflow.md#23-actions).

## 3. Moderation Notices via SupportBot

`warn_user` and `restrict_user` actions send the affected user a DM from the existing
SupportBot (`server/moderationNotices.ts#sendModerationNotice`) — there is no new
notification surface; the notice reuses the existing bot-message persistence and delivery
path (persisted + pushed live if the user is online). Notice delivery is best-effort and
never throws or blocks the admin action. Bans keep their existing 403/WebSocket-close
messaging.

**Removing a post sends no SupportBot notice.** A registered author (a linked, verified
email) is told by email instead (`server/postRemovalEmail.ts`, since 2026-12-27); anonymous
authors are not told. See [the moderation workflow](../07_business_process/01_moderation_workflow.md).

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
cannot see. The conversation list and the unread count apply the same rule in their own statements
(`storage.getConversations`, `storage.getUnreadMessageCount`): the chat leaves both inboxes and is
back, with its messages, when the ignore is lifted.

The failure mode this rule exists to prevent is *partial* coverage — a route added later that
sanitizes author fields but skips the ignore filter still renders a blocked user's content. That is
what happened to the web feed's comment route: it applied `sanitizeUserData` but no ignore filter,
so blocked users' comments kept appearing in the feed, and a direct
`GET /api/posts/<uuid>/comments` returned the full thread of a post the caller was blocked from.
When adding any content-returning route, wire it to `getHiddenUserIds` and cover it with a test
that keeps a **control** row visible (a filter test that passes by returning nothing is not a test).

## 6. Automatic Content Flagger (minimal, local)

Shipped 2026-12-16 ahead of opening sign-up. It **flags only**: it never hides, restricts or
bans anything, so the "bans are always human" invariant (§2) is untouched.

- **Scanner** — `server/contentFlagger.ts#scanText(text)`, pure and local. **No content leaves the
  server** (no external API). It normalises the text (lower case, zero-width characters removed,
  Bangla digits as ASCII, basic leetspeak folded) and reports categories:
  `csae` (an indicator term, or a minor marker — an age under 18, "class 1–10", "schoolgirl" … —
  **together with** a sexual term), `sexual_solicitation`, `contact_or_offplatform` (phone numbers
  incl. Bangladeshi mobiles, emails, WhatsApp/Telegram/Snapchat …), `link` (any URL except the
  service's own domain), `scam` (crypto/investment, gift cards, bKash/Nagad "send money" patterns)
  plus `harassment_slur` and `direct_threat`. It returns rule labels and list entries, never the user's
  own text.
- **Child-safety rules beyond the word lists** (2026-12-22) — `server/minorContactRules.ts`, pure,
  Banglish, Bengali and English. Both file `csae`, so they rank as urgent in the queue:
  - *Request for abuse material* (`abuseMaterialRequest`, inside `scanText`, so it runs on posts,
    comments, bios and every DM). One message must both name the material ("csam", "cp",
    "শিশুদের যৌন নির্যাতনের ভিডিও", "shishuder jouno nirjaton footage", "child abuse images" …)
    and ask for it, send it or trade it. A protective account (reporting, blocking) is skipped.
    Indirect descriptions also count ("young stuff", "ছোট বাচ্চাদের ওই রকম ভিডিও", "bacchader kharap
    video"), along with offers ("paying", "টাকা দেব"). In DMs, a request can be split over messages: the
    sender names the material in one of their last two messages and asks for it in the next
    (`abuseMaterialInContext`). That earlier message is captured as evidence.
  - *An advance after the other person says they are under 18* (`advanceAfterMinorAge`, DMs
    only, any conversation). Messages count as advances if they contain romance, secrecy, meeting
    alone, a move to another app or a number, a request for private photos, or advice to lie
    about age. For these, `queueMessageFlag` reads the conversation's last 4 texts from the last
    30 minutes. The flag is filed if the other person said they are under 18 there. That can be
    an age ("ami 15", "আমার বয়স ১৬", "I'm only 14", "18 hoi nai", "ষোলো চলছে", "turning 15") or a
    school year or exam ("class 8", "নবম শ্রেণি", "year 9", SSC/JSC/GCSE). Their age message is captured as evidence
    alongside the advance. A refusal ("date korbo na", "I won't date you") and a message
    introduced as a quotation ("o likhse:") are skipped.

  Found by replaying labelled test conversations through production. Before this change, the
  adult's messages were flagged in 1 of 80 exploitation conversations. Common harmless words appear
  in these lists ("date", "secret", "whatsapp"). Rule 2 fires only right after an
  under-18 age statement, and a false alarm costs one review. Tests:
  `tests/unit/minorContactRules.test.ts` and the "advances after …" block in
  `tests/integration/contentFlagger.test.ts`.
- **Word lists** — `server/contentFlaggerTerms.ts`, meant to be edited by the operator. English
  plus modest Banglish/Bangla coverage that a native speaker should review.
- **Where it runs** — after the content is saved, fire-and-forget (`queueContentFlag` /
  `queueMessageFlag` in `server/contentFlagReports.ts`): post create, comment create, bio at
  sign-up and on both profile-update routes, and DMs on both paths (WebSocket `sendMessage` and
  `POST /api/messages`). Most matches in DMs create a flag only while the recipient has never messaged the sender. Both `csae` and `direct_threat` can trigger flags in any conversation. Clean
  text costs no database work. Failures are logged without the text or query parameters and never
  affect the user's request.
- **Where findings go** — the shared moderation queue and the User Reports tab. **SupportBot** files a pending
  `user_reports` row with `context_type = 'auto'`, reason
  `auto: <categories>`, and the flagged text snapshotted into `report_evidence` (`message_type` =
  `post` / `comment` / `bio` / `text`, `message_id` = the item's id, the user's id for a bio). The
  existing "View … evidence" button shows it (`ReportQueue.tsx` now shows it for `auto` reports
  too; every view is audit-logged as in §4). Users cannot file `auto` reports
  (`POST /api/users/report` accepts only `profile` / `conversation`).
- **Dedupe and cap** — one open auto report per user: later hits join it (categories merged,
  evidence appended) until an admin reviews or dismisses it, after which a new hit opens a new one.
  The same item with the same text is captured once (a changed bio is captured again). At most
  `AUTO_FLAG_DAILY_CAP` (10) evidence rows per user per 24 h. A per-user advisory lock
  (`pg_advisory_xact_lock(84720, hashtext(userId))`) stops two simultaneous hits opening two reports.
- **Retention and erasure** — the auto report cascades with the reported user's account; its
  evidence (no FK, by design) follows the existing 90-day purge (§1). If SupportBot does not exist
  the flagger does nothing.
- **Known limits** — keyword rules miss paraphrase and images, and will flag some innocent text
  (a phone number shared between friends on first contact, a scam word used in a joke). That costs
  review time only. Tests: `tests/unit/contentFlagger.test.ts`,
  `tests/integration/contentFlagger.test.ts`.

## 7. Recipient choices and review

The server checks inbox privacy before saving a human DM over HTTP or WebSocket. Only a prior outbound message from the recipient grants reply access. A relationship, profile visit or empty chat does not suffice. When both inboxes are closed and neither user has written, someone must reopen their inbox to start. Ignore and account restrictions still apply.

The local `chatSignal` rules recognize a small set of directed phrases in English, Bengali and Banglish. The recipient alone gets a check-in on recent incoming text (within 24 hours). Casual profanity alone leaves a message visible. A personal block uses Ignore and removes a friendship. Report opens the existing dialog. Choosing **No** mutes language prompts for this pair in one direction for seven days. New threats remain eligible. During the mute, another directed insult can trigger a private prompt if the recipient's latest reply to that sender explicitly asked them to stop after dismissal and within the previous hour. This does not automatically report anyone. No choice trains a model or grants a permanent exemption. A scan can miss slang or mistake a quote for an actual threat.

The moderation tab and mail scheduler use pending reports, without copying evidence into the overview or mail. When enabled, an administrator can request a local AI summary of up to 20 recent evidence items, each capped at 600 characters. The request is logged before inference. No account identifiers are added to the model input, though the text itself may identify people. The response is advisory, validated as plain text fields and never applied as an action. The application does not persist it. Use a local-only service without prompt logging.

In [observation mode](../06_analytics/03_moderation_observation.md), the server disables pending-case summaries. A background worker can classify excerpts only after a moderator closes a report with an explicit assessment. Previously summarized cases are excluded. The model receives no staff decision. Strict validation accepts one category and rejects action fields. The results are available only as aggregate metrics to super admins. Closed-case comparisons have no role in publication, triage, alerts or enforcement.

The separately approved [DM review pilot](../06_analytics/05_moderation_pilot.md) can create `pilot` reports and raise urgent alerts after a message is saved. The model can supply only a classification. Staff must open evidence, classify and explicitly resolve the case. The server commits a human decision, feedback, any sanctions and audit entries in a single transaction. Pilot cases cannot request summaries, contribute to automatic rule quality scores or trigger repeat observation.

## 8. Age and child safety before publication

The local rules in `server/ageAssessment.ts` and the database checks in `server/safetyReview.ts` run on text DMs over both transports, new posts and comments, and profile bio edits. Before signup, an incompatible high-confidence bio is refused before an account or session exists. Other signup bios still receive ordinary scanning. A chat dismissal never disables this path.

For relevant DMs only, the server checks up to four turns from the same pair over the last 30 minutes. The order, speaker and wording matter. A number following a question from the other participant is ambiguous. A paired age question, answer and explicit solicitation can escalate the soliciting account. A reply from a different chat cannot supply context. Direct threats, ordinary content flags, manual reports and these checks operate independently.

A safety case has `context_type = 'auto'` and a server-generated `safety:` reason. Each finding has a separate case from the older `auto:` content flags. The advisory lock serializes repeat findings per user. The first snapshot includes the submitted text and, for relevant exchanges, at most one recent turn for an age check or four for suspected grooming. Withheld items have private evidence IDs and no corresponding chat, feed or profile write. No audio is copied. The legacy ten-item daily flag cap cannot consume this evidence allowance. Existing evidence access and purge rules apply. A missing SupportBot or failed safety write prevents publication of a submission needing the check.

**Review across conversations.** In English, Bangla and Banglish, a direct private-photo request, pressure to keep talking or a request to move off-platform after a possible age statement can trigger urgent review. The most recent peer turn matters. A bare number requires an earlier age question by the sender. Contextual matches alone do not trigger an automatic restriction. A pending review from the same conversation that is older than 30 days does not suppress a fresh case.

The queue uses `server/contactReviewQueries.ts` to count distinct peers in pending, evidence-backed contact cases. A member report must be about inappropriate contact with minors in a conversation. An automatic case must involve grooming or exploitation and have an identifiable peer in the evidence. Cases need a recent text from the reported person. The server excludes bots, self-reports and stale cases. A comparison processes the last 500 outbound texts within 30 days locally, looking for short, direct age questions to accounts outside the current friend list. No additional transcripts, names or question counts are stored by that comparison. Existing evidence views and comparison requests are audited.

The paired contact limit requires a human decision on two different conversations. One transaction locks both open cases, checks the same moderator viewed the current evidence in the last 30 minutes and records the decision. A report can support one such limit. The 24-hour limit uses the existing replies-only rules and expires early when either report closes or is deleted. It never replaces a separate hold or ban. Regression tests use synthetic conversations in `tests/integration/contactReview.test.ts`, `tests/unit/ageAssessment.test.ts` and `tests/unit/moderationWeb.test.ts`.

Clear current underage self-disclosures pause access pending a human decision. Direct exploitation and high-confidence grooming matches pause access for up to 24 hours. Expiry leaves the case pending for review. Only `moderation_actions` restrictions with automatic provenance and a matching pending safety case trigger the account gate. The server checks new sessions, HTTP access, profile edits and live WebSocket frames. Logout, CSRF for account deletion, personal data export and account erasure remain available on existing sessions. Reports from other users and lower-confidence findings create no hold. No IP or device identifiers determine the outcome.

Use [Moderation readiness](06_moderation_readiness.md) for the scenario matrix and known limitations.
