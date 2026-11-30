# Invite Request Flow (Request → Review → Auto-Email) — Design Spec

**Date:** 2026-07-10
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (founder)
**Builds on:** `2026-06-13-invite-gate-design.md` (the invite gate itself — codes, claim, gate flag)

---

## 1. Goal & Context

The invite gate works, but distribution is fully manual: the Operator mints codes via CLI and
hands them out personally. As the Android app heads to a Play closed-testing beta, people who
find the app (or the website) need a **self-serve way to ask for access**, and the Operator needs
a **lightweight review queue** to grant it. This spec adds:

1. A public **"Request an invitation"** form (email + optional message + 18+ attestation).
2. An **admin review queue** (approve / deny).
3. **Auto-email on approval**: approving mints a code (existing `mintCodes`) and emails it to the
   requester via the existing Resend integration.

This is **sub-project 1 of 2** for the Android beta. Sub-project 2 (separate spec) adds the
invite-code entry step + this request form to the existing React Native app and sets up the Play
closed-testing track.

### Success criteria
- A visitor without a code can submit a request from the invite screen and gets a generic
  confirmation (no signal about whether their email was seen before).
- The Operator sees pending requests in the admin panel and can approve or deny each.
- Approving mints a single-use code and emails it automatically when email is configured;
  when it isn't (or the send fails), the request is still approved and the code is shown in
  the admin panel for manual delivery.
- The endpoint cannot be used for email enumeration or spam-at-scale (rate-limited, generic
  responses, no email is ever sent on submission — only on operator approval).
- Existing behavior is untouched: gate on/off semantics, code claim at signup, CLI minting.

### Founder decisions (recorded)
- **Delivery:** auto-email on approval (Resend already wired; `isEmailConfigured()` fallback).
- **Review:** manual, one-by-one, in the admin panel. No auto-approval.
- **Age gate at the front door:** the request form requires the same 18+ attestation checkbox
  used elsewhere; refused server-side if absent.
- **Design:** no Claude Design pass — the form and admin tab follow existing UI patterns
  (web invite step, admin panel tables).

### Policy touchpoint (flagged, needs founder action)
The published TOS/Child-Safety docs state invitations are issued "only to people the Operator
personally knows to be 18+." A public request form means invitees are no longer personally
known; the 18+ claim shifts to **attestation at request time + at signup**. The policy wording
(live copy: `client/public/TOS.md` and the child-safety statement) should be updated in the
same release the form ships, e.g. "issued at the Operator's sole discretion to applicants who
attest to being 18+." Not a code change; recorded here so it isn't lost.

### Out of scope (YAGNI)
- Mobile UI (sub-project 2 spec).
- Auto-approval, bulk approve, CAPTCHA (revisit if spam shows up; the rate limit is the first line).
- Request expiry / reminder emails / resend button (admin can copy the code and mail manually).
- Waitlist ordering, referral tracking, per-request notes.

---

## 2. Architecture

Four small units, mirroring the invite-gate spec's structure:

1. **`invite_requests` table** (`shared/schema.ts`) — one row per request; source of truth for
   the queue.
2. **Request module** (`server/inviteRequests.ts`) — create (dedupe-aware), list, approve
   (mint + link code), deny, delete. The single place that knows the table.
3. **HTTP surface** — public `POST /api/invite/request` (in `server/routes.ts`, next to the
   existing `/api/invite/*` endpoints) + four admin endpoints (`server/adminRoutes.ts`).
4. **UI** — web: a "request an invitation" branch on the existing `'invite'` onboarding step
   (`client/src/components/onboarding/OnboardingFlow.tsx`); admin: an "Invite Requests" tab.
5. **Email template** — `sendInviteCodeEmail(email, code)` in `server/emailService.ts`,
   following the existing template functions (masked logging via `maskEmail`).

---

## 3. Data model

`invite_requests` (Drizzle, `shared/schema.ts`):

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | `gen_random_uuid()` |
| `email` | varchar(255), not null, **unique** | stored lowercased/trimmed |
| `message` | text, nullable | requester's note, ≤500 chars, bidi controls stripped (same sanitation as the post composer) |
| `status` | varchar(16), not null, default `'pending'` | `pending` \| `approved` \| `denied` |
| `inviteCodeId` | uuid, nullable, FK → invite_codes(id) ON DELETE SET NULL | the code minted on approval |
| `emailSent` | boolean, not null, default false | whether the approval email actually went out |
| `createdAt` | timestamp, not null, default now() | |
| `reviewedAt` | timestamp, nullable | set on approve/deny |

- **Dedupe:** `unique(email)`. A re-submission for an existing email (any status) returns the
  same generic 200 as a fresh one and writes nothing — no enumeration signal, no re-ping.
  To let someone re-apply after a denial, the admin deletes the row.
- **GDPR:** rows hold a non-user's email (PII). `DELETE` endpoint provided; denied rows should
  be purged periodically by the operator (manual for now; noted in the ops docs touchpoint).
  No IP is stored on the row (the rate limiter's in-memory state is the only IP-adjacent data).

The table is new + empty, so `npm run db:push` creates it prompt-free (same situation as
`friendships`).

---

## 4. API surface

### Public
`POST /api/invite/request` — no auth (requester has no account), new `inviteRequestLimiter`
(3/hour/IP, `server/security.ts`, modeled on `inviteValidateLimiter`). Zod schema
(`shared/schema.ts#requestInviteSchema`): `{ email: valid email ≤255, message?: ≤500,
ageAttested: literal true }`.

- **Always** responds `200 { message: "Thanks — if your request is approved you'll receive an
  invitation by email." }` for any well-formed submission, whether or not a row was written
  (duplicate email → no-op, same response). Malformed body → `400` with the usual message shape.
- No email is sent at submission time (submission can't be weaponized to spam third parties).

### Admin (all `requireAdmin` + `apiLimiter`; state-changing ones + `csrfProtection`)
- `GET /api/admin/invite-requests?status=pending|approved|denied` — list (default `pending`),
  newest first, joined with the minted code (formatted `XXXX-XXXX`) where present.
- `POST /api/admin/invite-requests/:id/approve` — only from `pending` (else `409`). Mints one
  code via the existing `mintCodes(1, label)` with label `invite-request` (no PII in the label),
  links it, sets `status='approved'`, `reviewedAt`. Then, if `isEmailConfigured()`, sends
  `sendInviteCodeEmail`; `emailSent` records the outcome. **Email failure does not roll back
  the approval** — the admin list shows the code and a "not emailed" marker for manual delivery.
- `POST /api/admin/invite-requests/:id/deny` — only from `pending` (else `409`); sets status +
  `reviewedAt`. No email is sent on denial (silent, consistent with the generic public response).
- `DELETE /api/admin/invite-requests/:id` — erase the row (GDPR / allow re-application). Does
  not revoke an already-minted code (revocation stays a deliberate, separate act via CLI).

---

## 5. UX

**Web request form** (`OnboardingFlow.tsx`, `'invite'` step): below the code input, a
"Don't have a code? Request an invitation" link toggles an inline form — email, optional
message ("How did you hear about us?" placeholder), the 18+ attestation checkbox, submit.
On success the form is replaced by the generic confirmation. Uses existing shadcn/ui inputs;
visual pattern matches the current invite step. No new routes.

**Admin queue** (admin panel, new "Invite Requests" tab): table of requests filtered by status
tab (Pending / Approved / Denied) — email, message, requested-at, and for approved rows the
formatted code + emailed-or-not. Row actions: Approve, Deny (pending); Delete (any). Follows
the existing admin table + action-button patterns.

---

## 6. Error handling

- Public endpoint: Zod-invalid → `400`; rate-limited → `429` (standard limiter response);
  everything else → generic `200` (see anti-enumeration above). DB failure → `500` generic.
- Approve: mint + link + status update run in one transaction; the email send happens after
  commit (fail-soft, recorded in `emailSent`).
- Admin actions on a missing id → `404`; wrong-state transitions → `409`.

---

## 7. Testing

Vitest + supertest (`geowhisper_test` DB), alongside the existing invite-gate tests:

- Submit: happy path writes a pending row; duplicate email → 200 + no second row; missing/false
  `ageAttested` → 400; bad email → 400; message >500 → 400; bidi controls stripped from message.
- Rate limit: 4th request within the window → 429.
- Admin: list filters by status; approve mints + links a claimable code, sets status, and (email
  mocked) flags `emailSent`; approve with email unconfigured still approves with
  `emailSent=false`; approve/deny from non-pending → 409; deny sets status; delete removes row
  and allows re-submission; all admin endpoints reject non-admin.
- End-to-end: approved code from this flow successfully claims at `POST /api/users/anonymous`
  with the gate on (ties into existing gate tests).

---

## 8. Documentation touchpoints (same change, per CLAUDE.md)

- `docs/01_development/06_api_and_websocket.md` — the five new endpoints.
- `docs/01_development/02_repo_structure.md` — `server/inviteRequests.ts`.
- `docs/08_security/` — new public endpoint, anti-enumeration + rate-limit rationale; PII note
  (requester emails) in `04_privacy_and_gdpr.md` incl. the manual purge expectation.
- `docs/05_operations/` — reviewing the queue as an operator task.
- `CLAUDE.md` — invite section: request-flow summary (no new env vars).
- **Policy:** TOS/child-safety wording update (see §1 policy touchpoint) — founder-owned.
