# Text Moderation Pipeline — Design

- **Status:** Plan A (human loop) implemented per docs/superpowers/plans/2026-07-04-moderation-human-loop.md; Plan B (scanning) pending
- **Date:** 2026-07-04
- **Scope:** The load-bearing text-moderation prerequisite from the tiered-access spec (§9): conversation reporting with evidence, an enforcement ladder, proactive ML scanning of text content, an admin moderation queue, and the founder escalation runbook.
- **Not in scope:** Audio/image moderation (voice is off in Phase 1; no image DMs exist), automated NCMEC integration, an appeals workflow, custom ML, the SMS risk-based step-up (separate plan — this pipeline *feeds* its heuristics).

---

## 1. Context

The launch posture (spec `2026-07-03-tiered-access-voice-monetization-design.md`, D2/§9) leaves text DMs, posts, and discovery open to anonymous users, resting minor-safety on **attestation + text moderation + reporting/response**. That makes this pipeline a launch prerequisite, not a nice-to-have.

What exists today (verified 2026-07-04): `userReports`/`postReports` tables + admin queues (`ReportQueue`, `PostReportsQueue`), binary bans (`bannedUsers`, lazy expiry), one-way ignores, `adminActionLogs` audit table, winston security logging, SupportBot, Resend email + FCM push. What's missing: **(a)** no message/conversation evidence — admins cannot see any DM content through any endpoint; **(b)** no content classification — `sanitizeText` is XSS-hardening only; **(c)** enforcement is ban-or-dismiss, nothing between; **(d)** banning doesn't close a live WebSocket; **(e)** no user-facing moderation notifications; **(f)** no job infrastructure beyond `setInterval` loops.

## 2. Assumptions (each is overridable at review)

1. **Ops reality: solo founder, minutes/day.** The design biases to high-precision automation, small queues, and a daily digest; nothing depends on fast human response. (Asked; no response — inferred from solo git user + invite-gated beta.)
2. **Vendor: OpenAI moderation endpoint as the default scan provider.** Rationale: free, low-latency, and genuinely multilingual — the user base writes Bengali and romanized "Banglish", where keyword lists are hopeless. Provider sits behind a seam (§5.1), so this is swappable, and unset key = scanning off.
3. **CSAM/LE: no automated reporting integration.** Text-only platform → no image hash-matching obligation; NCMEC automation is US-scale machinery. Instead: evidence preservation + a founder escalation runbook; the actual reporting obligation under Bangladesh law is a **legal-counsel question**, folded into the already-pending legal sign-off.
4. **Privacy: machine-only scanning, disclosed.** Humans see message content only via user-report evidence snapshots or high-severity flags. The ToS/privacy text gains one line disclosing automated safety scanning. GDPR basis: legitimate interest (safety) for scanning; legal obligation/legitimate interest for evidence retention.

## 3. Architecture: two layers, two plans

**Layer 1 — the human loop** (reporting + evidence + enforcement ladder + queue). Works with zero vendors; the foundation. **Plan A.**

**Layer 2 — proactive scanning** (provider seam + flags + auto-actions + digest). Adds detection on top of the same enforcement and queue machinery. **Plan B.**

Ordering matters: reports-with-evidence are the highest-precision signal a solo operator has; scanning multiplies coverage but routes into the same queue and ladder.

## 4. Layer 1 — the human loop (Plan A)

### 4.1 Conversation reporting with evidence

- Extend the existing user-report flow: when a report is filed **from a chat**, the server captures an **immutable evidence snapshot** — the last 20 messages between reporter and reported (id, sender, content, `messageType`, `createdAt`; `audioData` excluded) — into a new `reportEvidence` table keyed by `reportId`.
- `userReports` gains `contextType` (`'profile' | 'conversation'`, default `'profile'`) so the admin UI knows whether evidence exists. Existing report entry points are unchanged; the chat-screen report dialog (web + mobile) passes `contextType: 'conversation'`.
- Snapshots are **copies**: they survive message deletion and account erasure (`deleteUserCompletely` leaves `reportEvidence` intact by design — documented as legal-obligation retention). Retention: purged 90 days after the report reaches a terminal status (`dismissed`/actioned), via the existing `setInterval` cleanup pattern.
- Server-side capture (not client-supplied): the endpoint reads the messages table itself, so evidence can't be fabricated by the reporter.

### 4.2 Enforcement ladder

Between "dismiss" and "ban", two new rungs — both recorded in a new `moderationActions` table (`userId`, `action: 'warn' | 'restrict' | 'ban'`, `reason`, `source: 'admin' | 'auto'`, `expiresAt`, `createdBy`, `createdAt`) and audit-logged via `logAdminAction`:

- **Warn** — a recorded strike + a SupportBot notice (§4.3). No capability change.
- **Restrict** — time-boxed (default 72h): the user **cannot initiate DMs to users who have never messaged them** (existing conversations keep working). Enforced in both send paths (WS `sendMessage`, `POST /api/messages`) by a `isRestricted(senderId)` check + "has the receiver ever messaged the sender" lookup. This kills grooming/spam *reach* without silencing the user entirely, and it's the only action automation may take (§5.3). Lazy expiry like bans.
- **Ban** — existing system, plus one fix: banning now also closes the user's live WebSocket (`wsConnections.get(userId)?.close(1008, 'Account banned')`) — today a banned user's open socket keeps working until reconnect.

Human actions available from the queues: dismiss / warn / restrict / ban. **Bans are always human**; escalation from repeated warns/restricts is surfaced (strike count shown in queue), not automated.

### 4.3 Moderation notices via SupportBot

Warn/restrict actions send the user a DM **from the existing SupportBot** ("You've received a warning for … Repeated violations lead to a ban."). Reuses the bot message path — no new notification surface. Bans keep the existing 403/WS-close messaging.

### 4.4 Admin UI

- **Reports tab upgraded:** conversation reports render the evidence transcript inline; action buttons become dismiss / warn / restrict / ban (currently dismiss / ban). Follows the existing `ReportQueue.tsx` component pattern.
- Report-review SLA text: the in-app ToS currently promises review "within 24 hours" — **reword to "reviewed promptly"** (assumption-1 reality; over-promising an SLA is worse than a modest one).

## 5. Layer 2 — proactive scanning (Plan B)

### 5.1 Provider seam

`server/moderation/scanProvider.ts` defines the seam (mirrors the attestation/questionProvider seams):

```ts
interface ScanResult { flagged: boolean; categories: Record<string, number>; severity: 'low' | 'medium' | 'high'; provider: string; }
interface TextScanProvider { scan(content: string, context: ScanContext): Promise<ScanResult>; }
```

Default wiring: OpenAI moderation endpoint when `OPENAI_MODERATION_API_KEY` is set (consistent with `RESEND_API_KEY`-style env gating); otherwise a no-op provider — **scanning off, reporting still fully functional**. Configured scanning is the launch expectation; the unconfigured state exists so dev/test don't need a key. Severity mapping from vendor categories lives in one policy module (`server/moderation/policy.ts`), not scattered at call sites.

### 5.2 Hook points — async, fail-open

Scanning runs **after** persist + delivery (fire-and-forget with error logging), never blocking the send: latency, false-positive harm, and availability (provider down ⇒ chat unaffected, gap logged as a security event). Hooked at: WS `sendMessage` (text messages), `POST /api/messages`, post creation, comment creation, bio updates. Voice/audio: not scanned (voice is off; the legacy audio path is gated closed).

### 5.3 Flags, thresholds, auto-actions

- New `moderationFlags` table: `contentType` (`message|post|comment|bio`), `contentId`, `userId` (author), `excerpt` (the scanned text), `categories` jsonb, `severity`, `provider`, `status` (`pending|actioned|dismissed`), reviewer columns — same conventions as the report tables.
- Policy (in `policy.ts`, thresholds env-tunable):
  - **High** (sexual/minors, explicit threats at high confidence) → auto-**restrict** the author (§4.2) + flag at top of queue + security-event log. Never auto-ban.
  - **Medium** → flag to queue.
  - **Low** → stored only (signal aggregation; no queue entry).
- **Signal aggregation:** rolling 7-day flag counts per user, surfaced in the queue ("3 flags this week") and exposed via one function (`getModerationSignals(userId)`) — this is the designed input for the future SMS step-up heuristics from the tiered-access spec (§7.3 there).

### 5.4 Moderation queue + daily digest

- New **Moderation tab** in the admin panel listing pending flags (severity-sorted; excerpt + author + signals; dismiss/warn/restrict/ban actions) — same queue component pattern as `BugReportsQueue`.
- **Daily digest email** via Resend (`setInterval`, env-gated by the existing `RESEND_API_KEY` + a `MODERATION_DIGEST_EMAIL` recipient var): counts of new flags by severity + open reports. The minutes/day workflow: read the digest, open the queue when it says so.

## 6. Escalation runbook (severe minor-safety flags)

Documented in `docs/05_operations/` as part of Plan B: on a high-severity minors-category flag or report — (1) evidence is already preserved (flag excerpt / report snapshot); (2) restrict is already auto-applied; (3) founder reviews same-day; (4) if credible, ban + preserve full context + report to the authority legal counsel designates (jurisdiction question explicitly assigned to the pending legal sign-off). No automated external reporting is built.

## 7. Privacy & data handling

- Scanning is machine-only; flag `excerpt`s and report snapshots are the only content humans see, access-gated behind `requireAdmin` and audit-logged on view actions (queue reads are logged via the existing admin-audit mechanism).
- Retention: `moderationFlags` and `reportEvidence` purge 90 days after terminal status (setInterval sweep). Low-severity signal rows purge at 30 days.
- Disclosure: one added ToS/privacy line — automated systems scan text content for safety; humans review only reported or flagged content. (Both the in-app `TermsOfServiceScreen` text and `client/public/TOS.md` — note the live ToS asset is `client/public/TOS.md`, not root `TOS.md`.)
- No PII expansion: flags reference existing user ids; no new identity data is collected. Production logs keep excluding content (excerpts live in the DB tables, not logs).

## 8. Honest scorecard

- **Does:** give admins evidence-backed review (today they can't see any DM content); add proportionate enforcement between dismiss and ban; add multilingual proactive detection that degrades gracefully (vendor down/absent ⇒ human loop intact); produce the abuse signals the step-up phase needs; fit minutes/day operation.
- **Doesn't:** guarantee detection (ML misses things, especially code-switched Banglish — reports remain the backstop); satisfy any specific legal reporting obligation by itself (counsel decides); moderate voice (off) or images (none); scale to a real moderation team without more tooling (fine — that's a good problem).

## 9. Sequencing & dependencies

- **Plan A** (human loop) first — no external dependencies, immediately raises the floor.
- **Plan B** (scanning) second — needs the OpenAI key provisioned (ops task) and builds on Plan A's ladder + queue patterns.
- Documentation impact on completion (per CLAUDE.md): `docs/08_security/` (new §: moderation), `docs/05_operations/` (runbook + digest), `docs/01_development/06_api_and_websocket.md` (new endpoints), CLAUDE.md env vars (`OPENAI_MODERATION_API_KEY`, `MODERATION_DIGEST_EMAIL`, threshold vars), ToS texts, due-diligence scorecard.

## 10. Open questions (for review / counsel)

1. Assumption overrides — ops reality, vendor choice, retention windows (90/30 days), restrict default (72h), snapshot size (20 messages).
2. Legal: Bangladesh reporting obligations for minor-safety content; whether evidence-snapshot retention needs a different basis/window. (Part of the pending launch legal sign-off.)
3. Whether posts/comments (public content) should get a stricter policy than DMs (e.g. medium-severity auto-hide pending review) — deliberately NOT included (YAGNI until volume proves need).
