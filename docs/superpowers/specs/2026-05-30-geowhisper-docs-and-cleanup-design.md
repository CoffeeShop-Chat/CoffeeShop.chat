# GeoWhisper Knowledge Base + Root Cleanup — Design

**Date:** 2026-05-30
**Status:** Approved design, pending implementation plan

## Purpose

Two linked goals:

1. **Build a GeoWhisper knowledge base** under `docs/`, modeled on the
   `BDOpenData/docs` knowledge base: a numbered, docs-as-code handbook with a
   top-level `main.md` table of contents and "Start Here" reading paths.
2. **Clean up the project root**, which currently holds ~35 loose files — a mix
   of genuinely useful docs and throwaway session/test artifacts. Useful content
   is migrated into `docs/`; throwaway content is deleted.

## Decisions (locked)

- **Doc depth:** Fully written, researched content in every section — accurate
  to the codebase, not stubs.
- **Source of truth:** The **codebase** is authoritative. Existing root `.md`
  files are supporting context only and must be verified against code before
  their claims are carried into the new docs.
- **Cleanup:** Migrate useful content into `docs/`, then **delete** the legacy
  root files in the same pass (no `_archive/` staging). Delete throwaway
  artifacts outright.
- **Design system:** `DESIGN_SYSTEM.md` content folds into
  `01_development/04_frontend.md` as a subsection (no new top-level section).
- **Style:** Mirror BDOpenData's conventions — numbered `00→10` folders,
  sequentially numbered files, `main.md` as TOC, no secrets in git (use
  placeholders like `<DATABASE_URL>`), update docs in the same PR as code changes.

## Project context (what the docs describe)

GeoWhisper is a location-based anonymous chat application (MVP). Stack:

- **Web frontend:** React 18 + Vite + TypeScript, Radix UI / shadcn, Tailwind,
  TanStack Query, Wouter routing, three contexts (User, WebSocket, Theme).
- **Backend:** Express 4 + TypeScript on Node 20; `routes.ts` (~60 REST
  endpoints) + `adminRoutes.ts` (admin endpoints); `storage.ts` Drizzle data
  layer; WebSocket server (`ws`) for real-time chat.
- **Database:** PostgreSQL + Drizzle ORM (26 tables in `shared/schema.ts`);
  SQL migrations in `migrations/`; Neon serverless driver.
- **Mobile:** React Native (Expo) app under `mobile/`, sharing types/schema.
- **Bots:** TriviaBot (trivia games) and SupportBot (FAQ/bug/feature intake),
  initialized and seeded server-side.
- **Security:** httpOnly cookie sessions (connect-pg-simple), CSRF tokens,
  multi-tier rate limiting, Zod validation, IP pseudonymization (SHA-256),
  location rounding for privacy, Helmet/CSP, Winston security logging.
- **Admin:** Separate admin auth + moderation panel (reports, bans, post
  moderation, bot queues) with audit logging.
- **Deploy:** Replit Autoscale, custom domain `coffeeshop.chat`; `vite build` +
  `esbuild` server bundle to `dist/`.

## Target structure

```
docs/
├── main.md                          # TOC + Start Here paths + maintenance rules
├── 00_overview/
│   ├── 01_project_summary.md
│   ├── 02_system_architecture.md
│   ├── 03_feature_overview.md
│   └── 04_roadmap.md                # de-noised from ACTION_PLAN.md
├── 01_development/
│   ├── 01_local_setup.md            # from QUICK_START.md + .env
│   ├── 02_repo_structure.md
│   ├── 03_backend.md
│   ├── 04_frontend.md               # includes design system (from DESIGN_SYSTEM.md)
│   ├── 05_mobile_app.md
│   ├── 06_api_and_websocket.md
│   └── 07_development_workflow.md
├── 02_installation/
│   ├── 01_prerequisites_and_environment.md
│   ├── 02_install_and_run.md
│   └── 03_build_and_release_process.md
├── 03_hosting/
│   ├── 01_hosting_overview.md
│   ├── 02_current_hosting.md        # Replit, ecosystem.config.js, deploy.sh
│   ├── 03_domains_ssl_and_networking.md
│   └── 04_future_hosting_and_migration.md
├── 04_database/
│   ├── 01_database_overview.md
│   ├── 02_schema_and_tables.md      # 26 tables grouped by concern
│   ├── 03_migrations_and_seeding.md # migrations/, db:push, trivia/FAQ seed, PostGIS
│   └── 04_backup_restore.md
├── 05_operations/
│   ├── 01_daily_operations.md
│   ├── 02_runbooks.md
│   ├── 03_monitoring_and_logging.md
│   ├── 04_incident_response.md
│   └── 05_bot_operations.md         # TriviaBot/SupportBot init + seed scripts
├── 06_analytics/
│   ├── 01_product_and_usage_analytics.md  # GA4
│   └── 02_technical_and_operational_metrics.md
├── 07_business_process/
│   ├── 01_moderation_workflow.md
│   └── 02_user_and_admin_management.md     # from ADMIN_SETUP.md
├── 08_security/
│   ├── 01_security_baseline.md      # from SECURITY.md
│   ├── 02_secrets_and_access_management.md
│   ├── 03_authentication_and_authorization.md
│   └── 04_privacy_and_gdpr.md
├── 09_troubleshooting/
│   ├── 01_common_issues.md
│   └── 02_recovery_checklist.md
├── 10_governance/
│   ├── 01_documentation_ownership.md
│   ├── 02_documentation_update_process.md
│   ├── 03_glossary.md
│   └── 04_terms_of_service.md       # canonical, single source
└── superpowers/
    ├── specs/                        # design docs (this file lives here)
    └── plans/                        # implementation plans
```

**41 content files** across 11 numbered sections, plus `main.md` and the
`superpowers/` working area.

## Root cleanup plan

### Delete (throwaway: test/session artifacts, junk, redundant drafts)

- `SESSION_SUMMARY.md`
- `FUNCTIONAL_TEST_REPORT.md`, `INTEGRATION_TEST_REPORT.md`, `TEST_SUMMARY.md`,
  `SUPPORTBOT_TEST_REPORT.md`
- `functional-test-report.sh`, `integration-deep-dive.sh`, `test-suite.sh`,
  `test-supportbot.sh`, `test-supportbot-db.sh`,
  `test-supportbot-active-users.sh`, `test-ga4.html`
- `.DS_Store`, `.Rhistory`
- Redundant TOS drafts: `APP_tos.md`, `APP_tos_REVISED.md`, `TOS_ANALYSIS.md`,
  `TOS_REVISION_SUMMARY.md` (best content consolidated into
  `10_governance/04_terms_of_service.md`)
- Redundant security drafts: `SECURITY_FIXES.md`, `SECURITY_REMEDIATION.md`,
  `SECURITY_AUDIT_FINAL.md` (real, still-true content folded into `08_security/*`)

### Migrate into docs, then delete from root

| Root file | Destination |
| --- | --- |
| `QUICK_START.md` | `01_development/01_local_setup.md` |
| `ADMIN_SETUP.md` | `07_business_process/02_user_and_admin_management.md` |
| `DESIGN_SYSTEM.md` | `01_development/04_frontend.md` (subsection) |
| `PRODUCTION_DEPLOYMENT.md`, `DEPLOYMENT_SUMMARY.md` | `02_installation/03_build_and_release_process.md`, `03_hosting/02_current_hosting.md` |
| `ENABLE_POSTGIS.md` | `04_database/03_migrations_and_seeding.md` |
| `FIREBASE_SETUP_BACKEND.md` | `01_development/05_mobile_app.md` + `05_operations/03_monitoring_and_logging.md` (push) |
| `CSRF_INTEGRATION_GUIDE.md` | `08_security/03_authentication_and_authorization.md` |
| `SECURITY.md` | `08_security/01_security_baseline.md` |
| `ACTION_PLAN.md` | `00_overview/04_roadmap.md` (de-noised) |
| `TOS.md` | `10_governance/04_terms_of_service.md` |
| `TRIVIABOT_COMMANDS.md`, `TRIVIABOT_QUICK_REFERENCE.md`, `TRIVIABOT_DIFFICULTY_FALLBACK.md`, `TRIVIA_IMPORT_SUMMARY.md` | `05_operations/05_bot_operations.md` |

### Keep in root (standard project files, not docs)

`replit.md`, `package.json`, `package-lock.json`, `tsconfig.json`,
`vite.config.ts`, `tailwind.config.ts`, `postcss.config.js`,
`drizzle.config.ts`, `components.json`, `.env.example`,
`.env.production.example`, `.gitignore`, `.replit`, `deploy.sh`,
`ecosystem.config.js`, `setup-production-env.sh`.

> Note: `.env` (real secrets) stays untouched and uncommitted. No secret values
> enter any doc — placeholders only.

## Writing conventions

- Each file opens with an `# H1` title matching its TOC entry.
- Cross-link related docs with relative paths, as BDOpenData does.
- Reference real file paths (e.g. `server/routes.ts`, `shared/schema.ts`) so
  docs stay grounded and verifiable.
- No secrets, tokens, or production connection strings — placeholders only.
- `main.md` carries the full TOC, three "Start Here" paths (new web developer /
  mobile developer / operator), and the maintenance rules.

## Out of scope

- No code changes to the application itself.
- No rewriting of `replit.md` (kept as-is; it predates this knowledge base).
- No new tests or test scripts (the old shell test scripts are deleted, not
  replaced).

## Implementation approach

1. Scaffold the full `docs/` tree with `main.md` + 41 files.
2. Write each section from code-verified facts, folding in migrated content.
3. Delete migrated + throwaway root files in the same pass.
4. Verify: tree matches spec, no broken internal links, no secrets, root is clean.
