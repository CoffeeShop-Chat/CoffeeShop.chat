# Design Spec — Lifting Every Technical DD Dimension to ≥ 3

**Date:** 2026-05-30
**Status:** Draft for user review
**Source:** Remediation of `technical-due-diligence-audit_2026-05-30.md`, scored against `technical-due-diligence.md`.

---

## 1. Goal

Raise every technical dimension of the DD scorecard from its current level to a **minimum of 3 ("Strong")**, doing so efficiently (target 3, not gold-plating to 5). The work doubles as (a) a **go-public safety checklist** and (b) **acquisition-prep**.

## 2. Operating Constraints (decided during brainstorming)

- **Executor:** Claude Code (AI agent) performs all implementation. The team is nontechnical and will only: create third-party accounts, paste secrets into `.env`, flip one GitHub setting, and make the #12 hiring decision.
- **Hosting:** Off Replit permanently. Currently a **single local machine** (app **and** Postgres on the same box). Public host is **undecided** → a **container (Dockerfile + docker-compose)** is the portability layer so no host decision is forced now.
- **Database:** **Local Postgres** → backups are self-managed (Neon PITR no longer applies).
- **Target:** Efficient 3. Stop at "Strong"; do not over-build.

## 3. Scope

**In scope (lift to ≥3):** #3 CI/CD, #4 Testing, #5 Security, #6 Dependencies, #7 Infrastructure, #9 Observability, #10 Compliance (to "acceptable+", not certification), #13 AI-Assisted Dev. Plus **hold #8 Database at 3** (the local-host move creates new backup work just to keep it there).

**Partial scope (honest limit):** #12 Key-Person — code/docs can *soften* it (transferability, AI-maintainability) but a buyer scores bus-factor on **humans**. Target is "~2, honestly flagged"; a true ≥3 requires a second maintainer hire or a founder-retention clause. This will be stated plainly, not papered over.

**Out of scope / non-goals:** SOC 2 / ISO 27001 certification (months, human-run); migrating to a production cloud host (deferred until host is chosen); gold-plating any dimension above 3; performance/scaling work from the roadmap (pagination, N+1) except where it intersects a security fix.

## 4. Scorecard: Before → After

| # | Dimension | Now | Target | Code-only? |
|---|-----------|:--:|:--:|---|
| 3 | CI/CD | 2 | 3 | ✅ |
| 4 | Testing | 1 | 3 | ✅ |
| 5 | Security | 2 | 3 | ✅ |
| 6 | Dependencies | 1 | 3 | ✅ |
| 7 | Infrastructure | 2 | 3 | ✅ (Docker) |
| 8 | Database | 3 | 3 (hold) | ✅ |
| 9 | Observability | 2 | 3 | ✅ (Sentry acct by founder) |
| 10 | Compliance | 2 | 3 (acceptable+) | ✅; cert flagged |
| 12 | Key-Person | 1 | ~2, flagged | ⚠️ human-gated |
| 13 | AI-Assisted Dev | 1 | 3 | ✅ |

## 5. Priority Tiers (launch lens vs. DD lens)

The scorecard is an acquisition lens; going public has a smaller bar. Each workstream below is tagged 🔴/🟡/⚪.

- **🔴 Tier 1 — Before going public** (user-safety / legal / data-loss): Security code fixes, critical dependency patches, automated backups + tested restore, Privacy Policy + GDPR erasure, Sentry, a thin auth/authz test slice + CI gate, and the container (cheap now, reused later).
- **🟡 Tier 2 — Right after launch / at host selection:** full test breadth, uptime monitoring, immutable audit log, dependency/license automation.
- **⚪ Tier 3 — Acquisition-prep (no rush):** SBOM, ADRs, ownership map, Day-1 onboarding, AI-Development Policy, DORA metrics, cert path, the #12 human hire.

> Caveat recorded: a single local machine is acceptable for private beta but is **not** a public-scale host. Infra polish beyond the container is deliberately deferred until a host is chosen, to avoid throwaway work.

### Execution decision (2026-05-30): **Tier 1 only**

The team chose to execute **Tier 1 (🔴) only** for now — the go-public safety bar — while still on the local machine and pre-public. Tier 2/🟡 and Tier 3/⚪ remain documented above but are **deferred**.

**Honest resulting scorecard after Tier 1 (this is NOT "all ≥3"):**

| Dimension | After Tier 1 | What a full 3 still needs (deferred) |
|---|:--:|---|
| #5 Security | 3 | — |
| #7 Infrastructure | 3 | — (container = reproducible) |
| #8 Database | 3 (held) | — |
| #3 CI/CD | ~3 | deploy/rollback automation (🟡) |
| #9 Observability | ~3 | uptime monitoring (🟡) |
| #10 Compliance | ~3 | immutable audit log (🟡) |
| #6 Dependencies | 2 | Dependabot + SBOM + license gate (🟡/⚪) |
| #4 Testing | 2 | full flow breadth + optional E2E (🟡) |
| #13 AI-Assisted Dev | 1 | AI-Development Policy + provenance map (⚪) |
| #12 Key-Person | 1 | governance docs (⚪) + human hire |

**Tier 1 workstream subset to implement now:** W1 (criticals only — `npm audit fix` + targeted CVE bumps), W2 (all security code fixes), W3 (container + delete Replit configs + recreate-env docs), W4 (backups + tested restore), W5 (Sentry + request-ID + `/api/health` + postmortem template; **no** uptime monitor), W6 (Privacy Policy + GDPR export/erasure + access-control doc; **no** immutable audit log), W8 (auth/authz/CSRF/session/erasure **test slice only**), W9 (root ESLint + `ci.yml` PR gate + branch protection; **no** deploy/rollback automation). **W7 is fully deferred.**

## 6. Execution Plan

Approach **A** (approved): a **quick-wins blitz (Phase 1)** that moves 6 dimensions to ≥3 with config/docs/targeted code, then the **expensive test+CI work (Phase 2)**.

### Phase 1 — Quick-wins blitz

**W1. Dependencies → 3** *(🔴 criticals / ⚪ extras)*
- `npm audit fix`; targeted major bumps: `drizzle-orm` → ≥0.45.2 (SQLi-via-identifier CVE), `jsonwebtoken`/`jws` (CVE-2024-43387 HMAC bypass), `nodemailer`, `express-rate-limit`, `lodash`, `fast-xml-parser` (transitive).
- Add `.github/dependabot.yml` (npm, root + `/mobile`, weekly). *(🟡)*
- Generate a **CycloneDX SBOM** + add a `license-checker` script; document the `node-forge` `BSD-3-Clause OR GPL-2.0` review outcome. *(⚪)*
- **Acceptance:** `npm audit` reports 0 critical/high; Dependabot active; SBOM + license report committed.

**W2. Security code fixes → (completes to 3 after W8 tests)** *(🔴)*
- CSP: add `'nonce-${nonce}'` to `scriptSrc`, remove `'unsafe-inline'` for scripts (`server/index.ts`).
- Replace `sanitizeText()` with DOMPurify-based sanitization (`server/security.ts`).
- **Add authorization to `/api/users/:id`** (the IDOR) — return only permitted fields / enforce caller scope (`server/routes.ts`).
- Invalidate all sessions on password reset (`server/routes.ts` reset flow).
- Remove/replace `dangerouslySetInnerHTML` in `client/src/components/ui/chart.tsx`.
- Hash `userRatings.ipAddress` (schema + write path; migration via `db:push`).
- Remove the `DISABLE_HTTPS_REDIRECT` bypass; tighten dev CORS to an allowlist.
- **Acceptance:** each fix verified; the corresponding authz/XSS tests (W8) pass; `npm audit` clean (W1).

**W3. Infrastructure → 3** *(🔴 container / 🟡 rest)*
- `Dockerfile` (multi-stage: build → slim runtime) and `docker-compose.yml` (app + Postgres + named volumes).
- Align `.env.example`; write "Recreate the environment from scratch" docs.
- **Delete vestigial Replit configs** (`.replit`, autoscale bits, Replit-specific lines in `deploy.sh`/`setup-production-env.sh`).
- **Acceptance:** `docker compose up` brings up a working app + DB on a clean machine from the repo alone.

**W4. Database — hold 3** *(🔴)*
- Automated `pg_dump` (custom format) on a timer (compose sidecar or systemd timer) + **off-machine copy** (cloud bucket or external drive — destination supplied by founder).
- A **tested** restore script (`scripts/restore.sh`) with a verification step (row counts on key tables).
- Document RTO/RPO targets; retire/replace Neon-specific backup docs in `docs/04_database/`.
- **Acceptance:** a restore drill succeeds from a fresh dump into a clean DB; docs updated.

**W5. Observability → 3** *(🔴 Sentry / 🟡 uptime)*
- Wire **Sentry** in `server/`, `client/`, and `mobile/` (DSN via env). Add request-ID correlation middleware; thread it into Winston logs.
- Generalize the health endpoint to `/api/health` (DB + bot checks).
- Uptime monitoring (external checker, e.g. UptimeRobot) + alert routing to email/Slack. *(🟡)*
- Add a postmortem template under `docs/05_operations/`.
- **Acceptance:** a forced test error appears in Sentry with request-ID; `/api/health` returns structured status; uptime monitor configured.

**W6. Compliance → 3 (acceptable+)** *(🔴 privacy+erasure / 🟡 audit log)*
- **Standalone Privacy Policy** (`client/public/PRIVACY.md`), split from TOS; linked in-app.
- **GDPR self-serve**: data-export and account-erasure endpoints (cascade already exists in schema; add export + authenticated erasure flow).
- **Immutable/append-only audit log**: write-once table or DB trigger preventing UPDATE/DELETE on `adminActionLogs`. *(🟡)*
- Access-control documentation (who/what can reach prod, the local-box reality).
- **Acceptance:** export + erasure endpoints work and are tested (W8); privacy policy live; audit-log immutability enforced at the DB level.

**W7. Governance docs → AI-dev 3, #12 softened** *(⚪)*
- `CODEOWNERS`; an ownership map; **ADRs** capturing the key past decisions (custom token auth, Drizzle, container choice, local Postgres) under `docs/`.
- **Day-1 engineer onboarding** guide.
- **AI-Development Policy** (`docs/` + root pointer): approved tools, data-handling rules (no secrets/customer data into prompts), review requirements, and a **provenance map** of AI-touched areas (auth, WebSocket, CSP, mobile, redesign).
- **Acceptance:** docs committed; AI-dev dimension demonstrably meets "policy + provenance + review + tests-around-AI-modules".

### Phase 2 — CI + test suite

**W8. Testing → 3** *(🔴 auth/authz slice / 🟡 full breadth)*
- Vitest harness for `server/` + `shared/`; disposable test Postgres via compose.
- Tests for must-never-break flows: anonymous session create/validate/**expire**, password login, magic-link login, **CSRF enforcement**, **authorization (incl. the `/api/users/:id` IDOR)**, message send/receive, ban enforcement, rate limiting, and the new GDPR export/erasure.
- (Optional, toward solid 3) one Playwright happy-path E2E.
- **Acceptance:** suite runs green locally and in CI; the security-critical tests (auth, CSRF, authz/IDOR) are present and non-flaky.

**W9. CI/CD → 3** *(🔴 gate / 🟡 deploy+rollback)*
- Add **root ESLint** config (so lint can run for web/server; also nudges Code Quality).
- `.github/workflows/ci.yml`: typecheck + lint + build + `npm audit` + test suite on every PR; build the container image.
- **Branch protection** requiring green checks (founder flips the setting; exact `gh`/UI steps provided).
- Documented + **tested rollback** (re-run previous image tag).
- **Acceptance:** a PR with a failing test/lint/audit is blocked from merge; a rollback drill succeeds.

## 7. Founder Action List (the only non-AI work)

1. Create accounts + paste secrets into `.env`: **Sentry DSN**, **uptime monitor**, optional Codecov.
2. Flip on **GitHub branch protection** (steps/`gh` command provided).
3. **Rotate `RESEND_API_KEY`** (it lived in a shared workspace).
4. Provide an **off-machine backup destination** (cloud bucket creds or external drive).
5. Decide on **#12**: hire/contract a second maintainer, or accept a founder-retention framing.

## 8. Sequencing & Dependencies

- W1 (deps) first — clears the exploitable CVEs and unblocks clean builds.
- W2 security fixes can proceed in parallel; their *verification* depends on W8 tests.
- W8 before/with W9 — CI is only meaningful once there are tests to run; W9 wires the gate around them.
- W4 backups depend on the founder supplying an off-machine destination.
- W5/W6 depend on founder accounts (Sentry, uptime).

## 9. Risks

- **Major dependency bumps may break the build** (drizzle 0.39→0.45). Mitigation: bump behind the test suite where possible; do drizzle after a minimal test slice exists, or verify via `npm run check` + manual smoke.
- **Single local box** remains a single point of failure even after backups; flagged as a Tier-2/host-selection concern, not solved here.
- **#12 cannot reach a true 3** without a human; explicitly out of code scope.

## 10. Acceptance — overall (Tier 1 scope)

Tier 1 delivers the **go-public safety bar**: Security, Infrastructure, and Database reach 3; CI/CD, Observability, and Compliance reach ~3; exploitable dependency CVEs are cleared (Dependencies → 2); a security-critical test slice + CI gate exist (Testing → 2). #12 and #13 are unchanged and remain explicitly deferred to Tier 2/3 (see the Execution-decision table in §5). All Tier 1 fixes are verified by the new CI so gains are durable. The repo's `technical-due-diligence-audit_2026-05-30.md` scorecard is updated to reflect new levels once Tier 1 lands.
