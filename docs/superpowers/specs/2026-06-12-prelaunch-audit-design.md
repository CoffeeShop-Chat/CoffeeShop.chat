# Pre-Launch Audit — Design Spec

**Date:** 2026-06-12
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (single founder)
**Deadline context:** Go-live target is **within 7 days** (~2026-06-19). The app is still locally hosted; the Hetzner deploy is a separate task.

---

## 1. Goal & Context

A comprehensive **feature/functionality + security + launch-readiness audit** of GeoWhisper
(CoffeeShop.chat) before the public web launch. The audit produces a single severity-tagged
findings report; fixing is a separate follow-up pass after the founder triages.

### Founder decisions (recorded)
- **Environment: local only.** The full audit runs against the local dev stack. Deploy +
  production-infra verification (TLS, Caddy, backups on the box, DNS/HSTS) are **out of scope**
  — they belong to the Hetzner deploy task and its runbook.
- **Fix policy: report everything first.** This pass is **read-only** with respect to the
  codebase — no code changes, no commits beyond the report itself. The only writes are mock
  data into the local dev DB. The founder triages the report; a fix pass follows separately.
- **Method: layered audit** (four layers, below), chosen over a feature-matrix-only walkthrough
  and a red-team-first pass for best combined coverage of "feature + security + anything else."

### This is a DELTA audit
Two substantial audits already exist and were partially remediated:
- `technical-due-diligence-audit_2026-05-30.md` — 13-dimension scorecard, ~2.7/5 after Tier-1
  remediation (PR #5, 2026-05-31; 14 security findings fixed).
- `securityaudit_20251208.md` — Dec 2025 self-audit (30 issues; some known-stale).

This audit therefore focuses hardest on:
1. **Everything shipped after 2026-05-31** (never audited): trivia duels, friends graph,
   beans economy + SSLCommerz purchase, attestation seams, P2P voice notes, web push,
   free-Pro launch window, Café Quotidien redesign, duel-integrity fixes.
2. **Re-verifying items the prior audits left open**: CSP `unsafe-inline` (deferred to
   host-selection), `sanitizeText` weakness, prior IDOR statuses.
3. **Launch-readiness items no audit has covered** (env matrix, legal docs, monitoring gaps).

### Out of scope
- Production deploy + on-box infra checks (separate Hetzner task).
- The React Native mobile app (web-first launch), except the shared server API it consumes —
  which L1/L2 cover anyway. On-device mobile items stay on their existing manual checklists.
- Fixing findings (separate pass after triage).
- Load/performance testing beyond basic sanity observations (pre-launch, ~zero users).

### Success criteria
- Every feature in the docs KB inventory has a matrix verdict: **pass / fail / partial /
  not-testable-locally (with what it needs)**. No silent skips.
- Every state-changing endpoint and WS message type has been probed for authz/CSRF/rate-limit.
- Every Blocker/High finding carries reproducible evidence and survived an adversarial
  re-verification.
- The report ends in an explicit **go / no-go (with conditions)** recommendation.

---

## 2. The Four Layers

### L1 — Functionality (live mock-user flows)
Drive every feature end-to-end against the running local dev server.

- **Inventory source:** built from `docs/main.md` (sections 00–10) + the roadmap — not from
  memory. Expected ~22 areas: anonymous onboarding; profile (edit/interests/location/avatar);
  registration + auth (email verify, magic link, password login/reset — config-gated);
  discovery + ghost mode; chat over WS + voice messages (≤30 s audio); P2P voice notes
  (offer/accept/decline/missed + markers); posts/comments/likes + local & global feeds;
  TriviaBot + vocabulary quiz; duels (bot + human, scoring, expiry forfeit, category
  strictness, spam cap, ratings/leaderboard); friends (full request lifecycle, ignore
  integration, cap); user ratings; user + post reports; ignore/block; beans (earning
  fail-closed locally, ledger, Pro redeem); free-Pro window behavior (`FREE_PRO_UNTIL`);
  SSLCommerz ordering fail-closed (503 without creds); admin panel (login, reports queues,
  ban/unban, post deletion, trivia review, bug reports, Pro grant/revoke, password flows);
  web push (register/unregister; delivery is best-effort browser); GDPR self-serve export +
  erasure; support bot / bug reports / feature requests; in-app notifications.
- **Tooling:** `scripts/seedMockUsers.ts` (30 users, Dhaka/Chattogram) for population;
  API+WS flows in the style of `scripts/smoke-test.mjs`; browser flows via Playwright
  (pattern of `scripts/browser-walkthrough.py`), including fake-mic flags
  (`--use-fake-device-for-media-stream`) for voice notes and permission grants for web push —
  both **best-effort**: if browser automation can't exercise them faithfully, they are marked
  not-testable-locally with the manual checklist referenced.
- **Output:** the feature matrix (verdict + notes per area).

### L2 — Security (active probes + delta code review)
Mock-user sessions act as attackers against the same running server.

- **IDOR matrix:** every endpoint with an `:id`/owner semantic accessed as a non-owner
  (messages/conversations, duels, friends, posts/comments, ratings, GDPR export/erasure,
  notifications unregister, admin routes with a non-admin session).
- **CSRF:** every state-changing route called without / with-wrong `x-csrf-token`.
- **Sessions:** invalid/expired token handling, rotation on auth events, cookie flags.
- **Rate limits:** each limiter in `server/security.ts` sanity-tripped (login, messages,
  posts, reports, friend requests, duels, WS message limiter incl. the duel + voice-note
  branches).
- **WS abuse:** unauthenticated connect; cross-user signaling injection on duel + voice-note
  types (verifies the 2026-06-11 hardening: relay authz, outcome validation); oversized
  frames; malformed JSON.
- **Location privacy:** payload precision (grid snapping ~1.1 km), ghost-mode invisibility,
  friend payloads carry no coords/lastActive, server logs carry no coords/PII while flows
  run (live log capture during L1), IP pseudonymization in effect.
- **Input handling:** XSS payloads through bio/username/posts/comments (re-verify the known
  `sanitizeText` weakness), SQLi probe strings, length limits.
- **Fail-closed verification:** payments (`SSLCOMMERZ_*` unset → 503), attestation (earning
  off), email (`RESEND_API_KEY` unset → graceful).
- **Delta code review:** focused review of post-2026-05-31 server code only (duels, friends,
  beans/purchase, voice notes, web push, entitlements) — read-only subagents.
- **Open prior findings:** CSP `unsafe-inline` status, `sanitizeText`, anything in
  `securityaudit_20251208.md` marked unresolved.

### L3 — Static
- `npm audit` (root + `mobile/`); flag critical/high CVEs and risky outdated majors.
- Secrets scan: working tree + a quick git-history pass (gitleaks-style grep patterns).
- Security headers: helmet/CSP/HSTS configuration review (incl. the HSTS-preload launch
  caveat already documented).
- Build artifacts: production build succeeds; bundle size (~1.6 MB known issue — confirm);
  no source-map/PII leaks in `dist/`; `robots.txt` + `sitemap.xml` sane (admin path already
  intentionally listed — note, don't re-flag).
- Quality gates: full `npm run check`, `npm run lint`, `npm test` status on the audit SHA.
- `docker compose -f docker-compose.prod.yml config -q` structural validation (config only —
  not a deploy).

### L4 — Launch-readiness desk check
- **Env-var matrix:** every var from `.env.example`/`.env.production.example`/CLAUDE.md ×
  (set locally? required for launch? deliberately unset?) — incl. `FREE_PRO_UNTIL` (must be
  set at launch for the 6-month free-Pro plan), `IP_HASH_SECRET`, `ALLOWED_ORIGINS`,
  `CANONICAL_HOST`, `VITE_FIREBASE_*`, `RESEND_API_KEY`/`FROM_EMAIL`/`APP_URL`, Sentry DSN,
  and the deliberately-unset payment/attestation set.
- **Legal/public docs:** `client/public/TOS.md` + `client/public/PRIVACY.md` (the live
  copies) reviewed for currency against shipped features (voice notes P2P claim, web push,
  beans, GDPR rights); GA4 posture noted.
- **Ops gaps:** Sentry configured?; uptime monitoring/alerting still missing (known Planned
  item — restate as a launch decision); manual deploy/rollback posture; backup model note
  (current launchd backup is tied to the local machine — flag that the prod equivalent lives
  in the deploy runbook).
- **Pre-flight reconciliation:** status of the earlier launch checklist (A1 free-Pro ✅,
  A2 web push ✅, A3 moderation tooling — verify the existing admin surfaces cover it,
  A4 seeded floor — confirm trivia pool state via `trivia:stats`).
- **Roadmap sweep:** Planned/Proposed items that are launch-relevant, so the report's go/no-go
  is made with eyes open.

---

## 3. Mechanics

- **Orchestration:** subagent-driven from the main session. Read-only layers (L3, L4, the L2
  code review) run as parallel subagents. Layers sharing the live dev server + dev DB (L1
  flows, L2 probes) run serialized to avoid cross-contamination of evidence.
- **Environment:** local dev server (`npm run dev`) against the local dev DB; mock users via
  the seeder (which refuses `NODE_ENV=production` by design). The `geowhisper_test` DB stays
  reserved for `npm test`.
- **Read-only discipline:** no source/schema changes; no pushes; mock-data writes to the dev
  DB only. The single artifact committed is the report (plus this spec/plan).
- **Evidence standard:** every Blocker/High finding includes a repro (exact request →
  response) or `file:line` reference, and is **adversarially re-verified by a second,
  independent subagent** before entering the report (kills plausible-but-wrong findings).
  Medium/Low/Info require evidence but not the second pass.
- **No silent skips:** anything not testable locally is recorded as `not-testable-locally`
  with the precise precondition (e.g., "needs RESEND key", "needs real mic/permission UI",
  "needs production TLS") — explicit coverage accounting in the report appendix.

---

## 4. Output

**`prelaunch-audit_2026-06-12.md` at the repo root** (convention: alongside
`technical-due-diligence-audit_2026-05-30.md` and `securityaudit_20251208.md`), containing:

1. **Executive summary** — overall posture + explicit **go / no-go (with conditions)** call.
2. **Feature matrix** (L1) — area × verdict (pass/fail/partial/not-testable-locally) × notes.
3. **Findings table** — `ID · layer · area · severity · evidence · recommendation`, severity
   scale: **Blocker** (do not launch) / **High** (fix before launch strongly advised) /
   **Medium** (fix soon) / **Low** / **Info**.
4. **Coverage appendix** — what was probed, what wasn't and why, env/config assumptions,
   audit SHA.

The founder triages the findings table; the fix pass is a separate spec'd task.

---

## 5. Timeline (within the 7-day window)

- Audit execution: **~2 days**.
- Founder triage: founder-paced.
- Fix pass (separate task): ~1–2 days for Blockers/Highs.
- Remaining ~3 days: Hetzner deploy + prod smoke (separate task) + launch buffer.

---

## 6. Error handling (of the audit itself)

- Dev server fails to start / DB unreachable → halt and surface immediately (the audit
  cannot proceed; nothing is "passed" silently).
- A probe crashes the dev server → that is itself a **finding** (record, restart, continue).
- Browser automation flakiness (voice notes/web push) → degrade to `not-testable-locally`
  with the manual checklist linked, never to a false pass.
- Subagent returns unverifiable claims → finding is dropped or downgraded to Info with a
  note, never reported as verified.

---

## 7. Open assumptions (confirmed with founder)

- Local dev stack is available and may be freely populated with mock data. ✅
- The two prior audits are the accepted baseline; this is a delta + readiness pass. ✅
- Deploy/production verification is intentionally excluded here. ✅ (It must happen before
  launch via the Hetzner runbook — the report will restate this dependency.)
