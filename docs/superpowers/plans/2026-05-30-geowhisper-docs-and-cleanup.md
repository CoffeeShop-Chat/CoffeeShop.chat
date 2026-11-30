# GeoWhisper Knowledge Base + Root Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a BDOpenData-style numbered knowledge base under `docs/` (41 researched, code-verified files across 11 sections + `main.md`), then clean the project root by migrating useful content and deleting throwaway files.

**Architecture:** Docs-as-code. A top-level `docs/main.md` table of contents links to numbered section folders (`00_overview` → `10_governance`), each with sequentially numbered markdown files. Content is written from facts verified against the GeoWhisper codebase; existing root `.md` files are supporting context only. After each section's content lands, the root `.md` files it absorbed are deleted in the same commit. No secrets in any doc — placeholders only.

**Tech Stack:** Markdown only. Verification via shell (`find`, `grep`, a relative-link checker). No application code changes.

**Source spec:** `docs/superpowers/specs/2026-05-30-geowhisper-docs-and-cleanup-design.md`

---

## Conventions for every doc file

Apply these to every file written in Tasks 2–12:

- Open with a single `# H1` title matching the `main.md` TOC entry.
- Ground claims in real paths (e.g. `` `server/routes.ts` ``, `` `shared/schema.ts` ``); verify against code before asserting behavior.
- Cross-link sibling docs with **relative** paths, e.g. `[Backend](./03_backend.md)` or `[Schema](../04_database/02_schema_and_tables.md)`.
- **No secrets.** Use placeholders: `<DATABASE_URL>`, `<SESSION_SECRET>`, `<FIREBASE_PROJECT_ID>`. Never copy real values from `.env`.
- When folding in a legacy root file, rewrite for accuracy — do not paste stale/aspirational claims. If the code contradicts the old doc, the code wins.
- Keep each file focused; if a topic balloons, prefer linking to the canonical doc over duplicating.

---

## Task 1: Scaffold the docs tree

**Files:**
- Create: `docs/main.md`
- Create: empty section folders `docs/00_overview/` … `docs/10_governance/`
- Create: 41 placeholder files (each containing only its `# H1` title) so structure is visible before content is written.

- [ ] **Step 1: Create folders and placeholder files**

Run:
```bash
cd /path/to/GeoWhisper
mkdir -p docs/00_overview docs/01_development docs/02_installation docs/03_hosting \
  docs/04_database docs/05_operations docs/06_analytics docs/07_business_process \
  docs/08_security docs/09_troubleshooting docs/10_governance
```

Then create each placeholder with its title only. Example for one file (repeat per file in the tree from the spec, using a heading derived from the filename):
```bash
printf '# Project Summary\n' > docs/00_overview/01_project_summary.md
```

Full file list (create all of these as title-only placeholders):
- `00_overview/`: `01_project_summary.md`, `02_system_architecture.md`, `03_feature_overview.md`, `04_roadmap.md`
- `01_development/`: `01_local_setup.md`, `02_repo_structure.md`, `03_backend.md`, `04_frontend.md`, `05_mobile_app.md`, `06_api_and_websocket.md`, `07_development_workflow.md`
- `02_installation/`: `01_prerequisites_and_environment.md`, `02_install_and_run.md`, `03_build_and_release_process.md`
- `03_hosting/`: `01_hosting_overview.md`, `02_current_hosting.md`, `03_domains_ssl_and_networking.md`, `04_future_hosting_and_migration.md`
- `04_database/`: `01_database_overview.md`, `02_schema_and_tables.md`, `03_migrations_and_seeding.md`, `04_backup_restore.md`
- `05_operations/`: `01_daily_operations.md`, `02_runbooks.md`, `03_monitoring_and_logging.md`, `04_incident_response.md`, `05_bot_operations.md`
- `06_analytics/`: `01_product_and_usage_analytics.md`, `02_technical_and_operational_metrics.md`
- `07_business_process/`: `01_moderation_workflow.md`, `02_user_and_admin_management.md`
- `08_security/`: `01_security_baseline.md`, `02_secrets_and_access_management.md`, `03_authentication_and_authorization.md`, `04_privacy_and_gdpr.md`
- `09_troubleshooting/`: `01_common_issues.md`, `02_recovery_checklist.md`
- `10_governance/`: `01_documentation_ownership.md`, `02_documentation_update_process.md`, `03_glossary.md`, `04_terms_of_service.md`

- [ ] **Step 2: Write `docs/main.md`**

Write the top-level TOC mirroring BDOpenData's `main.md`: an intro paragraph (who the handbook is for: web devs, mobile devs, operators), a docs-as-code note, three **Start Here** reading paths, the full **Table of Contents** linking every file above with relative paths, and a **Rules for Maintaining This Knowledge Base** section (no secrets; update docs in the same PR as code; link to single sources of truth; keep `main.md` as the TOC).

Start Here paths:
- New web developer: `01_development/01_local_setup.md` → `02_repo_structure.md` → `03_backend.md` → `04_frontend.md` → `04_database/01_database_overview.md`
- Mobile developer: `01_development/01_local_setup.md` → `05_mobile_app.md` → `06_api_and_websocket.md`
- Operator: `02_installation/02_install_and_run.md` → `03_hosting/02_current_hosting.md` → `05_operations/01_daily_operations.md` → `09_troubleshooting/01_common_issues.md`

- [ ] **Step 3: Verify the tree matches the spec (41 files + main.md)**

Run:
```bash
find docs -name '*.md' -not -path 'docs/superpowers/*' | sort | wc -l
```
Expected: `42` (41 content files + `main.md`).

- [ ] **Step 4: Commit**

```bash
git add docs/main.md docs/00_overview docs/01_development docs/02_installation \
  docs/03_hosting docs/04_database docs/05_operations docs/06_analytics \
  docs/07_business_process docs/08_security docs/09_troubleshooting docs/10_governance
git commit -m "docs: scaffold knowledge base tree + main.md TOC"
```

---

## Task 2: Write 00_overview

**Files:**
- Modify: `docs/00_overview/01_project_summary.md`, `02_system_architecture.md`, `03_feature_overview.md`, `04_roadmap.md`
- Migrate from: `ACTION_PLAN.md` (root) → `04_roadmap.md`
- Source-verify against: `replit.md`, `server/index.ts`, `package.json`, `shared/schema.ts`

- [ ] **Step 1: Write `01_project_summary.md`**

Cover: what GeoWhisper is (location-based anonymous chat MVP), primary goals, current functional areas (chat, feed, matching, ratings, reports, bots, admin), and a technology snapshot (React 18 + Vite; Express 4 + TS; PostgreSQL + Drizzle; WebSocket `ws`; React Native/Expo mobile). Mirror the tone of `BDOpenData/docs/00_overview/01_project_summary.md`. Verify the stack against `package.json` (React 18, Express 4, drizzle-orm).

- [ ] **Step 2: Write `02_system_architecture.md`**

Describe the monorepo (`client/`, `server/`, `shared/`, `mobile/`, `migrations/`, `scripts/`), the HTTP request path (Vite client → Express API → Drizzle → Postgres), the WebSocket real-time path (`/ws`), session/cookie auth, and how mobile shares `shared/schema.ts`. Reference `server/index.ts` for the middleware stack.

- [ ] **Step 3: Write `03_feature_overview.md`**

One subsection per feature area: anonymous onboarding, location modes, active-users/matching, real-time chat, local/global feed + comments, ratings, reports & ignore, TriviaBot, SupportBot, admin moderation. Keep each to a short paragraph; link to the deeper doc (e.g. moderation → `../07_business_process/01_moderation_workflow.md`).

- [ ] **Step 4: Write `04_roadmap.md` from `ACTION_PLAN.md`**

Read `ACTION_PLAN.md`, extract genuinely forward-looking items, drop completed/obsolete noise, and write a concise roadmap. Mark items as Done/Planned only where the code confirms status.

- [ ] **Step 5: Delete the migrated root file**

```bash
git rm ACTION_PLAN.md
```

- [ ] **Step 6: Verify no secrets and links resolve (see Task 13 helper); then commit**

```bash
git add docs/00_overview
git commit -m "docs: write 00_overview section; migrate ACTION_PLAN.md to roadmap"
```

---

## Task 3: Write 01_development

**Files:**
- Modify: `docs/01_development/01_local_setup.md` … `07_development_workflow.md`
- Migrate from: `QUICK_START.md` → `01_local_setup.md`; `DESIGN_SYSTEM.md` → `04_frontend.md` (subsection)
- Source-verify against: `package.json`, `.env.example`, `vite.config.ts`, `tsconfig.json`, `server/`, `client/src/`, `mobile/`, `shared/`

- [ ] **Step 1: Write `01_local_setup.md` from `QUICK_START.md` + `.env.example`**

Steps to run locally: Node 20, install deps, create `.env` (list required vars with placeholders: `DATABASE_URL`, `SESSION_SECRET`, `ALLOWED_ORIGINS`, `TRUST_PROXY`), `npm run db:push`, `npm run dev` (port 5000). Verify scripts against `package.json`.

- [ ] **Step 2: Write `02_repo_structure.md`**

Directory-by-directory map of the monorepo. Use the layout from the spec/codebase. Note `db/` (legacy migrations) vs `migrations/` (active).

- [ ] **Step 3: Write `03_backend.md`**

Express setup (`server/index.ts`), routing (`routes.ts`, `adminRoutes.ts`), the `storage.ts` data layer, and services (`emailService.ts`, `matchService.ts`, `notificationService.ts`, `security.ts`, `logger.ts`). Link API details to `06_api_and_websocket.md`.

- [ ] **Step 4: Write `04_frontend.md` (incl. design system from `DESIGN_SYSTEM.md`)**

React/Vite structure, the three contexts (User, WebSocket, Theme), TanStack Query, Wouter routing, page list. Add a **Design System** subsection folding in `DESIGN_SYSTEM.md` (sage-green/earth-tone palette, Tailwind tokens, shadcn/Radix usage, light/dark theming) — verify token names against `tailwind.config.ts` and `client/src/index.css`.

- [ ] **Step 5: Write `05_mobile_app.md`**

Expo/React Native app under `mobile/`: screens, navigation (React Navigation), shared types from `shared/`, Firebase push (`@react-native-firebase/messaging`), and how it talks to the same backend API. Pull Firebase backend setup context from `FIREBASE_SETUP_BACKEND.md` (the mobile-relevant parts).

- [ ] **Step 6: Write `06_api_and_websocket.md`**

REST endpoint reference grouped by feature (auth/users, matching, feed/comments, messaging, reports, notifications, admin) and the WebSocket protocol (`/ws` message types: `message`, `typing`, `ping`/`pong`, errors; auth via session cookie; reconnect/heartbeat). Verify endpoints against `server/routes.ts` and `server/adminRoutes.ts`.

- [ ] **Step 7: Write `07_development_workflow.md`**

Branching, the `npm` scripts (`dev`, `check`, `build`, `db:push`, trivia seed/fetch), TypeScript checking, and the docs-as-code rule (update docs with code).

- [ ] **Step 8: Delete migrated root files**

```bash
git rm QUICK_START.md DESIGN_SYSTEM.md
```
(`FIREBASE_SETUP_BACKEND.md` is also consumed by Task 7 (operations / monitoring) — defer its deletion to Task 7 so it isn't removed before both consumers are written.)

- [ ] **Step 9: Verify and commit**

```bash
git add docs/01_development
git commit -m "docs: write 01_development section; migrate QUICK_START + DESIGN_SYSTEM"
```

---

## Task 4: Write 02_installation

**Files:**
- Modify: `docs/02_installation/01_prerequisites_and_environment.md`, `02_install_and_run.md`, `03_build_and_release_process.md`
- Migrate from: `PRODUCTION_DEPLOYMENT.md`, `DEPLOYMENT_SUMMARY.md` (build/release parts) → `03_build_and_release_process.md`
- Source-verify against: `.env.example`, `.env.production.example`, `package.json`, `vite.config.ts`

- [ ] **Step 1: Write `01_prerequisites_and_environment.md`**

Node 20, PostgreSQL, the full env var table (from `.env.example` + `.env.production.example`) with descriptions and placeholders. Mark required vs optional.

- [ ] **Step 2: Write `02_install_and_run.md`**

Clean install + first run for both dev (`npm run dev`) and prod (`npm run build` → `npm start`). Reference `dist/public` (client) and `dist/index.js` (server) outputs.

- [ ] **Step 3: Write `03_build_and_release_process.md`**

The `vite build` + `esbuild` server bundle, `npm run ensure:trivia` in the deploy build step, and release verification. Fold accurate, still-true build/release content from `PRODUCTION_DEPLOYMENT.md` / `DEPLOYMENT_SUMMARY.md`. (Hosting-specific content from these two goes to Task 5; coordinate so each fact lands once.)

- [ ] **Step 4: Verify and commit** (defer deleting `PRODUCTION_DEPLOYMENT.md`/`DEPLOYMENT_SUMMARY.md` to Task 5, which also consumes them)

```bash
git add docs/02_installation
git commit -m "docs: write 02_installation section"
```

---

## Task 5: Write 03_hosting

**Files:**
- Modify: `docs/03_hosting/01_hosting_overview.md`, `02_current_hosting.md`, `03_domains_ssl_and_networking.md`, `04_future_hosting_and_migration.md`
- Migrate from: `PRODUCTION_DEPLOYMENT.md`, `DEPLOYMENT_SUMMARY.md` (hosting parts) → `02_current_hosting.md`, `03_domains_ssl_and_networking.md`
- Source-verify against: `.replit`, `ecosystem.config.js`, `deploy.sh`, `setup-production-env.sh`, `server/index.ts` (CORS/trust proxy)

- [ ] **Step 1: Write `01_hosting_overview.md`** — current model (Replit Autoscale) and where each piece runs.
- [ ] **Step 2: Write `02_current_hosting.md`** — `.replit` config (modules, ports 5000→80, autoscale build/run), `ecosystem.config.js` (PM2), `deploy.sh`, `setup-production-env.sh`. Fold hosting content from `PRODUCTION_DEPLOYMENT.md`/`DEPLOYMENT_SUMMARY.md`.
- [ ] **Step 3: Write `03_domains_ssl_and_networking.md`** — `coffeeshop.chat` domain, `TRUST_PROXY`, `ALLOWED_ORIGINS`/CORS whitelist, HTTPS redirect + `DISABLE_HTTPS_REDIRECT`. Verify against `server/index.ts`.
- [ ] **Step 4: Write `04_future_hosting_and_migration.md`** — options for moving off Replit (env parity, Postgres provider, build artifacts). Keep brief; mark as forward-looking.

- [ ] **Step 5: Delete migrated root files**

```bash
git rm PRODUCTION_DEPLOYMENT.md DEPLOYMENT_SUMMARY.md
```

- [ ] **Step 6: Verify and commit**

```bash
git add docs/03_hosting
git commit -m "docs: write 03_hosting section; migrate deployment docs"
```

---

## Task 6: Write 04_database

**Files:**
- Modify: `docs/04_database/01_database_overview.md`, `02_schema_and_tables.md`, `03_migrations_and_seeding.md`, `04_backup_restore.md`
- Migrate from: `ENABLE_POSTGIS.md` → `03_migrations_and_seeding.md`. (Note: `FIREBASE_SETUP_BACKEND.md` is not consumed by this section — it feeds Task 3 and Task 7 and is deleted in Task 7.)
- Source-verify against: `shared/schema.ts`, `migrations/`, `db/`, `drizzle.config.ts`, `server/db.ts`

- [ ] **Step 1: Write `01_database_overview.md`** — Postgres + Drizzle ORM, Neon serverless driver (`@neondatabase/serverless`), connection via `server/db.ts`, `DATABASE_URL`.
- [ ] **Step 2: Write `02_schema_and_tables.md`** — all 26 tables grouped by concern (users/interests; posts/comments; messages; sessions/anonymous; relationships: ignore/favorites/ratings; reports; admin: admins/sessions/logs/reset tokens; auth: credentials/magic links; csrf/rate limits; bots: botUsers/trivia×3/support×3). One row per table: name + purpose. Verify names against `shared/schema.ts`.
- [ ] **Step 3: Write `03_migrations_and_seeding.md`** — `migrations/` SQL files, `db:push`, the trivia/FAQ seed scripts (`seed:trivia`, `fetch:*`, `ensure:trivia`), and a PostGIS note folded from `ENABLE_POSTGIS.md`.
- [ ] **Step 4: Write `04_backup_restore.md`** — `pg_dump`/restore guidance with placeholder connection strings; note Neon's branching/backups.

- [ ] **Step 5: Delete migrated root file**

```bash
git rm ENABLE_POSTGIS.md
```

- [ ] **Step 6: Verify and commit**

```bash
git add docs/04_database
git commit -m "docs: write 04_database section; migrate ENABLE_POSTGIS"
```

---

## Task 7: Write 05_operations

**Files:**
- Modify: `docs/05_operations/01_daily_operations.md`, `02_runbooks.md`, `03_monitoring_and_logging.md`, `04_incident_response.md`, `05_bot_operations.md`
- Migrate from: `TRIVIABOT_COMMANDS.md`, `TRIVIABOT_QUICK_REFERENCE.md`, `TRIVIABOT_DIFFICULTY_FALLBACK.md`, `TRIVIA_IMPORT_SUMMARY.md` → `05_bot_operations.md`; `FIREBASE_SETUP_BACKEND.md` → `03_monitoring_and_logging.md` (push notifications operational parts)
- Source-verify against: `server/initializeTriviabot.ts`, `seedTriviaQuestions.ts`, `triviaGameEngine.ts`, `initializeSupportbot.ts`, `seedSupportFaqs.ts`, `server/logger.ts`, `notificationService.ts`

- [ ] **Step 1: Write `01_daily_operations.md`** — routine checks: service up, DB reachable, trivia health (`GET /api/health/trivia`), log review.
- [ ] **Step 2: Write `02_runbooks.md`** — step-by-step for: restart service, reseed trivia, rotate session secret, clear expired CSRF/rate-limit rows.
- [ ] **Step 3: Write `03_monitoring_and_logging.md`** — Winston logging, security events, what is/isn't logged (privacy policy: no PII, only boolean flags), GA4 health, Firebase push delivery (folded from `FIREBASE_SETUP_BACKEND.md`).
- [ ] **Step 4: Write `04_incident_response.md`** — abuse spike, bot outage, DB down, leaked secret rotation.
- [ ] **Step 5: Write `05_bot_operations.md`** — TriviaBot (init, seed/fetch scripts, difficulty progression, fallback behavior, import stats) folding the four `TRIVIA*` root docs; SupportBot (init, FAQ seed, command handling, admin queues). Verify commands/behavior against the server files.

- [ ] **Step 6: Delete migrated root files**

```bash
git rm TRIVIABOT_COMMANDS.md TRIVIABOT_QUICK_REFERENCE.md TRIVIABOT_DIFFICULTY_FALLBACK.md TRIVIA_IMPORT_SUMMARY.md FIREBASE_SETUP_BACKEND.md
```

- [ ] **Step 7: Verify and commit**

```bash
git add docs/05_operations
git commit -m "docs: write 05_operations section; migrate triviabot + firebase docs"
```

---

## Task 8: Write 06_analytics

**Files:**
- Modify: `docs/06_analytics/01_product_and_usage_analytics.md`, `02_technical_and_operational_metrics.md`
- Source-verify against: `client/src/lib/analytics.ts`, `vite.config.ts` (`VITE_GA4_MEASUREMENT_ID`)

- [ ] **Step 1: Write `01_product_and_usage_analytics.md`** — GA4 setup, the `VITE_GA4_MEASUREMENT_ID` env var (placeholder, not the literal ID), tracked page views/events, deferred-analytics loading.
- [ ] **Step 2: Write `02_technical_and_operational_metrics.md`** — operational signals to watch: error logs, rate-limit hits, WebSocket connection counts, DB latency.
- [ ] **Step 3: Verify and commit**

```bash
git add docs/06_analytics
git commit -m "docs: write 06_analytics section"
```

---

## Task 9: Write 07_business_process

**Files:**
- Modify: `docs/07_business_process/01_moderation_workflow.md`, `02_user_and_admin_management.md`
- Migrate from: `ADMIN_SETUP.md` → `02_user_and_admin_management.md`
- Source-verify against: `server/adminRoutes.ts`, `server/adminAuth.ts`, `scripts/createAdmin.ts`, `client/src/components/admin/`

- [ ] **Step 1: Write `01_moderation_workflow.md`** — report lifecycle (user/post report → pending → admin review → ban/dismiss), the admin queues, and the `adminActionLogs` audit trail.
- [ ] **Step 2: Write `02_user_and_admin_management.md`** — creating admins (`scripts/createAdmin.ts`), roles (super_admin vs moderator), the obscured admin route path, account lockout, forced password change. Fold accurate setup steps from `ADMIN_SETUP.md`.

- [ ] **Step 3: Delete migrated root file**

```bash
git rm ADMIN_SETUP.md
```

- [ ] **Step 4: Verify and commit**

```bash
git add docs/07_business_process
git commit -m "docs: write 07_business_process section; migrate ADMIN_SETUP"
```

---

## Task 10: Write 08_security

**Files:**
- Modify: `docs/08_security/01_security_baseline.md`, `02_secrets_and_access_management.md`, `03_authentication_and_authorization.md`, `04_privacy_and_gdpr.md`
- Migrate from: `SECURITY.md` → `01_security_baseline.md`; `CSRF_INTEGRATION_GUIDE.md` → `03_authentication_and_authorization.md`. Also fold still-true content from `SECURITY_FIXES.md`, `SECURITY_REMEDIATION.md`, `SECURITY_AUDIT_FINAL.md` then delete those as redundant drafts.
- Source-verify against: `server/security.ts`, `server/passwordUtils.ts`, `server/adminAuth.ts`, `server/ipPseudonymization.ts`, `server/index.ts` (Helmet/CSP)

- [ ] **Step 1: Write `01_security_baseline.md`** — overview of controls: Helmet/CSP, rate limiting tiers, input validation (Zod + sanitizers), CSRF, session security. Fold the accurate substance of `SECURITY.md` and the three security drafts; drop anything the code no longer does.
- [ ] **Step 2: Write `02_secrets_and_access_management.md`** — env-var secrets, `.env` never committed, `SESSION_SECRET` requirements, rotation, where each secret is used. Placeholders only.
- [ ] **Step 3: Write `03_authentication_and_authorization.md`** — the four auth modes (anonymous session, email/password via bcrypt, magic link, admin), httpOnly cookies, and CSRF token flow (folded from `CSRF_INTEGRATION_GUIDE.md`: `GET /api/csrf-token`, `X-CSRF-Token` header, `timingSafeEqual`).
- [ ] **Step 4: Write `04_privacy_and_gdpr.md`** — IP pseudonymization (SHA-256), coordinate rounding, the production logging policy (no PII; boolean flags only), data exposure rules (`sanitizeUserData`).

- [ ] **Step 5: Delete migrated + redundant root files**

```bash
git rm SECURITY.md CSRF_INTEGRATION_GUIDE.md SECURITY_FIXES.md SECURITY_REMEDIATION.md SECURITY_AUDIT_FINAL.md
```

- [ ] **Step 6: Verify and commit**

```bash
git add docs/08_security
git commit -m "docs: write 08_security section; migrate + consolidate security docs"
```

---

## Task 11: Write 09_troubleshooting

**Files:**
- Modify: `docs/09_troubleshooting/01_common_issues.md`, `02_recovery_checklist.md`
- Source-verify against: `server/index.ts`, `server/db.ts`, `scripts/ensure-trivia-questions.ts`, common env misconfig

- [ ] **Step 1: Write `01_common_issues.md`** — symptom → cause → fix table: DB connection failures, missing env vars, CORS/origin rejections, WebSocket won't connect (cookie/origin), trivia questions missing (run `ensure:trivia`), HTTPS redirect loop behind proxy.
- [ ] **Step 2: Write `02_recovery_checklist.md`** — ordered checklist to restore service after an outage.
- [ ] **Step 3: Verify and commit**

```bash
git add docs/09_troubleshooting
git commit -m "docs: write 09_troubleshooting section"
```

---

## Task 12: Write 10_governance

**Files:**
- Modify: `docs/10_governance/01_documentation_ownership.md`, `02_documentation_update_process.md`, `03_glossary.md`, `04_terms_of_service.md`
- Migrate from: `TOS.md` (+ consolidate best of `APP_tos.md`, `APP_tos_REVISED.md`, `TOS_ANALYSIS.md`, `TOS_REVISION_SUMMARY.md`) → `04_terms_of_service.md`
- Source-verify against: `client/src/pages/terms.tsx`

- [ ] **Step 1: Write `01_documentation_ownership.md`** — who owns the knowledge base, how to propose changes.
- [ ] **Step 2: Write `02_documentation_update_process.md`** — the docs-as-code rule: update docs in the same PR as code; keep `main.md` current; no secrets.
- [ ] **Step 3: Write `03_glossary.md`** — domain terms: anonymous session, magic link, match score, local vs global feed, TriviaBot, SupportBot, moderation queue, pseudonymized IP.
- [ ] **Step 4: Write `04_terms_of_service.md`** — the canonical TOS. Read `TOS.md` and the four TOS-related drafts; produce one consolidated, current TOS. Cross-check against `client/src/pages/terms.tsx` so the doc matches what users actually see.

- [ ] **Step 5: Delete migrated + redundant root files**

```bash
git rm TOS.md APP_tos.md APP_tos_REVISED.md TOS_ANALYSIS.md TOS_REVISION_SUMMARY.md
```

- [ ] **Step 6: Verify and commit**

```bash
git add docs/10_governance
git commit -m "docs: write 10_governance section; consolidate TOS"
```

---

## Task 13: Delete remaining throwaway files

**Files:**
- Delete: test reports, shell test scripts, junk files (these have no content worth migrating).

- [ ] **Step 1: Confirm each file is throwaway**

Run (review output before deleting):
```bash
cd /path/to/GeoWhisper
ls -la SESSION_SUMMARY.md FUNCTIONAL_TEST_REPORT.md INTEGRATION_TEST_REPORT.md \
  TEST_SUMMARY.md SUPPORTBOT_TEST_REPORT.md functional-test-report.sh \
  integration-deep-dive.sh test-suite.sh test-supportbot.sh test-supportbot-db.sh \
  test-supportbot-active-users.sh test-ga4.html .DS_Store .Rhistory
```

- [ ] **Step 2: Delete tracked throwaway files via git**

```bash
git rm SESSION_SUMMARY.md FUNCTIONAL_TEST_REPORT.md INTEGRATION_TEST_REPORT.md \
  TEST_SUMMARY.md SUPPORTBOT_TEST_REPORT.md functional-test-report.sh \
  integration-deep-dive.sh test-suite.sh test-supportbot.sh test-supportbot-db.sh \
  test-supportbot-active-users.sh test-ga4.html
```

- [ ] **Step 3: Delete untracked junk files (not in git)**

```bash
rm -f .DS_Store .Rhistory
```

- [ ] **Step 4: Add `.DS_Store` and `.Rhistory` to `.gitignore` if absent**

Check `.gitignore`; append `.DS_Store` and `.Rhistory` if not already present so they don't reappear.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: remove throwaway test reports, scripts, and junk files"
```

---

## Task 14: Final verification

**Files:** none (verification only)

- [ ] **Step 1: Tree completeness — 41 content files + main.md**

Run:
```bash
find docs -name '*.md' -not -path 'docs/superpowers/*' | sort | wc -l
```
Expected: `42`.

- [ ] **Step 2: No placeholder/empty docs left**

Run (finds files that are still just a title or shorter):
```bash
find docs -name '*.md' -not -path 'docs/superpowers/*' -exec sh -c 'wc -l < "$1" | awk -v f="$1" "{ if (\$1 < 5) print f }"' _ {} \;
```
Expected: no output (every doc has real content).

- [ ] **Step 3: No secrets leaked into docs**

Run:
```bash
grep -rEi 'postgres(ql)?://[^<]|SESSION_SECRET=[A-Za-z0-9]|-----BEGIN|AIza[0-9A-Za-z_-]{30}' docs/ || echo "clean"
```
Expected: `clean` (only placeholder `<...>` forms should appear).

- [ ] **Step 4: Broken relative-link check**

Run this checker (resolves every relative `.md` link in docs and reports missing targets):
```bash
cd /path/to/GeoWhisper
missing=0
while IFS= read -r f; do
  dir=$(dirname "$f")
  grep -oE '\]\(\.[^)]+\.md\)' "$f" | sed -E 's/^\]\(//; s/\)$//' | while read -r link; do
    target=$(cd "$dir" && cd "$(dirname "$link")" 2>/dev/null && echo "$(pwd)/$(basename "$link")")
    [ -f "$target" ] || echo "BROKEN: $f -> $link"
  done
done < <(find docs -name '*.md')
echo "link check done"
```
Expected: only `link check done`, no `BROKEN:` lines.

- [ ] **Step 5: Root is clean — all migrated/throwaway files gone**

Run:
```bash
ls ACTION_PLAN.md ADMIN_SETUP.md APP_tos.md APP_tos_REVISED.md CSRF_INTEGRATION_GUIDE.md \
  DEPLOYMENT_SUMMARY.md DESIGN_SYSTEM.md ENABLE_POSTGIS.md FIREBASE_SETUP_BACKEND.md \
  FUNCTIONAL_TEST_REPORT.md INTEGRATION_TEST_REPORT.md PRODUCTION_DEPLOYMENT.md \
  QUICK_START.md SECURITY.md SECURITY_AUDIT_FINAL.md SECURITY_FIXES.md SECURITY_REMEDIATION.md \
  SESSION_SUMMARY.md SUPPORTBOT_TEST_REPORT.md TEST_SUMMARY.md TOS.md TOS_ANALYSIS.md \
  TOS_REVISION_SUMMARY.md TRIVIABOT_COMMANDS.md TRIVIABOT_DIFFICULTY_FALLBACK.md \
  TRIVIABOT_QUICK_REFERENCE.md TRIVIA_IMPORT_SUMMARY.md test-ga4.html 2>&1 | grep -c 'No such file'
```
Expected: `28` (every listed file is gone).

- [ ] **Step 6: Final commit if any verification fixes were made**

```bash
git add -A
git commit -m "docs: final verification fixes for knowledge base" || echo "nothing to commit"
```

---

## Notes on execution order

- Tasks 2–12 each write one section **and** delete the root files that section absorbs, except where a root file feeds two sections — those deletions are deferred to the later consumer (called out inline): `FIREBASE_SETUP_BACKEND.md` deletes in Task 7; `PRODUCTION_DEPLOYMENT.md`/`DEPLOYMENT_SUMMARY.md` delete in Task 5.
- Sections are independent and may be written in parallel by separate agents; the deletions are the only ordering constraint, so run the link/secret/tree verification (Task 14) only after all content tasks complete.
- Every task ends with a commit, keeping the history bisectable.
