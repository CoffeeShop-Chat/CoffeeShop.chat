# Roadmap

This roadmap is derived from `ACTION_PLAN.md` (generated 2025-11-25, quality score 8.2/10, target 9.5/10). Items that the code already clearly implements are noted as Done. All others are Planned or Proposed.

---

## Status Key

| Symbol | Meaning |
|--------|---------|
| Done | Confirmed in current codebase |
| Planned | Actionable, well-defined, no blocking dependency |
| Proposed | Identified as valuable but may require design work or external decision |

---

## Security and Compliance

| Item | Status | Notes |
|------|--------|-------|
| IP pseudonymization middleware (GDPR) | Done | `server/ipPseudonymization.ts` SHA-256 hashes client IPs before logging |
| CSP with per-request nonce | Done | generates `crypto.randomBytes(16)` nonce per request; injected into `index.html` via `node-html-parser` |
| CSP `unsafe-inline` production hardening | Planned | Tightening the production CSP to drop `unsafe-inline` was deferred from the Tier-1 remediation |
| All critical/high dependency CVEs cleared | Done | Including the drizzle-orm SQL-injection fix; `npm audit --audit-level=high` is enforced in CI |
| Password-reset session invalidation | Done | A successful password reset invalidates the user's existing sessions |
| Admin second sign-in step (TOTP) | Done (2026-12-10) | Required for every admin: authenticator-app code or single-use backup code after the password; secrets encrypted with `ADMIN_TWO_STEP_KEY`; Security dialog; `scripts/resetAdminTwoStep.ts`. Also fixed: the panel's Logout sent no CSRF token, so it never ended the session. Design: `docs/superpowers/specs/2026-12-10-admin-two-step-signin-design.md` |
| `sanitizeText` input hardening | Done | Hardened input sanitization in `server/security.ts` |
| HSTS (1-year max-age, includeSubDomains, preload) | Done | Configured in `helmet()` call in `server/index.ts` |
| CSRF protection | Done | `csrfProtection` and `generateCsrfToken` in `server/security.ts`; tokens persisted in `csrfTokens` table |
| Rate limiting (API, login, registration, messages, posts, reports, ratings, password reset) | Done | Individual limiters in `server/security.ts` applied per route |
| Per-IP rate limiting on the CSRF-token endpoint | Planned | Currently no dedicated limiter on `GET /api/csrf-token`; add `csrfRateLimiter` (20 req / 15 min) |
| WebSocket per-IP and per-user connection rate limiting | Planned | `server/routes.ts` validates origin and authenticates sessions but does not yet enforce a connection-count cap |
| Fix username enumeration timing attack on login | Planned | Login should always call `bcrypt.compare` even for non-existent users to equalize response time |
| Remove location coordinates from server log output | Planned | Audit `server/storage.ts` and `server/routes.ts` for `console.log` statements that emit raw `latitude`/`longitude` values; guard behind `NODE_ENV !== 'production'` |
| Strip production `console.log` statements from client bundle | Planned | Configure Vite's `esbuild.drop: ['console', 'debugger']` for production builds in `vite.config.ts` |

---

## Content Moderation

The service is for adults (18+) only. Signup requires self-attestation. Clear current age disclosures below 18 pause account access pending review. See [Content Moderation](../08_security/05_content_moderation.md) and [Moderation Workflow](../07_business_process/01_moderation_workflow.md).

### Layer 1 — Human-Review Loop ("Plan A", Done — shipped 2026-07-04, PR #68)

| Item | Status | Notes |
|------|--------|-------|
| Conversation reports + evidence snapshots | Done | `user_reports.context_type`; `contextType: 'conversation'` captures a server-read, FK-less `report_evidence` snapshot (last 20 messages) that survives message/account deletion; 90-day purge sweep (`storage.purgeExpiredReportEvidence`) |
| Enforcement ladder (warn / restrict / ban) | Done | `moderation_actions` history table; restrict = 72h no-DMs-to-strangers (`canSendUnderRestriction`); ban routes through transactional `banUserWithHistory` and force-closes the live WebSocket (`disconnectUser`, close 1008). Invariant: bans are always human — automation may only insert `restrict` |
| SupportBot moderation notices | Done | `server/moderationNotices.ts` DMs the user on warn/restrict; reuses the existing bot-message path; best-effort |
| Admin evidence viewer + 4-action queue | Done | `GET /api/admin/reports/:id/evidence` (audit-logged) + inline transcript viewer; `PATCH /api/admin/reports/:id/action` accepts `dismiss`/`warn_user`/`restrict_user`/`ban_user` |
| Self-healing schema migration | Done | `server/migrations/addModerationSchema.ts` provisions the tables/column at startup where `db:push` can't apply cleanly on a populated DB |

### Context and moderator tools (implemented locally, 2026-12-20)

- Phase 2 adds reply-only inboxes and private chat check-ins on web and mobile.
- The unified queue ranks pending user, post and automatic reports. Moderators can open the oldest case directly. Super admins can pause individual features.
- English, Bengali and Banglish rules cover a limited set of directed phrases and threats. Urgent alerts and the daily summary require a staff email address.
- [Optional observation](../06_analytics/03_moderation_observation.md) compares labels on closed cases with a local model. It is disabled by default. A synthetic local trial found false alarms and missed age disclosures. The [offline review forms](../06_analytics/04_independent_moderation_review.md) are ready for independent human judgments.
- AI summaries of existing evidence require a separately configured local model. The separate local age and child-safety checks can pause account access. A permanent ban requires a moderator.
- [Phase 17](../06_analytics/06_bangla_evaluation.md#phase-17--conversation-context) tests changes in consent, sarcasm, short age replies and quoted speech offline. Independent human review of the blind cases is still pending.

See [the moderation workflow](../07_business_process/01_moderation_workflow.md) for operating limits.

### Layer 2 — Proactive moderation

The earlier provider-based plan remains unimplemented. The [local DM pilot](../06_analytics/05_moderation_pilot.md) samples saved messages under explicit approval.

| Item | Status | Notes |
|------|--------|-------|
| [Bengali and Banglish evaluation](../06_analytics/06_bangla_evaluation.md) | Offline trials | Spelling checks, multilingual conversations, independent review packets and paired model comparisons. Human validation pending. |
| Context review pilot | Implemented locally, off by default | Limited text DM sampling, human decisions, random checks and versioned feedback. |
| Content scanning seam (`moderationFlags`) | Planned | Async scan of message/post content; severity thresholds; per the "automation may only ever `restrict`" invariant (needs a runtime guard) |
| Age and child-safety holds | Implemented locally | Deterministic rules and moderator resolution. No automated permanent bans. |
| Moderation queue and daily digest | Implemented | Uses the existing report tables. Email is opt-in. |
| Moderation accuracy and incident rehearsal | Tested locally | [Results and limitations](../08_security/06_moderation_readiness.md) include multilingual cases, carrier traffic, feature pauses and age-context gaps. Live mail delivery still needs verification. |

---

## Performance

| Item | Status | Notes |
|------|--------|-------|
| Gzip/brotli compression | Done | `compression()` middleware at level 6 in `server/index.ts` |
| Static asset cache headers (hashed JS/CSS/fonts immutable, images 30 days) | Done | `cacheControlFor()` in `server/staticServing.ts`, applied only to a file being served. Fixed 2026-12-26: the old rule in `server/index.ts` did not recognise Vite's base64url hashes, so the main script and style were never cached |
| Enable PostGIS on production database | Planned | `ST_DWithin` queries fail silently without the extension; run `db/migrations/enable_postgis.sql` against the production Neon instance |
| Add database indexes for performance | Planned | Migration file `migrations/0001_add_performance_indexes.sql` exists; verify it has been applied in production (conversations, messages, posts, users, ratings tables all have open index recommendations in `ACTION_PLAN.md`) |
| Pagination on `GET /api/users/active` | Done | `page`/`limit` on the server; "Load more" on web and in the app |
| Discovery variety | Done | Daily rotation, widening in quiet areas, distance ranges. Spec: `docs/superpowers/specs/2026-12-25-discovery-variety-design.md` |
| Pagination on `GET /api/conversations` | Planned | Loading all conversations in one response degrades with large history; add cursor or offset pagination |
| Optimize `getUsersWithinRadius` N+1 query | Planned | `server/storage.ts` currently fetches or creates a conversation row per user in a loop; replace with a single `LEFT JOIN` + batch-insert for missing conversations |
| Add database transactions to user registration | Planned | `server/routes.ts` user-creation flow (insert user → insert interests → create welcome conversation) should be wrapped in a `db.transaction()` call to prevent partial records on failure |
| Reduce JavaScript bundle size below 1 MB | Done | 2026-12-29: the first script every visitor downloads went from 1.06 MB to 0.41 MB (311 KB to 132 KB gzipped). The admin pages (333 KB of app code, used by a handful of people) and the policy pages (which bring the 158 KB Markdown library) are loaded on demand in `client/src/App.tsx` through `lazyWithReload`. Measured from the build's source map; in a browser the landing page downloads 168 KB of scripts instead of 321 KB. Pinned by `tests/unit/appCodeSplit.test.ts`. The largest remaining parts are `react-dom` (132 KB) and `zod` (69 KB). |

---

## Developer Experience

| Item | Status | Notes |
|------|--------|-------|
| Per-request ID tracking in logs | Done | `X-Request-Id` correlation header is set and threaded through logs for request correlation |
| Automated test suite | Done | Vitest + supertest suite (~23 tests under `tests/`, against a `geowhisper_test` DB); run with `npm test` |
| CI gate on every PR | Done | `.github/workflows/ci.yml`: typecheck + ESLint + build + `npm audit --audit-level=high` + tests |
| Root ESLint | Done | `npm run lint` added at the repo root |
| Reproducible/containerized environment | Done | Dockerfile + docker-compose (app + Postgres + migrate); `docker compose up` brings up the full stack |
| Off-Replit hosting | Done | `.replit` config and `@replit/*` Vite plugins removed; pre-launch production host = Hetzner CX22 VPS (`docker-compose.prod.yml`); see `docs/03_hosting/06_hetzner_deployment.md` |
| `createApp()` factory split | Done | `server/app.ts` builds the Express app (mountable by tests); `server/index.ts` is a thin bootstrap |
| Wider test coverage | Planned | Current suite is a baseline (~23 tests); broaden coverage across routes, storage, and the WebSocket layer |
| Remove dead `sessionToken` localStorage references | Planned | The app uses httpOnly cookies; grep `client/src/` for `localStorage.*session` and remove any stale references |
| Remove verbose debug logging from production paths | Planned | `server/routes.ts` lines referenced in `ACTION_PLAN.md` (user creation, local-posts retrieval) should be guarded with `NODE_ENV !== 'production'` checks |

---

## Features (Proposed)

The following items are mentioned in project documentation or inferred from open schema capabilities but are not implemented in the current code:

| Item | Status | Notes |
|------|--------|-------|
| Web push notifications | Done | FCM via Firebase Admin + service worker (`client/public/firebase-messaging-sw.js`); opt-in via Settings; `POST /api/notifications/register` now accepts `platform: 'web'`; `POST /api/notifications/unregister` for opt-out/logout. Requires 7 `VITE_FIREBASE_*` build-time vars (OFF unless all set). |
| Conversation favorites in UI | Proposed | `userFavorites` table is defined in `shared/schema.ts` and insert schema exists; UI surfacing is partial |
| Admin trivia question management | Proposed | `triviaQuestions` table and import scripts exist; no admin UI for CRUD on questions |
| Feature-request voting UI | Proposed | `supportFeatureRequests.votes` column exists; no upvote endpoint or UI |
| Export/delete personal data (GDPR right-to-erasure) | Done | Self-serve data export at `GET /api/users/me/export` and account erasure at `DELETE /api/users/me` |
| Standalone Privacy Policy page | Done | Served at `/privacy` |
| Post likes | Done (mobile + backend) | Shipped 2026-07-15. `post_likes` table (`UNIQUE(post_id, user_id)`) + `posts.like_count` cache; idempotent `POST`/`DELETE /api/posts/:id/like`; `likeCount`/`likedByMe` on every post payload; author notified on a like (fail-soft, fire-and-forget, never on unlike/self-like). Anonymous sessions can like. The mobile heart (Feed + Post Details) — which had been calling a route that never existed — is now wired to it, optimistic with rollback. **The web feed deliberately gets no like button** (founder decision: backend + mobile only for now); the API is ready whenever the web UI is wanted. No "who liked this" list is exposed — liker identities are never sent, which would run against the app's anonymity posture, and the **author's push is anonymous too** ("Someone liked your post", no username in the body or the data payload) so the list cannot be rebuilt from notification history. |
| Post location snapshot (feeds route on the post, not the author) | Done (web + mobile + backend) | Shipped 2026-07-15. Each post snapshots the author's `latitude`/`longitude`/`city`/`country` once at creation; `/api/posts/local` + `/api/posts/global` route on the **post's** snapshot, so changing your location never moves your existing posts. One-shot `backfillPostLocationSnapshot` migration (`app_migrations`-gated) backfills existing posts and cleans up the legacy `(0,0)` "Null Island" sentinel. Profile location is now a three-state chooser (GPS / City / Anywhere) via `PATCH /api/users/me` on **both** platforms — this replaced web's old Null-Island "Location Sharing" toggle, which wrote `{lat:0,lng:0}` for OFF and could never make a web user truly global. `sanitizePostData` strips all four snapshot fields (no post payload carries location). Follow-up: retire the now-unused `POST /api/users/location` route once nothing calls it. |

---

## Trivia Duels

### Phase 1 — Async 1v1 Duels (Done — shipped 2026-05-31)

| Item | Status | Notes |
|------|--------|-------|
| Async 1v1 duel flow (challenge + async answer) | Done | `server/duelEngine.ts` orchestrates duel lifecycle; `server/duelRoutes.ts` exposes REST + `server/duelWebSocket.ts` handles WS |
| Glicko-2 rating system | Done | `server/glickoRating.ts`; per-user stats in `user_game_stats` table |
| Speed-weighted scoring + anti-cheat timing | Done | Server-timestamped question reveal in `duel_answers.server_revealed_at`; scoring in `server/duelScoring.ts` |
| Human-first matchmaking with bot fallback | Done | `server/duelMatchmaking.ts`; rating-neutral DuelBot in `server/initializeDuelBot.ts` |
| Web UI (duels hub + in-progress duel) | Done | `client/src/pages/duels.tsx` + `client/src/lib/duelApi.ts`; the hub's list is two sections since 2026-12-26, "In play" (your turn first) and "Finished" (five newest, then "Show all N"), split by `client/src/lib/duelSections.ts` |
| Mobile UI (duels hub + duel screen) | Done | `mobile/src/screens/main/DuelsHubScreen.tsx` + `mobile/src/screens/main/DuelScreen.tsx` (incl. Expired no-contest + SaveRank registration prompt, at web parity); the hub's list has the same two sections (`mobile/src/utils/duelSections.ts`, mirror of the web file) and keeps "Play DuelBot" above a non-empty list |
| Contextual challenge entry (mobile) | Done | "Challenge to a duel" action in `mobile/src/components/UserActionsMenu.tsx` → `duelApi.create({opponentId})` + cross-tab nav into the Duels stack (`ActiveUsersScreen`) |
| Offline push nudges (your turn / duel complete) | Done | FCM push via `server/notificationService.ts` when target player is offline |

### Phase 2 — Leaderboards, Leagues, Daily Challenge (Planned)

| Item | Status | Notes |
|------|--------|-------|
| Adaptive geo leaderboards (city / country / global) | Planned | Aggregate `user_game_stats` by location; surface in web + mobile |
| Leagues / seasons with promotion/relegation | Planned | Weekly or monthly seasons with tier brackets |
| Daily challenge duel | Planned | Same question set for all players in a rolling 24-hour window |
| Rivalry tracking (frequent opponents) | Planned | Detect recurring opponent pairs; surface H2H record in UI |

### Phase 3 — Live Group Rooms (Planned)

| Item | Status | Notes |
|------|--------|-------|
| Live real-time group trivia rooms | Planned | Multi-player synchronous trivia over WebSocket; requires room management layer |

---

### Trivia pool quality (2026-12-11)

| Item | Status | Notes |
|------|--------|-------|
| 1% QC of production + clean-up | Done | 12,053 → 9,518 servable: 661 imports re-filed, 111 misfits and 14 wrong answers off, 2,411 reworded copies off. See `docs/05_operations/05_bot_operations.md` |
| Stop the causes | Done | Reworded-copy check on every import path; importer category tables fixed; complete HTML decoder |
| Refill Philosophy medium/hard | Done (2026-12-11) | 273 new questions (Sonnet writes, Opus checks), generated against a local mirror of production and reviewed by hand: 21 repeats and a first, too specialist hard batch removed. Philosophy now 168 / 183 / 145 |
| Rewrite easy questions with joke wrong answers | Done (2026-12-16) | 652 of 4,305 easy questions flagged (Sonnet), rewritten (Opus) and checked (a second Opus pass): 499 rewritten, 33 already repeats, 11 flawed questions off. Old answers kept in `meta.previousWrongAnswers` |
| Repeats with differently worded answers | Done (2026-12-16) | Copy check now matches answers by words ("Legs" = "Legs (quadriceps and glutes)"); 463 repeats confirmed by Opus and switched off (`meta.qc='2026-12-16'`) |
| Medium Philosophy too academic | Done (2026-12-16) | 183 screened by Opus: 53 kept, 14 to easy, 66 to hard, 50 off; 130 new questions written with the audience guidance (114 medium + 10 hard live, 6 pending). Philosophy now 175 / 167 / 221. Prompts now state each difficulty's audience (`DIFFICULTY_AUDIENCE`) |
| `trivia_questions.last_served_at` | Done (2026-12-16) | Stamped by `storage.recordQuestionSeen` whenever a TriviaBot round or a duel serves the question |
| Claude only for AI trivia | Done (2026-12-16) | `claude-dual` is the default topology in the generator and every fill script; triage uses two Claude models. Codex topologies stay opt-in |

## Trivia Badges

### Engineering (Done — shipped 2026-07-06)

Per-category titles (e.g. "Tech Genius") earned by skill + regular play in human trivia duels. **Visuals are placeholder pending a Claude Design pass** — see `docs/design/2026-07-06-trivia-badges-design-prompt.md`.

| Item | Status | Notes |
|------|--------|-------|
| `user_category_stats` aggregates | Done | `shared/schema.ts`; written on human-duel settlement/expiry only (bot duels never count); self-healing table creation + historical backfill in `server/migrations/backfillCategoryStats.ts` |
| Read-time badge derivation | Done | `server/badges.ts#computeBadges` — no stored badge state; registered-only; thresholds env-overridable via `BADGE_MIN_ANSWERS`/`BADGE_MIN_ACCURACY`/`BADGE_ACTIVE_WINDOW_DAYS` (defaults 100 / 80% / 30 days); fail-soft batch lookup (`getBadgesForUsers`) never 500s discovery/friends/profile |
| `BADGE_NAMES` display map | Done | `shared/constants.ts`; API always carries the `interest` key, never the display title |
| Discovery badge-first sort | Replaced | Since 2026-12-25 a badge moves a person up inside their match group only |
| `GET /api/me/badges` progress endpoint | Done | Own per-category progress (`answerCount`/`accuracy`/`state`) regardless of registration, plus a client-side "register to display" hint |
| Badge fields on public/friend payloads | Done | `primaryBadge`/`badgeCount` (+ full `badges` array on `GET /api/users/:id`) — see `docs/01_development/06_api_and_websocket.md` → "Trivia Badges" |
| Web UI (placeholder styling) | Done | `client/src/components/badges/BadgeChip.tsx` + `BadgeProgress.tsx`, mounted in `ActiveUsersTab`, `ChatWindow`, `user-action-dialog`, `ProfileTab` |
| Mobile UI (placeholder styling) | Done | `mobile/src/components/BadgeChip.tsx` + `BadgeProgress.tsx` + `mobile/src/services/badgesApi.ts`, mounted in `UserCard`, `ProfileScreen` |
| Final visual design | Proposed | Claude Design prompt drafted (`docs/design/2026-07-06-trivia-badges-design-prompt.md`); awaiting a design pass before the placeholder styling is replaced |

---

## Operations and Observability

| Item | Status | Notes |
|------|--------|-------|
| Server error tracking (Sentry) | Done | Env-gated by `SENTRY_DSN`; captures server-side errors |
| Health-check endpoint | Done | `GET /api/health` exposes liveness |
| Off-machine database backups | Done | pg17 `pg_dump` → OneDrive on a daily launchd schedule, with a tested restore |
| Configurable sign-up rate limit | Done | Five attempts per signup cookie per hour and a separate shared IP ceiling of 50 by default (`SIGNUP_LIMIT_PER_HOUR`). See [Security Baseline](../08_security/01_security_baseline.md) §2 |
| Human check at sign-up | Built, off | Cloudflare Turnstile on web, Android and iOS (`server/turnstile.ts`). Waits for the keys and for app releases that carry it |
| Encrypted production backups | Done | `deploy/backup.sh` encrypts each nightly dump with `age` to `BACKUP_AGE_RECIPIENT` before it touches the disk or OneDrive; the private key stays off the server; the script refuses to write a readable dump unless `BACKUP_ALLOW_PLAINTEXT=yes` |
| Backup read-back and missed-backup alert | Done (2026-12-29) | `deploy/backup.sh` fetches the copy it uploaded and compares it byte for byte before pruning; `deploy/backup-check.sh` (second cron line) emails the operator when the last run failed or no complete backup was recorded in the last 24 hours |
| Admin panel address as a server setting | Done | `ADMIN_PANEL_PATH` (default `/admin`); no admin address in the client bundle, `robots.txt` or the repository |
| Client and mobile error tracking | Planned | Sentry is server-side only; browser and React Native error capture not yet wired up |
| Uptime monitoring and alerting | Planned | No external uptime probe or alert routing on the health endpoint yet |
| Dependabot / SBOM | Planned | `npm audit` runs in CI, but automated dependency PRs and a software bill of materials are not set up |
| Immutable audit log + signed certificates | Planned | `adminActionLogs` exists but is not tamper-evident; no signing/cert chain |
| Automated production deploy and rollback | Planned | Pre-launch host is Hetzner CX22 (see `docs/03_hosting/06_hetzner_deployment.md`); deploy/rollback are still manual — no automated pipeline beyond the CI gate |
| Bus-factor / AI-dev governance | Proposed | People/process items: reduce single-maintainer risk and define governance for AI-assisted development |

---

## Known Technical Debt

| Item | Status | Notes |
|------|--------|-------|
| `district` column on `users` table | Done (deprecated) | Marked `// Deprecated - kept for backwards compatibility` in `shared/schema.ts`; safe to drop in a future migration once all clients confirm they do not read it |
| `BANGLADESH_DISTRICTS` export in `shared/schema.ts` | Done (deprecated) | Still exported for backwards compatibility; should be removed once confirmed unused by mobile clients |
| `db/` legacy migration directory | Planned (cleanup) | Contains pre-Drizzle SQL files (e.g., `enable_postgis.sql`); should be consolidated into `migrations/` with a clear README note |

---

## Mobile — Android Closed Beta

| Item | Status | Notes |
|------|--------|-------|
| Android closed-beta release | In progress | Invite-gate code is done (`mobile/src/services/inviteApi.ts`, `mobile/src/screens/auth/InviteScreen.tsx`); version 1.7 (build 9) is prepared for the stores and both developer accounts are approved (2026-12-29). The upload key, the store graphics and the 12-tester/14-day closed test are still pending — see [09 Play Store Release](../01_development/09_play_store_release.md) and [10 Store Submission](../01_development/10_store_submission.md). |

### Mobile/web parity backlog

Findings from the mobile invite-gate implementation's web↔mobile parity audit
(`.superpowers/sdd/rn-analysis.md` §D), logged here for future work — none are blocking the
Android closed beta:

- Mobile `TermsOfServiceScreen` hardcodes a summary ToS in JSX; web fetches the live `/TOS.md`. Mobile ToS drifts from the canonical `client/public/TOS.md` and omits privacy/child-safety links. (`mobile/src/screens/onboarding/TermsOfServiceScreen.tsx:61-123`) **RESOLVED (this change)** — `mobile/src/services/tosApi.ts#fetchTos()` now GETs the same `/TOS.md` the web client renders (via `react-native-markdown-display`), with a byte-identical summary fallback + visible offline notice when the fetch fails, and footer links to `/terms`, `/privacy`, `/child-safety`.
- Mobile signup collects no location; web onboarding has an allow-GPS / pick-a-city / anywhere step. Mobile users can't set discovery location during onboarding. (`client/src/components/onboarding/OnboardingFlow.tsx:245-374`) **RESOLVED (this change)** — new `mobile/src/screens/onboarding/LocationScreen.tsx` reuses `LocationSelector` (GPS / pick-a-city / anywhere) as the final signup step; account creation (and its 409/invite-403/generic error recoveries) moved here from the Terms screen.
- Auth flow order/structure diverges (web invite→terms→location vs mobile Onboarding→Landing→Terms); reconcile if a unified onboarding is desired. **RESOLVED (this change)** — mobile flow is now Onboarding → Invite → Landing → Terms (accept→navigate) → Location → create, matching web's invite→terms→location order.
- Invite-gate **visibility** gap: neither app told a visitor the beta was invite-only until after they'd already engaged — web was the severe case (the landing page collected the full profile — handle, age, gender, interests, 18+ — before ever mounting the invite step; a code-less visitor invested all that effort and hit a wall), mobile the mild one (the welcome screen carried no signal, one tap ahead of `InviteScreen`). **RESOLVED (2026-07-14)** — web: `InviteStep`'s reusable middle is now `InviteCard.tsx`, mounted directly on `LandingPage` in the profile form's place until a code validates (an "INVITE ONLY" eyebrow marks the marketing header the whole time the gate is on); the validated code threads through `home.tsx` into `OnboardingFlow`, which skips its own invite step. Mobile: a shared one-fetch-per-app-run helper (then `inviteApi.requiredCached()`, now `joinApi.policyCached()`) lets the welcome screen (`OnboardingScreen.tsx`) show the same `Eyebrow` "invite only" + a one-line note ahead of `InviteScreen`. Web gate-on is now effectively **on the landing page** (before profile-building), closing the remaining web/mobile inconsistency called out above.
- `docs/main.md:6` mislabels the mobile app as "React Native (Expo)"; it is bare React Native (no Expo). Correct the wording. (Fixed in this same change — see `docs/main.md`.)
- Design-language drift: mobile auth screens use react-native-paper defaults + hardcoded hex colors and generic copy; web uses the Café Quotidien system. Consider a Claude Design pass for mobile auth/onboarding. (prompt drafted: docs/design/2026-07-11-mobile-auth-onboarding-claude-design-prompt.md) **RESOLVED (this change)** — app-wide Café Quotidien theme shipped: `mobile/src/theme/cafeQuotidien.ts` (light+dark MD3 themes from the vendored token sheet `docs/design/2026-07-11-mobile-auth-tokens.md`, `roundness: 3`, three-font `configureFonts` map, typed `useAppTheme()` with custom roles `cremaText`/`warn`/`warnText`/`success`), bundled OFL fonts (`mobile/assets/fonts/`), `Eyebrow`/`WarnCallout` design primitives (`mobile/src/components/ui/`), and a full Café restyle of `LocationSelector` plus all five signup screens (Onboarding, Invite, Landing, Terms, Location) — in these restyled surfaces, no hardcoded hex remains outside the theme module (other screens, e.g. Login/Register/ProfileSetup, still carry legacy hex and await their own pass). Implementation spec: `docs/superpowers/specs/2026-07-11-mobile-cafe-quotidien-theme-design.md`. A founder side-by-side against the design canvas is still pending, with two flagged judgment items open for review: the Terms screen's bottom fade uses `surfaceVariant` (not `background`); Landing mixes `Eyebrow` and plain section headers.
- Local-dev targeting: `mobile/src/services/apiClient.ts` hardcodes port 5000 (server `.env` PORT=5001) and defaults `USE_PRODUCTION_SERVER=true`; document the two edits needed to test against a local server. **RESOLVED (this change)** — `mobile/src/config/devServer.ts` centralizes `USE_PRODUCTION_SERVER` and `DEV_SERVER_PORT` (now `5001`, matching the server `.env`) as the single source consumed by both `apiClient.ts` (which exports `API_BASE_URL`) and `WebSocketContext.tsx`; testing against a local server is a single flip.
- Design-language drift — **main tabs**: the auth/onboarding pass (above) left the five main tabs on Paper defaults + hardcoded hex. **RESOLVED (shipped 2026-07-15)** — a full Café Quotidien pass over Discover, Chats, Feed, Profile and Duels: a custom `mobile/src/components/CafeTabBar.tsx` (crema active tint + top indicator, hairline, mono micro-labels, badge dots) plus theme-faithful restyles of the tab screens and their sheets/cards (`UserCard`, `FilterSheet`, `PostCard`, identity plate, grouped Settings/danger group, `LocationSelector` radio-cards, Friends chip-tabs ≥48dp, friend-row `BadgeChip`). **Duels palette consolidation**: `screens/main/duelsTheme.ts`'s fixed palette was retired onto the shared roles + a new `mobile/src/theme/duelTokens.ts`, so `DuelsHubScreen`/`DuelScreen` now **follow the light/dark toggle** (deliberate light deltas: four rgba washes flattened to flat hexes + pine-tinted opponent avatars). Dual-theme emulator walkthrough evidence captured. Follow-ups: (1) **wire a live count** (unread / Duels-challenge) into the tab-bar `tabBarBadge` — the dot renders but nothing feeds it a count yet; (2) on-device visual confirmation of the badge dot (size resolved to 11px-total — a 7px `primary` core + 2px `surface` ring per sheet §0). Legacy `Login`/`Register`/`ForgotPassword`/`ResetPassword`/`MagicLink`/`ProfileSetup` screens still carry hardcoded hex and await their own pass (out of scope for the main-tabs pass).

---

## v1.2 Beta Feedback Fixes

From the closed-beta feedback pass; plan `docs/superpowers/plans/2026-07-16-v1.2-beta-feedback-fixes.md`. Split into a server/web wave (PR A) and a mobile wave (PR B).

### PR A — Server + Web (Done — shipped 2026-07-16)

| Item | Status | Notes |
|------|--------|-------|
| 30-day session lifetime | Done | Raised from 2 hours (founder decision) so returning registered users aren't bounced back through the closed-beta invite gate. One `SESSION_TTL_MS` constant in `server/routes.ts` drives both the DB `expiresAt` and the cookie `maxAge`; override via `SESSION_TTL_DAYS` (default 30). |
| Sign-in-first invite gate | Done | Sign-in surfaced co-primary inside `InviteCard`/`InviteStep` so a returning user with a code (or an existing account) can authenticate without rebuilding a profile. |
| Invite-request registered-email skip | Done | `POST /api/invite/request` writes no queue row for an already-registered email (silent no-op, byte-identical generic response — no enumeration signal). |
| Profile demographics validation + normalization | Done | Enum validation on `PUT`/`PATCH` profile; one-shot `normalizeDemographics` startup migration (advisory key `8472013006`) normalizes legacy free-text values. |
| Android App Links `assetlinks.json` | Done | Digital Asset Links file served for Android App Links verification (debug cert fingerprint wired; append prod fingerprint before release). |

Follow-ups:
- **Mobile wave (PR B)** — Done, shipped 2026-07-16 (branch `fix/mobile-v12-feedback`); see the PR B table below.
- **Pre-existing invite-request queue rows from already-registered emails** may need a one-time admin cleanup — approving one mints a code the person can't use (harmless, but noise in the queue).
- **iOS universal links** deferred to a later pass (Android App Links landed first).

### PR B — Mobile (Done — shipped 2026-07-16)

| Item | Status | Notes |
|------|--------|-------|
| Magic-link paths + Android App Links (client) | Done | Client consumes `https://coffeeshop.chat/magic-link/<token>` links via the `autoVerify` https intent-filter + `deepLinkHandler` (opens the app, sets the session cookie, lands logged in). On-device App Links verification (needs prod `assetlinks.json` live) is a manual pre-release step — see `mobile/README.md` → "App Links — on-device verification". |
| Legacy auth-screen Café theming | Done | The six legacy auth/onboarding screens (`Login`/`Register`/`ForgotPassword`/`ResetPassword`/`MagicLink`/`ProfileSetup`) moved onto `useAppTheme()` — dark-mode surfaces + disabled-CTA legibility fixed; no hardcoded hex remains outside the theme module. Resolves the "legacy screens await their own pass" note from the earlier Café passes. |
| Chat timestamp ordering + optimistic send echo | Done | `ChatScreen` sorts the rendered list by `createdAt` (stable) and echoes the user's own message optimistically, reconciling the temp row with the server copy so the two never coexist — a TriviaBot reply pushed over WebSocket *before* the HTTP send returns no longer renders above the user's own message. |
| Chat list stays at the newest message in long chats | Done | 2026-12-31. `ChatScreen` goes to the newest message through `followEnd` (the scroll view's own end, plus one pass after a burst) instead of `FlatList.scrollToEnd`, whose estimate fell further short with every answer; a message still being sent keeps the place it was added at instead of being ordered by the phone's clock. Found in a two-hour TriviaBot game on a phone: the list jumped back or cut off the new question 17 times in 644 answers, and a 500-message chat opened short of its newest message. |
| Chat shows its latest 50 messages; earlier ones on request | Done, not yet released | 2027-01-01. Build 10 of the app redrew a long chat without end: it answered every size report from the list with a jump to the end, and a list that keeps only some rows mounted changes size as rows at the edge come and go (Pixel, 512 rows: two heights in turn 890 times in 161 s). `ChatScreen` now lays out the newest 50 messages, all of them mounted, so no height is estimated (`mobile/src/utils/chatWindow.ts`); "Show earlier messages" shows 50 more and keeps the row being read in place; someone reading further up is not pulled down by a new message and sees "N new" instead (`components/EarlierMessages.tsx`, `NewMessagesBelow.tsx`; design: `docs/design/2027-01-01-chat-earlier-messages-claude-design-prompt.md`). A size report is followed only just after a reason (`followEnd`). On a Pixel 9a against the production server (2027-01-01): the long TriviaBot chat opens at its newest message in 0.4 s (about 5 s before); in games of 62 and 40 answers the new question was fully on screen after every answer, and all 20 idle checks drew no frame (as played, and after leaving and reopening the chat); six taps on "Show earlier messages" went from 50 to 350 rows with the row being read not moving at all, and the list was one page again after the next answer; the "new" marker appeared for someone reading further up and took them to the newest message. Not yet seen on an iPhone. Not built: loading messages beyond the newest 500 from the server, and the same two pieces on the website. |
| Password sign-in in the app, password reset everywhere | Done, not yet released | 2026-12-31. The app's Log In screen posted to `/api/login`, which no server has; it now uses `/api/auth/login`, and the unused email-registration screen (same fault) is gone. Resetting a password failed on the website and in the app: the new password was sent under a name the server does not read, and signed-out visitors were stopped waiting for a security token. A refused sign-in now shows the server's reason (locked, email not verified). `tests/unit/mobileApiRoutes.test.ts` compares every address the app calls with the server's routes. |
| The proxy's log holds no session tokens | Done | 2026-12-31. Caddy wrote the address of every failed request, and the app's live connection carries its session token there (`/ws?token=…`): 20 lines since 2026-12-20. `deploy/Caddyfile` blanks the token in everything it logs; the old lines go when the proxy container is recreated. |
| No lost requests between the proxy and the app | Done | 2026-12-31. The app closed an idle connection after about five seconds while the proxy kept it for reuse for two minutes, so a POST sent at that moment came back as a 502 ("Message not sent" in the app; six in two hours of play on production). The app now keeps idle connections for 130 seconds (`server/httpTimeouts.ts`, `HTTP_KEEP_ALIVE_SECONDS`). |
| App: our own fonts on the iPhone | Done, not yet released | 2027-01-01, for app build 12. Three of the four bundled fonts had file names other than their PostScript names, so iOS never found them and showed its own font in every iPhone build up to 1.7 (11). The files are renamed; `theme/fontNames.test.ts` pins it. Android looks the same as before. |
| App: the duel result's buttons stay in reach | Done, not yet released | 2027-01-01, for app build 12. "Back to Duels" and "Rematch" stay in a bar above the tab bar while the outcome and the questions scroll; on an iPhone 12 they were below the visible area. "N more ↓" says how many questions are still below. Design: `docs/design/2027-01-01-duel-result-fits-claude-design-prompt.md`. |
| App: a stalled live connection is noticed within 5 seconds of a send | Done, not yet released | 2027-01-01, for app build 13. Two bot replies were 20 and 25 s late on an iPhone with poor Wi-Fi; the heartbeat alone notices a dead connection after 90 s. The app now checks after each send, connects again and reloads the chat; a message still being sent stays visible meanwhile. See `docs/01_development/06_api_and_websocket.md`, Heartbeat. |
| App: reconnects within seconds once the phone is online | Done, not yet released | 2027-01-01, for app build 13. On screen the app waits at most 5 s between tries (it could be a minute), and an attempt without an answer ends after 15 s. See `docs/01_development/06_api_and_websocket.md`, Heartbeat. |
| App: a server address that redirects (`www.coffeeshop.chat`) is replaced by the one that answered | Done, not yet released | 2027-01-02, for app build 13. The typed address passed the check and sign-up would then have failed there. Needs a few lines of Android code, because React Native reports the wrong address after a redirect; see `docs/01_development/05_mobile_app.md`. |
| App: Profile and Discover load by themselves once the phone is back online | Done, not yet released | 2027-01-02, for app build 13. They kept their error page until Retry was tapped or the app restarted. A failed refresh also no longer hides what was already loaded. `mobile/src/hooks/useRetryAfterOffline.ts`. |
| App: friend requests show live; blocking someone updates every screen | Done, not yet released | 2027-01-02, for app build 13, as on the website. The app reacts to `friendsChanged` and catches up after being away. Every way to ignore, block or stop ignoring refreshes the same lists (`mobile/src/services/afterIgnore.ts`), the unread dot included. |
| Remove a friend without ignoring them; a "no" holds | Done, not yet live | 2027-01-02, founder. Three dots on a friend's card (app and website), the person sheet and the website's menus. Whoever removed or declined last is the only one who can send the next request; the other person's `Add friend` is greyed out with the reason. Website and server with the next deploy, app with build 14. Design: `docs/design/2027-01-02-remove-friend-claude-design-prompt.md`. |
| One person on several devices at once | Server and website done, not yet live | 2027-01-02, founder. App and website together, or two tabs, kept closing each other's live connection and used up the account's requests within minutes. Now all of them stay connected, and what is written on one shows on the others at once. The phone stays silent only while the website tab is visible. A hidden tab no longer marks messages as read. Works with installed app versions; open for app build 14: the unread dot in the app when a chat was read elsewhere (`conversationRead`). See `docs/01_development/06_api_and_websocket.md`, "Several devices at once". |
| Proxy: no offer of HTTP/3 | Done, live | 2027-01-01. Caddy offered HTTP/3 although its UDP port is not published; a phone lost about a second trying it. Switched off and withdrawn (`deploy/Caddyfile`), pinned by `tests/unit/proxyProtocols.test.ts`. Live since 2027-01-01; a change to this file needs a restart of the proxy, see `docs/03_hosting/06_hetzner_deployment.md`. |
| Proxy: `www.coffeeshop.chat` redirects to the main address | Done, live | 2027-01-02. The name had DNS but no certificate, so browsers showed an error. `deploy/Caddyfile` answers for it with a permanent redirect that keeps path and query, pinned by `tests/unit/proxyWwwRedirect.test.ts`. |
| App: a challenge opens its own duel; an unsent message goes back to the text box | Done, not yet released | 2027-01-01, for app build 12. Found in the two-phone test. `DuelScreen` starts afresh for each duel (the navigator keeps the screen and only changes its `duelId`, so the previous duel's result stayed), and a duel opened from another tab has the hub underneath (`duelInDuelsTab`). A typed message that could not be sent, or that the server refused, is put back in the text box with its reply. |
| Links need a confirmed email and a real chat; dangerous sites are refused | Done, live | 2027-01-01, founder. Every account, on top of the first-day rule, friends included: a confirmed email, and in a chat 5 minutes and 10 replies. Links to sites on a public list of dangerous ones, downloaded daily and checked on our own server, are always refused. Server only; the clients show the server's reason. |
| Website: what you see after blocking, friend requests, replies and refused messages | Done, not yet live | 2027-01-02, from an outside test of the website. Blocking someone refreshes every screen from any menu (`refreshAfterIgnore`), and the chat leaves the blocker's list until the ignore is lifted. Friend requests, answers and withdrawals show at once (`friendsChanged`). An open thread loads again when its reply count changes and says when it is loading or failed. A refused message goes back to the text box; a message whose confirmation was lost is shown once. "Change" opens the location settings; a city feed no longer says "50 km". |
| TriviaBot counts only real answers | Done, not yet live | 2027-01-02. "5", "0" or "hint" used up the question as a wrong answer. Now a hint and the same question again; Bengali digits work. Server only, so every app version has it. |
| Short ads to many strangers are flagged | Done, not yet live | 2027-01-02, founder: flag, do not refuse. See `docs/08_security/01_security_baseline.md`. |
| SupportBot answers more questions | Done | 2026-12-31. The stock set grew from 20 to 43 answers (signing out, a new phone, contacting a person, limits and bans, reports, threats, age, duels, friends, TriviaBot commands, what can be sent, emails, badges, direct messages, online status, first-day limits, deleting a chat, ratings, Pro and Ghost Mode, notifications, location, cost, other servers); five older answers were corrected against the code. The "no answer" reply names the operator's contact, and unanswered questions are counted without their text (`server/supportCounts.ts`, `GET /api/admin/support/question-counts`). |
| SupportBot answers Bengali questions about threats and children | Done, not yet live | 2027-01-02. Two Bengali safety answers and one sentence on mistaken child-safety bans, wording approved by the founder (50 stock answers). |
| SupportBot answers in Bengali, and says how to change city | Done, not yet live | 2027-01-02. From an outside test: Bengali questions found nothing, and "How do I change my city?" answered only with the hourly limit. Four Bengali answers and one English one, wording approved by the founder (48 stock answers). Questions in Bengali script and in Banglish look at the Bengali answers first. |
| Select-only demographics + dirty-state Save | Done | `EditProfile` age/gender are select-only (enum-safe, no free text) and Save enables only on a real change — a location-only edit is now saveable. |
| GPS auto-fetch on radio select | Done | Selecting "Use GPS Location" fires the fetch immediately (the button becomes a retry); a race guard stops a stale GPS fix from stomping a mode switch made mid-acquisition. |
| Debug-log cleanup (chore) | Done | Removed a Replit-era `[PROFILE UPDATE] NEW CODE RUNNING` `console.log` block from `PUT /api/users/profile`. |

Follow-ups:
- **iOS universal links** — still deferred (Android App Links landed first); same item as the PR A follow-up above.
- **Server-side message-ordering tiebreaker** — the client sort is stable, but exact-timestamp ties (and a transient clock-skew inversion, bounded to one round-trip and self-healing) would order deterministically with a monotonic server column; a durable fix belongs server-side.
- **GPS re-adopt-in-flight-fetch polish** — the residual gps→city→gps-again edge (≤15 s, fail-safe, self-recoverable) can be tightened by setting the in-flight ref before the `loadingGPS` early-return.
- **Two-row SegmentedButtons visual pass** — `EditProfile`'s age/gender segmented controls wrap to two rows; a design polish pass is owed.

### Joining rules (2026-12)

| Item | Status | Notes |
|------|--------|-------|
| Joining rules | Done | Per-server rule set at runtime in the admin Joining tab: open / code / nearby / nearby-or-code; location checked once at sign-up. Server, web and Android (Android in the source only: no build containing it has been released yet, it ships in the next build after 1.3; installed 1.3 and earlier still understand only "code required or not"). iOS is wired (Podfile permission handlers, `Info.plist` usage strings, "Precise: Off" handled like Android's Approximate) and was run on the simulator on 2026-12-02 (inside / outside the radius, permission refused); the system prompt, the "Precise: Off" path and a physical iPhone are still unchecked. |

### Choose a server (2026-12)

Spec: `docs/superpowers/specs/2026-12-01-choose-a-server-design.md`. The official app lets the user pick the server it talks to, so anyone can run their own.

| Item | Status | Notes |
|------|--------|-------|
| "About this server" (server + web admin) | Done | `GET /api/server-info` (`software`, `apiVersion` 1, name, operator, public joining rule, feature flags); name and operator are set in the admin Joining tab's "Server" block (`server_settings` row `identity`). First formal API version number. |
| App reads its server from a store | Done | `services/serverStore.ts` is the only holder of the address; `apiClient`, the WebSocket, Terms, avatars and deep links follow it. Sign-in data is per server (`user:<host>`, Keychain `csrf_token:<host>`, cookies per host) with a one-time move of the old keys. No UI to change the server yet. Checked on the Android emulator against a local server on 2026-12-08 (debug build): updating from the old version keeps the person signed in, a message to TriviaBot is delivered and answered, the stored keys are `user:<host>` plus the one-time marker, and after logout the welcome screen shows on every relaunch with no cookie left on the device. iOS is by Jest only. |
| Choose / Confirm screens, share link, self-hosting guide | Done (Android checked on the emulator; iOS by Jest only) | Welcome screen and Settings lead to Choose a server → Confirm the server; `coffeeshop://server/<host>` fills in the address and never switches by itself. Off the default server: no push unless the server shares the app's Firebase project, no Bean earning unless it verifies attestation, sign-up stops if its Terms cannot be loaded. Guide: `docs/03_hosting/08_run_your_own_server.md`. Wording and layout follow the design canvas. Checked against two local servers on the Android emulator on 2026-12-09 (debug build; checklist in `mobile/README.md`): switching, per-server sign-in, logout of one server only, the share link warm and cold, the three address errors, and Terms that cannot be loaded. **Not yet run:** iOS on a device or simulator, a release build against a real https server, push on a non-default server. Follow-ups: the next two longevity steps (an identity that lives on the device; servers passing messages to each other) are separate specs. |

---

## Pro Tier

### Phase 1 — Entitlement Model + Ghost Mode (Done — shipped 2026-06-02)

| Item | Status | Notes |
|------|--------|-------|
| `users.tier` / `proExpiresAt` / `ghostMode` schema columns | Done | Added to `shared/schema.ts`; `tier` defaults to `'free'` |
| `server/entitlements.ts#isPro()` gate | Done | `tier === 'pro'` AND not expired; lazy Pro-reset in `getUserBySessionToken` |
| Admin grant/revoke Pro endpoints | Done | `POST /DELETE /api/admin/users/:id/pro`; audit-logged; Phase-1 billing stand-in |
| Ghost Mode (`POST /api/users/me/ghost-mode`) | Done | Pro-gated enable; disabling is free-tier-safe; five anti-stalking invariants enforced |
| Location distance grid-snapping | Done | `server/locationPrivacy.ts#snapCoord()` quantizes returned distances to ~1.1 km grid; defeats trilateration |
| `isPro` field in other-user payloads | Done | Computed boolean; raw `tier`/`proExpiresAt`/`ghostMode` withheld for other users |
| Launch-window free Pro (`FREE_PRO_UNTIL`) | Done | `hasProAccess()` grants Pro features to all while the window is open; `isPro()` stays the badge; no per-user grants; clean revert when unset/past |

### Phase 2a — Beans Economy Core (Done — shipped 2026-06-03)

| Item | Status | Notes |
|------|--------|-------|
| `bean_transactions` ledger + `users.beanBalance` | Done | Append-only ledger; `server/beanLedger.ts#applyBeanDelta` is idempotent (row-lock + UNIQUE on `refType/refId/reason/userId`) |
| Duel-finalize Bean earning | Done | `server/beanEarning.ts`; 25 cb per attempt + 100 cb per win; human duels only; attestation-gated; 50-Bean / 24 h rolling cap |
| Attestation seam | Done | `server/attestation.ts` stub — always passes in Phase 2a; wired to Play Integrity / App Attest in Phase 2b |
| `POST /api/me/pro/redeem` | Done | Spend Beans to extend Pro (day/month/year plans); idempotent via `idempotencyKey` |
| `beanBalance` in own-user payload | Done | Included in `GET /api/users/me` and anonymous-create responses; excluded from other-user payloads |
| DB constraint | Done | `bean_balance >= 0` CHECK on `users`; `scripts/setup-test-db.sh` adds it to the test DB |

### Phase 2b — Android Play Integrity, Server (Done — shipped 2026-06-03)

| Item | Status | Notes |
|------|--------|-------|
| `server/playIntegrityVerifier.ts` — Play Integrity policy | Done | `PlayIntegrityVerifier` (injectable `decode`); policy: `PLAY_RECOGNIZED` + `MEETS_DEVICE_INTEGRITY` + matching package + matching nonce + fresh ≤5 min; fail-closed on any error |
| `makeGooglePlayIntegrityDecode` | Done | Calls Google Play Integrity API to decode tokens server-side via `google-auth-library` |
| `initAttestation()` wires real verifier at startup | Done | Swaps in `PlayIntegrityVerifier` when `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` are set; stub stays (earning off) otherwise |
| Nonce binding `(userId, duelId)` | Done | `attestationNonce()` = `base64url(SHA-256("userId:duelId"))`; computed in `server/duelRoutes.ts` at answer-submit time |
| RN Play Integrity native module (mobile) | Done (pending on-device verification) | `mobile/src/services/attestation.ts` + `PlayIntegrityModule.kt`/`PlayIntegrityPackage.kt` — custom Kotlin module, nonce = `base64url(SHA-256("userId:duelId"))`, per-duel ~4-min TTL cache, `duelApi.answer` attaches the headers. `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` in `android/gradle.properties` must be set before tokens work. On-device verification checklist in `mobile/README.md`. |

### Phase 2c — iOS App Attest, Server (Done — shipped 2026-06-04)

| Item | Status | Notes |
|------|--------|-------|
| Key store + challenge store (schema) | Done | `app_attest_keys` (keyId → user, publicKey, signCount) + `app_attest_challenges` (one-time, user-bound, 5-min TTL) in `shared/schema.ts`; `appAttestRegisterSchema` |
| `server/appAttestVerifier.ts` — `AppAttestVerifier` | Done | Per-duel assertion policy behind the composite seam: key→user binding, ECDSA over `SHA-256(nonce)`, signCount rollback; fail-closed on any error |
| `server/appleAppAttest.ts` — library glue + in-house assertion verify | Done | `makeAppleAppAttest(appId,{allowDevelopment})`: attestation cert-chain verify via `node-app-attest`; in-house assertion verify (CBOR decode + ECDSA over the pre-hashed `clientDataHash`) + `get/setAppAttestConfig` route-config singleton |
| `CompositeAttestationVerifier` + dual-platform `initAttestation()` | Done | Routes `verify()` by platform (android→Play Integrity, ios→App Attest); wires iOS when `APP_ATTEST_APP_ID` is set; stub stays fail-closed otherwise |
| iOS registration endpoints | Done | `POST /api/attestation/ios/challenge` + `/register` (auth + CSRF + rate-limited; `503` when unconfigured; `409` on cross-user keyId) — `server/iosAttestationRoutes.ts` |
| signCount rollback rejection | Done | Non-monotonic counter (cloned-key signal) fails closed via `AppAttestKeyStore#advanceSignCount` |
| RN iOS native module (mobile) | Pending | Swift `DCAppAttestService` wrapper + JS bridge + `duelApi` wiring + live on-device / Apple-Developer-account verification. **iOS earns 0 Beans until this lands** — separate sub-project, mirrors how RN Play Integrity followed the 2b server. |
| RN iOS App Attest module (mobile) | Done (pending on-device verification) | mobile `AppAttest.swift`/`.m` + iOS branch of `getAttestationToken` (lazy register + assertion); iOS earning fires once the App Attest entitlement/`APP_ATTEST_APP_ID` + on-device verification are configured (see `mobile/ios/.../APP_ATTEST_SETUP.md`) |

### Phase 3 — Bean Purchase via SSLCommerz (Removed 2026-11-29)

Shipped 2026-06-03 as a web-only purchase flow, never configured in production (no order was ever created), and **removed** when the project was made non-commercial: no revenue is taken, so Beans are **earn-only**. The `bean_orders` table, `server/payments/`, `server/beanPurchaseRoutes.ts`, `server/beanBundles.ts`, the `/api/me/beans/*` and `/api/payments/sslcommerz/ipn` endpoints, the web `/beans` store pages and the `SSLCOMMERZ_*` env vars are all gone; the Profile tab keeps a read-only Bean balance row.

| Item | Status | Notes |
|------|--------|-------|
| Earn-only Pro pricing | Done | `PRO_PLAN_COST_CB` divided by ten → day 10 / month 300 / year 3,600 Beans, so earning alone (2.25 Beans per won duel, 50/day cap) can sustain Pro |
| Redeem UI (web + mobile) | Pending | `POST /api/me/pro/redeem` exists but no client calls it — needs a design before the free-Pro window ends (`FREE_PRO_UNTIL`) |
| Attestation live in production | Pending | Earning stays off until Play Integrity / App Attest are configured; web and non-store builds can never earn |

### Friends + Gift Pro (Planned)

| Item | Status | Notes |
|------|--------|-------|
| Friends — server | Done (shipped 2026-06-05) | Mutual-consent friendship graph (`friendships` table, `server/friendRoutes.ts`, 7 endpoints). Block/ignore-integrated (ignoring breaks a friendship; requests refused across an ignore either direction); registered-only on both ends; **no location or presence** in friend payloads; silent-decline tombstone; rate-limited (30/hr) + `FRIENDS_CAP=500`. See `docs/01_development/06_api_and_websocket.md` → "Friends" and `docs/08_security/04_privacy_and_gdpr.md` → "Friends — anti-stalking". |
| Friends — web UI | Done (shipped 2026-06-05, PR #38) | `client/src/pages/friends.tsx` (list / requests / empty states) + `client/src/components/friends/AddFriend.tsx` (4-state affordance) surfaced on active-users, chat header, duel-results, and the Profile entry. No location/presence shown. |
| Friends — mobile UI | Done (shipped 2026-06-05, PR #39) | `mobile/src/screens/main/FriendsScreen.tsx` + `mobile/src/components/AddFriend.tsx` + `friendsApi`; AddFriend on discovery; Settings entry. Mirrors the web feature in RN; no location/presence. |
| Gift Pro | **Deferred (gated)** | Gift a **Pro entitlement**, never Beans (Beans stay non-transferable — removes the direct cash-out/laundering channel). Prerequisite **Friends — Done**. **Remaining gate:** earning proven in production (needs on-device Play Integrity / App Attest verification; Beans are earn-only since 2026-11-29) so the farm-then-gift / multi-account abuse model can be observed before building. Re-evaluate then. (User decision 2026-06-05: keep deferred.) |

---

### Surge quick wins before open sign-up (2026-12-16)

| Item | Status | Notes |
|------|--------|-------|
| DB pool + timeouts | Done | `DB_POOL_MAX` (30), 5 s connection wait, `DB_STATEMENT_TIMEOUT_MS` (5 s in production). |
| Postgres tuning + Docker log caps | Done | `docker-compose.prod.yml`: `shared_buffers=2GB` etc. for the 8 GB box; json-file logs 5 × 20 MB per service. |
| Discovery cap | Done | At most 500 most-recently-active candidates per request; GPS pre-filtered by a lat/lng box. |
| `last_active` write throttle | Done | At most one write per user per minute. |
| Indexes | Done | Geography GiST (startup migration, key `8472013007`), `messages(receiver, sender, created_at)`, `anonymous_sessions(expires_at)` and `(user_id)`. |
| Mark-as-read | Done | Updates unread rows only. |
| Restart behaviour | Done | Unhandled rejections are logged, not fatal; WebSockets closed on SIGTERM; web reconnect spread over 1–5 s, ±50% jitter. |

Follow-ups (not done): load test (k6), conversation-list query rewrite (`getConversations` loads every message), paging for `getConversation`, avatar proxy cache + rate limit, caching the parsed `index.html`, Redis-backed state for more than one app process.

## Related Documentation

- Current feature set: [Feature Overview](./03_feature_overview.md)
- Security controls and open items: [Security Baseline](../08_security/01_security_baseline.md)
- Database schema: [Schema and Tables](../04_database/02_schema_and_tables.md)
- Operations and deployment: [Hosting Overview](../03_hosting/01_hosting_overview.md)
