# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

GeoWhisper (CoffeeShop.chat) is a location-based **anonymous** social chat application. No registration — users get anonymous profiles backed by custom session tokens.
- **Web app**: React + Vite frontend with Express backend
- **Mobile app**: React Native (Android/iOS) in `/mobile`
- **Shared types**: TypeScript schemas in `/shared`

Deep architecture, security model, operations, and features live in the `docs/` knowledge base — start at `docs/main.md` (numbered sections 00–10).

## Licence & Public-Repo Hygiene

The code is **AGPL-3.0-or-later** (`LICENSE`; copyright Muntasir Hasan and contributors) and the repository is intended to be public. Keep it publishable:

- **Never commit** secrets, real user data, machine-specific absolute paths, private audit / legal working papers, or pasted logs and screenshots.
- **Never commit trivia question data** (`data/` exports and AI batches are gitignored): the pool mixes sources with different licences — OpenTDB is CC BY-SA 4.0, The Trivia API is CC BY-NC 4.0 (non-commercial only). See `README.md` → "Trivia content".
- The licence does not cover the CoffeeShop.chat name, logo or domain.

## Working Agreement: Engineering vs Design

Always act like an engineer. Design tasks will be performed by Claude Design. If any frontend designs are required always ask the user whether to create a prompt for Claude Design.

- The visual design system ("Café Quotidien") lives outside the repo as a Claude Design export; design prompts are kept in `docs/design/`.
- When a feature needs new UI, don't invent visuals — propose drafting a Claude Design prompt (theme-faithful, scoped to only the screens engineering needs) and let the user decide.

## Documentation Maintenance (REQUIRED)

**After completing any major work, update the relevant `docs/` knowledge base sections in the same change — treat documentation as part of "done," not a follow-up.** "Major work" = new/changed features, API endpoints, architecture, infra/hosting, security, operations, dependencies, or env vars.

- Find the affected sections from `docs/main.md`; follow `docs/10_governance/02_documentation_update_process.md`.
- Keep edits surgical and accurate (fix what changed, don't rewrite); preserve the KB's style.
- Common touchpoints: API/WebSocket changes → `docs/01_development/06_api_and_websocket.md`; new files → `docs/01_development/02_repo_structure.md`; hosting/deploy → `docs/03_hosting/`; security → `docs/08_security/`; ops/monitoring → `docs/05_operations/`; completed/changed plans → `docs/00_overview/04_roadmap.md`. Also update this CLAUDE.md when commands, env vars, or gotchas change.

## Development Commands

```bash
# Web app development
npm run dev              # Dev server (tsx, Express + Vite HMR) on PORT (default 5000)
npm run build            # Production build (Vite → dist/public, esbuild server → dist/index.js)
npm run check            # TypeScript type checking (tsc, no emit)
npm run lint             # ESLint (root flat config; errors fail CI, warnings allowed)
npm test                 # Vitest + supertest suite (needs the geowhisper_test DB)
npm run test:watch       # Vitest in watch mode
npm run start            # Run production build (NODE_ENV=production)

# Containerized (reproducible local env; host-agnostic — see docs/03_hosting/05_running_with_docker.md)
docker compose up --build   # App + Postgres + one-shot schema migrate
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build   # Production single-VPS stack (Hetzner; Caddy TLS + PostGIS). See docs/03_hosting/06_hetzner_deployment.md

# Database
npm run db:push          # Push schema changes to PostgreSQL (Drizzle)
bash scripts/setup-test-db.sh   # Create + push schema to the geowhisper_test DB (for `npm test`)

# Trivia data
npm run fetch:trivia     # Fetch trivia questions from external API
npm run fetch:all        # Fetch max trivia + food trivia
npm run fetch:thetriviaapi  # Import ALL The Trivia API categories (broader pool)
npm run backfill:trivia:hash  # Backfill normalized_hash + resolve dupes (run AFTER columns exist; see migration note)
npm run trivia:stats     # Show trivia import statistics
npm run generate:trivia:ai  # Generate AI questions for thin (interest×difficulty) cells via the Claude+Codex CLIs → writes data/ai-trivia-*.json (local only; needs both CLIs authenticated)
# Targeting: no args = sweep ALL thin cells; `<Interest> <difficulty> [count]` = one cell; `<Interest> [Interest...]` = sweep thin cells for just those categories
npm run import:trivia:ai <batch.json>  # Import a generated batch (sets source/status/meta, dedup-safe)
# Multi-pass fill loops (local/dev; drive the CLIs for hours, import each pass, read live DB counts, stop on target/saturation):
bash scripts/fill-floor-categories.sh [Interest...]   # uniform floor across all 3 difficulties (TRIVIA_MIN_PER_CELL, default 100/cell)
bash scripts/fill-ratio-targets.sh [Interest...]      # per-difficulty 3:2:1 target — easy→300, medium→200, hard untouched (TRIVIA_FLOOR_EASY/MEDIUM/HARD); defaults to all 15 categories
bash scripts/fill-easy-400.sh [Interest...]           # fill EASY cells to TRIVIA_FLOOR_EASY (default 400), medium/hard untouched; single-vendor AI_TOPOLOGY=claude-dual (Sonnet authors → Opus validates, source=ai:opus-validated); all load on the Claude subscription so concurrency is kept low (1/2). NOTE: a flat sweep saturates ~330-390/cell (dedup wall) — use the themed wrapper below to push the last stretch to 400.
bash scripts/fill-easy-400-themed.sh [target]         # THEMED easy fill across all 15 categories to `target` (default 400) via fill-themed-cell.sh + curated per-category sub-themes; same claude-dual (Sonnet→Opus) topology. Breaks past the dedup wall the flat sweep hits; long-running (hours), stops each cell at target or on a dry round
# Re-verification sweeps (local/dev; both CLIs authenticated; DRY-RUN unless --apply; per-row writes → resumable; keep AI_CLAUDE_CONCURRENCY low, e.g. 2, or sustained runs hit the Claude hourly limit and rows error→unchanged)
npx tsx --env-file=.env scripts/triage-pending-trivia.ts [--apply]        # re-verify the pending_review queue with BOTH models (accuracy-only): dual-approve→published, dual-reject→rejected+inactive, else keep for a human
npx tsx --env-file=.env scripts/cross-verify-codex-validated.ts [--apply] # supply the missing Claude vote on single-validator source='ai:codex-validated' rows: Claude-approve→source='ai:consensus', reject/low-conf→pending_review (re-run to mop up rate-limit-errored rows; it re-targets only those left)

# Seeding / admin (run via tsx)
npx tsx scripts/createAdmin.ts      # Create an admin user
npx tsx scripts/seedMockUsers.ts    # Seed mock users (refuses to run if NODE_ENV=production)

# Closed-beta invite codes (needs DATABASE_URL; the joining rule gates signup)
DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --count 10 --label "june"   # mint + print
DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --list                       # code | status | used-by
DATABASE_URL=... npx tsx scripts/mintInviteCodes.ts --revoke ABCD-1234           # revoke an unused code
# Self-serve requests: visitors without a code can submit one via POST /api/invite/request (public, rate-limited,
# generic response); review/approve/deny in the admin panel's Invites tab — approval mints a code via the same
# path as mintInviteCodes and emails it (fail-soft to manual delivery if email is unconfigured or the send fails).

# Mobile app (from /mobile directory)
cd mobile
npm run android          # Run on Android
npm run ios              # Run on iOS
npm run start            # Start Metro bundler
npm run lint             # ESLint (forces eslintrc mode — see gotcha below)
npm run test             # Jest tests
```

> **Mobile ESLint gotcha:** the `mobile` lint script is `ESLINT_USE_FLAT_CONFIG=false eslint . --ext .js,.jsx,.ts,.tsx`. The env prefix is required — without it, ESLint walks up and picks the repo-root web `eslint.config.js` (flat), ignoring `mobile/.eslintrc.js` (`@react-native`) so mobile lints nothing. The `--ext` is needed because ESLint 8 lints only `.js` by default. (A future ESLint 9 + flat `mobile/eslint.config.js` migration would drop the prefix.)

## Architecture

### Server (`/server`)
- `index.ts` - Express app entry, middleware (helmet, CORS, compression), WebSocket setup. Imports `./loadEnv` first (see Gotchas).
- `routes.ts` - All API endpoints, WebSocket handlers, authentication logic
- `storage.ts` - Database operations using Drizzle ORM
- `db.ts` - DB connection; auto-selects the Neon or node-postgres driver (see Gotchas)
- `security.ts` - Rate limiting, CSRF protection, input sanitization
- `ipPseudonymization.ts` - SHA-256 hashing of client IPs (GDPR)
- `adminRoutes.ts` - Admin panel API endpoints
- `serverInfo.ts` - "about this server": stored identity (`server_settings` row `identity`), pure `buildServerInfo()`, and the public `GET /api/server-info`
- Game engines: `triviaGameEngine.ts`
- Services: `emailService.ts`, `notificationService.ts`, `matchService.ts`
- Bot handlers: `initializeTriviabot.ts`, `initializeSupportbot.ts`, `initializeDuelBot.ts` (rating-neutral fallback opponent for async duels)
- Trivia badges: `badges.ts` (pure badge derivation + fail-soft batch lookup), `badgeConfig.ts` (env-tunable thresholds), `badgeRoutes.ts` (`GET /api/me/badges`), `migrations/backfillCategoryStats.ts` (self-healing `user_category_stats` table creation + historical backfill)

### Client (`/client/src`)
- `App.tsx` - Main app with routing (wouter)
- `contexts/` - UserContext, WebSocketContext, ThemeContext
- `components/` - UI components using Radix UI + shadcn/ui
- `pages/` - Route pages (home, admin, auth flows)

### Mobile (`/mobile/src`)
- `theme/cafeQuotidien.ts` - app-wide Café Quotidien theme (light+dark `MD3Theme` objects, generated from the vendored token sheet `docs/design/2026-07-11-mobile-auth-tokens.md`), `roundness: 3`, a three-font `configureFonts` map (Bricolage Grotesque SemiBold / Geist Regular+Medium / JetBrains Mono Regular; assets in `mobile/assets/fonts/`, OFL-licensed), and typed `useAppTheme()` exposing custom color roles `cremaText`/`warn`/`warnText`/`success` alongside stock MD3 colors; wired into `App.tsx`'s `ThemeContext` light/dark switch. **Convention: every screen/component reads color via `useAppTheme()` — no hardcoded hex outside this module.** Both themes also override `colors.elevation` (`level0`–`level5`) with café steps (paper → card → muted) — Paper's `adaptNavigationTheme` reads `elevation.level2` for the nav header background, and `Menu`/`Dialog` read the same ramp for their surfaces, so without this override those components render stock MD3 purple instead of the café palette; any future Paper theme added to this app must set the same ramp. Accepted deviation: Paper's MD3 `Checkbox` can't fully take the design's radius-6 square shape (library limitation, documented in `mobile/README.md`).
- `theme/duelTokens.ts` - Duels-only palette module (replaces the retired `screens/main/duelsTheme.ts`): a small set of derived tints/roles layered on the shared `cafeQuotidien` colors, so `DuelsHubScreen`/`DuelScreen` now **follow the light/dark toggle** instead of the old fixed palette. Keep any Duels-specific hex here, never inline in the screens.
- `components/CafeTabBar.tsx` - custom bottom tab bar (drop-in `Tab.Navigator` `tabBar` prop, design sheet §0): crema active tint (`cremaText`) + crema top indicator, hairline top border, JetBrains-Mono uppercase micro-labels, and a `tabBarBadge` notification dot. Built custom (not Paper's `BottomNavigation`) so the treatment is exact. The **five main tabs are now fully Café-themed** (Discover, Chats, Feed, Profile, Duels) in both light and dark. Follow-up: the badge dot renders when a tab sets `tabBarBadge`, but nothing yet *wires a live count* (unread / Duels-challenge) into it — a small integration task. The dot is 11px-total — a 7px `primary` core plus a 2px `surface` ring, per token sheet §0 (decision resolved).
- `components/ui/Eyebrow.tsx` / `WarnCallout.tsx` - Café design primitives: `Eyebrow` (mono uppercase micro-label, e.g. `INVITE ONLY`) and `WarnCallout` (boxed warn-toned callout for rate-limits/permission-denied hints; inline field-validation errors stay in the plain `error` color, not `WarnCallout`)
- `navigation/AppNavigator.tsx` - React Navigation stack
- `contexts/` - UserContext, WebSocketContext, NotificationContext
- `config/devServer.ts` - one-flip local-dev targeting: `USE_PRODUCTION_SERVER` (default `true`) + `DEV_SERVER_PORT` (`5001`, matching the server `.env` `PORT`); single source consumed by `apiClient.ts` and `WebSocketContext.tsx`
- `services/apiClient.ts` - HTTP client with cookie/CSRF handling; accepts optional `extraHeaders` on `post()`/`put()`/`patch()`/`delete()` calls; exports `API_BASE_URL` (derived from `config/devServer.ts`)
- `services/attestation.ts` - `getAttestationToken(userId, duelId)`: Android-only, ~4-min TTL per-call cache, returns `null` and never throws; iOS returns `null`
- `services/duelApi.ts` - `duelApi.answer(id, questionId, answer, userId)` attaches `x-attestation-token` + `x-attestation-platform: android` when a token is available; `duelApi.create({vsBot: true})` is what `DuelsHubScreen`'s "Play DuelBot" now sends (forces the DuelBot, skips human matchmaking). On the answer path, `DuelScreen` catches a failed submit and shows a danger banner + Retry instead of leaving the run wedged on a locked question (covers network/server failures and the per-question timeout).
- `services/friendsApi.ts` - typed helpers for `/api/friends*`; `components/AddFriend.tsx` (4-state affordance, on discovery rows); `screens/main/FriendsScreen.tsx` (list / requests tabs)
- `services/joinApi.ts` + `utils/joinPolicy.ts` - the server's joining rule on mobile: fail-closed `policy()` / module-cached `policyCached()` (one fetch per app run; `clearPolicyCache()` drops it), `checkNearby(lat, lng)` (yes/no only), and the rule-dependent join copy as pure functions (`joinTitle`, `joinIntro`, `nearbyHelp`, `tooFarMessage`, `welcomeNote`, `locationProblemMessage`, `joinRefusalAlert`; button labels and the callout wrapper stay inline in the screens). `policyCached()` caches only a successful load — a failed one resolves fail-closed and is retried on the next call. `utils/joinPolicy.ts` has no native imports on purpose, so screens can use it under Jest.
- `services/deviceLocation.ts` - `getDevicePosition({maximumAge})`: permission + one fix, no alerts or UI state; rejects `DeviceLocationError('denied' | 'imprecise' | 'unavailable')` (`'imprecise'` = only approximate location: on Android while the upgrade to precise can still be offered, on iOS when "Precise: Off" is kept after the one-time system prompt — iOS path run on the simulator only, and not the "Precise: Off" branch; needs the `setup_permissions` list in `mobile/ios/Podfile` and the `JoinCheck` purpose string in `Info.plist`, both pinned by `deviceLocation.test.ts`). Defaults to a fresh fix (`maximumAge: 0`). Exports `FIX_OPTIONS` (shared with `LocationSelector`), which sets `forceRequestLocation: true`: without it, declining Android's Google "Location Accuracy" dialog failed the fix outright and the dialog came back on every retry (found 2026-12-04). New code should use this; `LocationSelector` still has its own older GPS path (it picks the permission by platform itself — `LOCATION_WHEN_IN_USE` on iOS — and, unlike the join check, accepts approximate location).
- `services/inviteApi.ts` - invite codes: `validate(code)`, `request({email,message?,ageAttested})`, and the yes/no `required()` / `requiredCached()` (kept for older callers; neither the welcome screen nor `InviteScreen` calls them now). `screens/auth/OnboardingScreen.tsx` (welcome — `Eyebrow` "invite only" for rule `code`, a one-line note for every rule except `open`) → `screens/auth/InviteScreen.tsx` (first gating screen of signup: renders by rule — code entry + request form, an "I'm here" location check, or both; self-skips via `navigation.replace` when the rule is `open`). The pass it earns (`inviteCode` and/or `joinLatitude`/`joinLongitude`) rides through Landing → Terms → Location to `authApi.createAnonymousUser`.
- `services/tosApi.ts` - `fetchTos()` GETs `{API_BASE_URL}/TOS.md` (the live canonical ToS, same doc as web); throws on non-200/network/empty; `screens/onboarding/TermsOfServiceScreen.tsx` renders it via the new `react-native-markdown-display` dep, falling back to a built-in summary + visible offline notice
- `screens/onboarding/LocationScreen.tsx` - final pre-auth signup step (mirrors web): GPS / pick-a-city / anywhere via `LocationSelector`; account creation (and its 409 / any joining-rule refusal / generic error recoveries: a 409 pops back to the existing `Landing` route and hands the pass back explicitly — `popTo` replaces the target route's params, it does not keep them; a refusal alert is worded from the server's message via `joinRefusalAlert`, and its OK clears the cached rule and resets the stack to Onboarding → Invite) lives here, after Terms
- `screens/` - Organized by flow (auth, main, onboarding)

**Android release signing:** `android/app/build.gradle`'s `release` signing config requires four Gradle properties — `COFFEESHOP_UPLOAD_STORE_FILE` / `COFFEESHOP_UPLOAD_STORE_PASSWORD` / `COFFEESHOP_UPLOAD_KEY_ALIAS` / `COFFEESHOP_UPLOAD_KEY_PASSWORD` (set in `~/.gradle/gradle.properties`, machine-local, not in the repo) — falling back to debug signing when any are absent. See `mobile/README.md` → "Release build (Android)" and `docs/01_development/09_play_store_release.md`.

**Android native module — Play Integrity:**
- `android/app/src/main/java/com/coffeeshopmobile/PlayIntegrityModule.kt` + `PlayIntegrityPackage.kt` — classic `ReactContextBaseJavaModule` (legacy architecture, runs through the New-Arch interop layer)
- Exposed as `NativeModules.PlayIntegrity.getToken(nonce)` → Promise\<string\>
- Nonce computed natively as `base64url(SHA-256("userId:duelId"))` to match `server/playIntegrityVerifier.ts`
- Gradle property `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` in `android/gradle.properties` (committed as `0`; MUST be replaced before tokens will succeed)
- On-device verification is **manual** — see `mobile/README.md` "Play Integrity — on-device verification" for the full checklist and known unknowns

**iOS native module — App Attest:**
- `ios/CoffeeShopMobile/AppAttest.swift` + `AppAttest.m` — `DCAppAttestService` wrapper (`isSupported`/`generateKey`/`attest`/`generateAssertionToken`; nonce `base64url(SHA-256("userId:duelId"))` + the `base64(JSON{keyId,assertion})` token assembled natively)
- `getAttestationToken` now returns `{token, platform}` and lazily registers an App Attest key (keyId in AsyncStorage `appattest_keyId:<userId>`) on the first iOS earn, then serves a per-duel TTL-cached assertion; fail-closed (`null` on any failure); `INVALID_KEY` self-heals by clearing the keyId
- Setup + on-device verification are **manual** — see `mobile/ios/CoffeeShopMobile/APP_ATTEST_SETUP.md` and `mobile/README.md` "App Attest (iOS) — on-device verification"

### Shared (`/shared`)
- `schema.ts` - Drizzle ORM table definitions + Zod validation (single source of truth; client and server both import from `@shared/*`)

## Path Aliases

Web/Server (tsconfig.json):
- `@/*` → `./client/src/*`
- `@shared/*` → `./shared/*`

Mobile (mobile/tsconfig.json):
- `@/*` → `src/*`
- `@services/*`, `@contexts/*`, `@screens/*`, `@components/*`, `@utils/*`, `@types/*` → respective `src/` subdirs
- `@shared/*` → `../shared/*`

## Key Patterns

### Authentication
- **Custom token scheme** — an httpOnly `sessionToken` cookie validated via `storage.getUserBySessionToken`. NOT express-session and NOT Replit Auth (those artifacts, incl. `SESSION_SECRET` and the `sessions` table, were removed).
- CSRF tokens (PostgreSQL-backed) required for state-changing operations
- Magic link and password-based login options
- Mobile passes the session token via WebSocket query param (known security limitation)

### WebSocket Protocol
- Endpoint: `/ws` with session token in query param
- Client → Server: `{ type: 'ping' }`, `{ type: 'sendMessage', receiverId, content, messageType?, audioData?, audioDuration? }`
- Server → Client: `{ type: 'authenticated' }`, `{ type: 'pong' }`, `{ type: 'newMessage' }`, `{ type: 'messageSent' }`, `{ type: 'error' }`
- Max message size: 1.5MB (for voice messages up to 30 seconds)
- **P2P voice-note signaling** (relayed peer-to-peer; audio never touches the server): `voiceNoteOffer`, `voiceNoteAnswer`, `voiceNoteReject`, `voiceNoteCancel`, `voiceNoteIce`, `voiceNoteUnavailable` (all bidirectional relay); `voiceNoteResolve` (client→server only, receiver-authorized: `{ offerId, outcome }` — triggers the terminal outcome marker write)

### Database
- PostgreSQL with Drizzle ORM; schema at `shared/schema.ts`
- Change schema by editing `shared/schema.ts`, then `npm run db:push`. Hand-written SQL in `migrations/` is historical; `drizzle.config.ts` drives `db:push`.
- Key tables: users, messages, posts, postComments, postLikes, triviaQuestions, bean_transactions
- **`posts` carries its own location snapshot** (`latitude`/`longitude`/`city`/`country`, copied from the author once at creation and never updated). Feeds route on the **post's** snapshot, not the author's live location, so changing your location never moves your existing posts — see `docs/01_development/06_api_and_websocket.md` (Feed / Posts). Always stripped from client payloads by `sanitizePostData`.
- **`post_likes`** — one row per (post, user), guarded by `UNIQUE(post_id, user_id)` (`post_likes_post_user_uq`); the rows are the source of truth and `posts.like_count` is a denormalised cache (like `posts.comment_count`). `storage.likePost`/`unlikePost` move `like_count` **only when a row is actually inserted/deleted** (insert `.onConflictDoNothing()`, delete `.returning()`, both inside a transaction) — so a repeat like/unlike is a no-op and the counter can never go negative.
- **A denormalised counter and an `ON DELETE CASCADE` are a drift trap.** `post_likes.user_id` and `post_comments.user_id` both cascade from `users`, and **a cascade fires no application code** — so `storage.deleteUserCompletely` (GDPR erasure + admin delete-user) deleting the `users` row would silently strip that person's likes/comments off *other people's* posts while `posts.like_count` / `posts.comment_count` stayed where they were: a sticky, compounding over-count on posts the erased user never owned. `deleteUserCompletely` therefore **decrements the affected posts and deletes those rows explicitly, before `tx.delete(users)`** (same belt-and-suspenders convention it already uses for the PII rows — never let an FK cascade do bookkeeping). Pinned in `tests/integration/gdpr.test.ts`. **Any future counter cache over a cascading table must do the same.**

### Pro Tier (Phase 1)
- New `users` columns: `tier` (`'free'` | `'pro'`, default `'free'`), `proExpiresAt` (timestamp, nullable), `ghostMode` (boolean, default `false`).
- **Entitlement gate**: `server/entitlements.ts#isPro(user)` — returns `true` iff `tier === 'pro'` AND (`proExpiresAt` is null OR in the future). Always call this instead of checking `tier` directly. A launch-window override (`FREE_PRO_UNTIL`) grants Pro *feature access* to everyone via `hasProAccess()` without touching `tier` rows; `isPro()` remains the honest badge.
- **Lazy reset**: `storage.getUserBySessionToken` resets a lapsed Pro user back to `tier='free', ghostMode=false` automatically on session load.
- **Admin grant/revoke**: `POST /api/admin/users/:id/pro` (`{ days: 1..3650 }`) and `DELETE /api/admin/users/:id/pro` (also clears ghost mode) — audit-logged; Phase-1 billing stand-in.
- **Ghost Mode**: `POST /api/users/me/ghost-mode` (`{ enabled: boolean }`). Enabling requires Pro (returns `403` otherwise); disabling is always allowed.
- **Location grid-snapping**: `server/locationPrivacy.ts#snapCoord()` quantizes returned discovery distances to a ~1.1 km grid (`GRID_CELL_DEG=0.01`) before sending to clients; defeats distance-sorted trilateration. The PostGIS `ST_DWithin` radius filter is unaffected (server-side precision preserved).

### Joining rules (who may create an account)
- The rule is set in the admin panel's **Joining** tab (`client/src/components/admin/JoiningSettings.tsx`), which calls `PUT /api/admin/join-policy` (admin session + CSRF token); the endpoint stays for scripting. The web sign-up honours all four rules and **fails closed**: if `GET /api/join/policy` cannot be loaded or parsed it behaves as `code` (`client/src/lib/joinPolicy.ts`). Proof coordinates are held in React state only (never storage or the URL) and sent to the server only as the `/api/join/check` pre-check and in the sign-up request body. **Android honours all four rules** (`mobile/src/screens/auth/InviteScreen.tsx` renders by the rule from `joinApi.policyCached()`; it fails closed to `code` like web, and a failed load is not cached, so the next screen retries). The proof position rides through navigation params (Landing → Terms → Location) to the sign-up request body and is never stored or logged on the device. On iOS the location check is wired (`mobile/ios/Podfile` compiles in the `LocationWhenInUse` and `LocationAccuracy` handlers of `react-native-permissions`; `mobile/ios/CoffeeShopMobile/Info.plist` carries the two usage strings; "Precise: Off" is handled like Android's Approximate) and was run on the iOS simulator on 2026-12-02 with location pre-granted or revoked: inside the radius, outside it and permission refused all behave. **Not yet seen by anyone:** the system location prompt itself, the "Precise: Off" path, and a physical iPhone. The iOS bundle id is `com.coffeeshopmobile` (same as Android's application id). An iOS build needs `mobile/ios/CoffeeShopMobile/GoogleService-Info.plist`, registered in Firebase for that bundle id: the file is a member of the Xcode target but **gitignored** (`mobile/.gitignore`), so a checkout without it fails at build time with "Build input file cannot be found" rather than crashing at launch — download it from the Firebase console (`mobile/ios/IOS_SETUP_INSTRUCTIONS.md`). App versions 1.3 and earlier still understand only "code required or not": on a `nearby` server they stop at the code screen, where every code is reported invalid, and on a `nearby_or_code` server they can join with a code only.
- `server/joinPolicy.ts` owns everything: `getJoinPolicy()` (stored rule; no row → derived from `INVITE_GATE_ENABLED`; a row that fails validation → `code`, failing closed), `evaluateJoin()` (the whole rule table, pure), `isNearby()` / `distanceMeters()` (haversine — deliberately not PostGIS).
- Rules: `open`, `code`, `nearby`, `nearby_or_code` (`shared/schema.ts#JOIN_RULES`). `nearby_or_code` means **either** — a valid code wins and is claimed, otherwise the visitor must be inside the venue radius.
- Location is checked **once, at sign-up**, from the body's `joinLatitude` / `joinLongitude`. Those are proof of presence only: never stored, never logged, never copied into the profile location.
- `users.joinedVia` (`open` | `code` | `nearby` | null) is never shown to other users — the sanitizers are allowlists, so it reaches no public or other-user payload; it is only in `GET /api/admin/users` and in the person's own data export (`GET /api/users/me/export`, key `profile.joinedVia`).
- Venue coordinates leave the server only through `GET /api/admin/join-policy`. `GET /api/join/policy` and the admin audit row omit them (and `GET /api/join/policy` also returns `venueName`/`radiusMeters` as `null` unless the rule uses location); `POST /api/join/check` answers yes/no, never a distance. Caveat: because that check answers yes/no and the radius is public, someone determined can recover the venue's position to within metres in a few minutes — a venue must never be a private address.
- **Location can be faked** (mock locations, third-party clients). The nearby rule is a convenience, not access control. coffeeshop.chat itself stays on `code`: its Terms §2.2 name invitations as the 18+ control.
- `GET /api/invite/required` survives for installed app versions and reports `rule !== 'open'`; `POST /api/invite/validate` reports `valid: false` under `nearby` (no code can admit anyone there).

### Server info and API version
- `GET /api/server-info` (public, `Cache-Control: public, max-age=300`) is how an app tells a CoffeeShop server from any other website: `{ software: 'coffeeshop', apiVersion, name, operator, join, features, links }`. `server/serverInfo.ts#buildServerInfo` is the whole shape, pure.
- `shared/constants.ts#API_VERSION` (currently `1`) rises **only** when a change would break an installed app. Additive changes do not raise it. The mobile app mirrors the value in `mobile/src/types/constants.ts` (see the `@shared/*` gotcha).
- The name and operator live in the `server_settings` row `identity` (`shared/schema.ts#serverIdentitySchema`; all three fields optional, blank stored as `null`), edited in the admin Joining tab's "Server" block via `PUT /api/admin/server-identity`. With no row the name is the request's host name. Everything in it is public; the audit row leaves the contact out.
- `features` is read from the modules that own each thing: `notificationService#getPushProjectId()`, `attestation#isAttestationConfigured()` (false for the stub, so a dev server reports `beanEarning: false`), `entitlements#VOICE_NOTES_AVAILABLE`. `join` is `toPublicJoinPolicy()`: venue coordinates never appear.

### Beans Economy (Phase 2a)
- `users.beanBalance` — centibeans integer (1 Bean = 100 cb). The `bean_transactions` ledger is the source of truth; `beanBalance` is a denormalised cache kept in sync by `server/beanLedger.ts#applyBeanDelta`.
- **`server/beanLedger.ts#applyBeanDelta(userId, delta, refType, refId, reason, tx)`** — idempotent ledger write: row-locked `SELECT ... FOR UPDATE` + `UNIQUE(refType, refId, reason, userId)` on `bean_transactions`. Always use this instead of touching `beanBalance` directly.
- **Beans are earn-only — never sold.** The project takes no revenue, so the SSLCommerz purchase flow (`bean_orders`, `/api/me/beans/order`, the web `/beans` store) was removed on 2026-11-29; the only credit path is the duel-finalise earn hook below, and the ledger reasons are just `duel_earn` / `spend_pro`. Do not reintroduce a paid path. Consequences to keep in mind: earning needs device attestation, so **web users and non-store builds (sideloaded test APKs, self-built or third-party clients) can never earn**; and with attestation unconfigured in production, earning is off for everyone.
- **Pro plan prices** (`server/beanLedger.ts#PRO_PLAN_COST_CB`): day 10 / month 300 / year 3,600 Beans — tuned so earning alone can pay for them (a won 5-question duel = 2.25 Beans; cap 50/day → a month of Pro is ~133 won duels). `tests/unit/beanLedger.test.ts` pins that every plan costs no more than the daily cap × its duration. No client calls `POST /api/me/pro/redeem` yet — a redeem UI (web + mobile) is still to be designed.
- **`server/beanEarning.ts`** — duel-finalise earn hook: 25 cb/attempt + 100 cb/win; human duels only (`opponentIsBot === false`); attestation-gated (`earnAttested = true`); 50-Bean (5 000 cb) rolling-24 h cap per user.
- **`POST /api/me/pro/redeem`** — spend Beans to extend Pro (`{ plan: 'day'|'month'|'year', idempotencyKey: string }`); returns `{ tier, proExpiresAt, beanBalance }`; `402` on insufficient Beans.
- **`server/attestation.ts`** — seam for device-integrity checks. Phase 2a: always-valid stub. `initAttestation()` (called at startup in `server/index.ts`) installs a `CompositeAttestationVerifier` that routes `verify()` by platform: `android` → `PlayIntegrityVerifier` (wired when `PLAY_INTEGRITY_SA_JSON` + `ANDROID_PACKAGE_NAME` are set), `ios` → `AppAttestVerifier` (wired when `APP_ATTEST_APP_ID` is set). Any platform with no verifier (and the load-time default) fails closed; in production unconfigured = earning off.
- **`server/playIntegrityVerifier.ts`** (Phase 2b) — Android attestation: `PlayIntegrityVerifier` (injectable `decode`; policy = `PLAY_RECOGNIZED` + `MEETS_DEVICE_INTEGRITY` + matching package + matching nonce + fresh ≤5 min, fail-closed on any decode error) and `makeGooglePlayIntegrityDecode` (real Google Play Integrity API decode via `google-auth-library`).
- **Attestation nonce** — `attestationNonce(userId, duelId)` = `base64url(SHA-256("userId:duelId"))`; computed in `server/duelRoutes.ts` and passed to `verifier.verify(token, platform, userId, nonce)`. Binds each token to exactly one `(user, duel)` pair; replay-safe because Bean earning is idempotent and set-once per duel participant row. The mobile native module computes the same nonce independently (see Mobile section above).
- **Android mobile client** (Phase 2b) — `mobile/src/services/attestation.ts` + `PlayIntegrityModule.kt` wrap the Play Integrity SDK and attach `x-attestation-token` / `x-attestation-platform: android` to `POST /api/duels/:id/answer`. End-to-end Bean earning is pending on-device config and verification (see `mobile/README.md`).
- **`server/appAttestVerifier.ts`** (Phase 2c) — iOS App Attest: `AppAttestVerifier` (per-duel assertion policy behind the composite seam; injected `verifyAssertion` + `AppAttestKeyStore`; checks key→user binding, ECDSA signature over `SHA-256(nonce)`, signCount rollback; fail-closed on any error). `server/appleAppAttest.ts` is the live-Apple glue (`makeAppleAppAttest(appId,{allowDevelopment})`): attestation cert-chain verify delegated to the `node-app-attest` library, plus an in-house assertion verify (CBOR decode + ECDSA over the pre-hashed `clientDataHash`); also holds the `get/setAppAttestConfig` route-config singleton. iOS sends `x-attestation-token = base64(JSON{keyId, assertion})` + `x-attestation-platform: ios`.
- **`server/iosAttestationRoutes.ts`** (Phase 2c) — `POST /api/attestation/ios/challenge` (issues a one-time challenge) + `POST /api/attestation/ios/register` (verifies attestation, binds device key to user). Both auth + CSRF + rate-limited; return `503` when `APP_ATTEST_APP_ID` is unset.
- Beans are **non-transferable** (see `docs/08_security/04_privacy_and_gdpr.md` §10 for rationale). Gift Pro is deferred.
- `scripts/setup-test-db.sh` adds the `bean_balance >= 0` CHECK constraint to the test DB after `db:push`.

### Friends (mutual-consent social graph)
- `shared/schema.ts`: `friendships` table — `requesterId`, `addresseeId`, `status` (`pending`|`accepted`|`declined`), `createdAt`, `respondedAt`; `unique(requesterId, addresseeId)`. A friendship = a row in **either** direction with `status='accepted'`. Mutual-consent (request → accept), **separate** from the one-way `userFavorites` bookmark. `sendFriendRequestSchema`.
- `server/friendRoutes.ts#registerFriendRoutes` — 7 endpoints, all keyed by the **other user's id** (never an internal friendship-row id): `POST /api/friends/requests`, `POST /api/friends/requests/:userId/accept`, `POST /api/friends/requests/:userId/decline`, `DELETE /api/friends/:userId`, `GET /api/friends`, `GET /api/friends/requests`, `GET /api/friends/status/:userId`. (accept/decline take the requester's user id — the `id` from `GET /api/friends/requests` — resolved server-side via `getDirectedFriendship(requester, me)`.)
- **Rules**: registered-only on **both** ends (`403 "Register to add friends"`); block/ignore-integrated — ignoring a user **breaks** any friendship (`storage.ignoreUser` calls `deleteFriendship`), and requests are refused across an ignore **either direction** (`403`); silent-decline tombstone — a declined row makes a re-request a silent no-op (no re-ping); `friendRequestLimiter` (30/hr, `server/security.ts`); `FRIENDS_CAP = 500`.
- **No location/presence in friend payloads**: `sanitizeFriendUser` strips latitude/longitude **and** `lastActive` (presence) — friend lists/requests expose profile + `isPro` + public `interests` (no coordinates, distance, or last-seen).
- **Web UI**: `client/src/pages/friends.tsx` (list / requests tabs + empty states) + `client/src/components/friends/AddFriend.tsx` (4-state affordance, `none`/`pending_out`+cancel/`pending_in` accept-decline/`friends`). The `AddFriend` control is surfaced on the **active-users row**, the **chat header** (`ChatWindow`), the **duel-results** screen (uses `result.opponentId`), plus a Friends entry in the Profile tab. Data via `client/src/lib/friendsApi.ts`.
- **Mobile UI**: `mobile/src/screens/main/FriendsScreen.tsx` + `mobile/src/components/AddFriend.tsx` + `mobile/src/services/friendsApi.ts` mirror the web feature (no location/presence; `AddFriend` on discovery rows; a "Friends" entry in Settings).

### Trivia Badges
- `shared/schema.ts`: `user_category_stats` table (PK `(userId, interest)`) — `answerCount`, `correctCount`, `duelsPlayed`, `lastQualifyingDuelAt`. Written only from **human-duel** answers (`isBotOpponent === false`, non-null `opponentId`) on duel settlement/expiry; bot-duel and reveal-only rows never count. `server/migrations/backfillCategoryStats.ts` self-heals the table (`CREATE TABLE IF NOT EXISTS`) and one-time backfills it from historical `duel_answers` on an empty table, mirroring the `renameUserRatingsConstraints.ts` self-healing-migration pattern.
- **Read-time derivation, never stored**: `server/badges.ts#computeBadges` evaluates each category row against `BADGE_MIN_ANSWERS` / `BADGE_MIN_ACCURACY` / `BADGE_ACTIVE_WINDOW_DAYS` (`server/badgeConfig.ts`, all env-overridable, defaults 100 / 0.8 / 30) at request time — a threshold change or a lapsed 30-day window takes effect immediately, no recompute job. Badges are **registered-only** (`computeBadges` returns none for anonymous users) on all public surfaces.
- `BADGE_NAMES` (`shared/constants.ts`) maps each `INTERESTS` key to its display title (e.g. `Technology` → "Tech Genius"); the API always carries the `interest` key, never the display name, so renaming a badge is a one-file edit.
- **Fail-soft**: `getBadgesForUsers` (the sole read-path DB touch) catches errors and returns an empty map so discovery/friends/profile never 500 because of badges.
- Discovery (`GET /api/users/active`) sorts active badge-holders first, then match %, then distance; `primaryBadge`/`badgeCount` are added to its sanitized payload, `GET /api/users/:id`, and friend payloads (`sanitizeFriendUser`); `GET /api/users/:id` also includes the full `badges` array.
- **`GET /api/me/badges`** (`server/badgeRoutes.ts`) — own-progress endpoint: per-category `answerCount`/`correctCount`/`accuracy`/`duelsPlayed`/`lastQualifyingDuelAt`/`state` (`active`/`dormant`/`none`) plus the live thresholds; ignores registration (an anonymous user sees honest progress client-side) — separate from the registered-only public badge fields above.
- **Web UI**: `client/src/components/badges/BadgeChip.tsx` (inline chip) + `BadgeProgress.tsx` (own-progress cards), mounted in `ActiveUsersTab`, `ChatWindow`, `user-action-dialog`, and `ProfileTab`.
- **Mobile UI**: `mobile/src/components/BadgeChip.tsx` + `BadgeProgress.tsx` + `mobile/src/services/badgesApi.ts`, mounted in `UserCard` and `ProfileScreen`.

### API Response Pattern
```typescript
// Success
res.json({ data })
// Error
res.status(4xx).json({ message: 'Error description' })
```

## Gotchas
- **Env load order**: `server/index.ts` imports `./loadEnv` *first*, before `./db`. ESM hoists imports, so `dotenv.config()` must run in a side-effecting module imported ahead of `./db` — otherwise `db.ts` throws on an unset `DATABASE_URL`.
- **DB driver auto-switches** (`server/db.ts`): Neon serverless (WebSocket) driver when `DATABASE_URL` matches `neon.tech` etc., otherwise standard `pg` for local Postgres. `db` is typed as `NeonDatabase<typeof schema>` so both drivers keep full schema inference.
- **Privacy**: production logs must never contain PII (GPS coords, city/country, username↔location). IPs are SHA-256 pre-hashed by middleware; coordinates rounded to 0.001°.
- **Migrating an existing trivia DB (Phase 1):** the Phase 1 schema adds new `trivia_questions` columns + a `UNIQUE(normalized_hash)` index + the `user_question_history` table. Two gotchas: (1) the backfill needs the `normalized_hash` **column to exist first**, so it runs *after* the columns are added, not before; (2) `npm run db:push` prompts an interactive "truncate table?" question when adding the unique constraint and **fails non-interactively** (no TTY) — don't rely on it for this migration in scripts/CI. Correct order on a populated DB:
  1. Add the columns + non-unique indexes + `user_question_history` (via `db:push` answering **No** to any truncate prompt, or apply the equivalent `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS` SQL directly — names/types must match `shared/schema.ts`).
  2. `npm run backfill:trivia:hash` — computes hashes, keeps the oldest row per hash, and NULLs the hash on deactivated duplicates (`isActive=false`, `status='rejected'`).
  3. `CREATE UNIQUE INDEX trivia_questions_normalized_hash_uq ON trivia_questions (normalized_hash);` — now safe (distinct hashes; NULLs allowed).

  On a fresh/empty DB the order doesn't matter (no existing rows). The test DB (`scripts/setup-test-db.sh`) is always clean so it pushes directly. The dev DB was migrated this way on 2026-06-01 (150 questions, 0 duplicates).

- **Renaming a unique constraint on a populated table (e.g. the `user_ratings` rename, 2026-06-03):** giving an existing `unique()` an explicit name makes `db:push` want to **DROP the old-named constraint and ADD the new-named one** — and adding a unique constraint to a table with rows triggers the same interactive "truncate?" prompt that fails without a TTY (and the drop-then-add briefly leaves the table with no uniqueness guard). On a populated DB, do the rename **in place** instead — instant, prompt-free, keeps the backing index — then `db:push` sees matching names and won't touch it:
  ```sql
  ALTER TABLE user_ratings RENAME CONSTRAINT "user_ratings_ip_address_rated_user_id_unique" TO "user_ratings_ip_user_uq";
  ALTER TABLE user_ratings RENAME CONSTRAINT "user_ratings_conversation_partner_id_rater_id_rated_user_id_uni" TO "user_ratings_convo_uq";
  ```
  (The second old name is Postgres's 63-char truncation of `user_ratings_conversation_partner_id_rater_id_rated_user_id_unique`.) This rename is now **applied automatically at server startup** by `server/migrations/renameUserRatingsConstraints.ts` (idempotent + advisory-lock-guarded; runs on every boot, no-ops once applied), so production self-heals on the next deploy — no manual step needed. The same module can be run standalone (`npx tsx server/migrations/renameUserRatingsConstraints.ts`) and the SQL above is exactly what it does. A fresh DB (incl. the test DB) creates the new names directly. **General rule for future constraint renames on populated tables: do them in place (RENAME CONSTRAINT), not via `db:push`.**

- **`db:push` always reports "Changes applied" even with no real diff:** drizzle-kit re-emits composite `unique().on(...)` constraints (`user_ratings_*_uq`, `bean_tx_idem_uq`) and array-column defaults (`trivia_questions.tags`) on every run — a known drizzle-kit diff limitation. The drop+add nets to the same state and is harmless; it does **not** indicate pending schema drift.

- **Web: a user session and an admin session can coexist in one browser, each with its own CSRF token.** `client/src/lib/queryClient.ts#apiRequest` therefore keeps two token slots and picks by URL: `/api/admin/*` uses the admin page's (`setAdminCsrfTokenGetter` / `setAdminCsrfTokenRefresher`), everything else the user's. With a single shared slot the user's token overwrote the admin's and **every admin save answered 403** ("Your admin session has expired") for an admin also signed in as a user (found on production 2026-12-04). For the same reason an admin `401` must not call the user's session-expired handler — that would sign the regular user out (an anonymous account is then gone for good). Pinned by `tests/unit/queryClient.test.ts`.

- **Web toasts have ONE store (`client/src/hooks/use-toast.ts`); `components/ui/use-toast.ts` is only a re-export.** It was once a full second copy with its own store that no `<Toaster>` rendered, so no toast raised from the admin panel ever appeared. Never turn it back into a copy. Pinned by `tests/unit/toastStore.test.ts`.

- **Never hardcode the admin panel's address in the client, `shared/`, `robots.txt` or docs.** It is the server setting `ADMIN_PANEL_PATH`; anything in `client/` or `shared/` ships to every visitor in the bundle (the old fixed path was readable there and in `robots.txt` all along). Admin pages link with `adminPanelUrl(...)` from `client/src/lib/adminPanelPath.ts`; server code calls `adminPanelPath()`. `tests/unit/adminPanelPath.test.ts` pins this.

- **Web push service worker is config-less in git:** `client/public/firebase-messaging-sw.js` carries NO Firebase values; the client passes the public config via the SW registration query string. The compat SDK version pinned in its two `importScripts` URLs must match the installed `firebase` npm major (currently `12.19.0`; check `npm ls firebase`).

- **Never let a single `db:push` both drop a table and create one:** drizzle-kit then asks interactively whether it is a rename, `--force` does not answer that prompt, and the no-TTY production `migrate` step fails. This bit joining rules: `server_settings` (new) arrived while `bean_orders` (removed in #108) still existed. Deploy the drop first, or create the new table by SQL.

- **Mobile `@shared/*` value imports need a hand-mirrored dir:** `mobile/babel.config.js` maps `@shared` → `mobile/src/types` at runtime, while `mobile/tsconfig.json` maps `@shared/*` → `../shared/*` for type-checking — the two point at different places. Type-only imports resolve fine either way, but a **value** import from `@shared/*` (a constant, an enum, anything that exists at runtime) needs a physically-present counterpart under `mobile/src/types/`, or Metro fails to bundle it. This is why `mobile/src/types/constants.ts` mirrors `BADGE_NAMES` (same pattern already used there for `INTERESTS`/`AGE_RANGES`/`GENDERS`). Keep any new shared runtime constant in sync in both places.

- **Zod 4: a `.default()` survives `.partial()` / `.optional()`** (migrated from Zod 3 on 2026-12-01). In Zod 3 an absent optional key stayed absent; in Zod 4 the inner default is applied, so `insertTriviaQuestionSchema.partial()` parsed `{}` to `{ isActive: true }` — every admin edit of a deactivated trivia question would have silently re-activated it. `updateTriviaQuestionSchema` therefore re-declares `isActive` without a default, and `tests/unit/schemaContracts.test.ts` pins it. **Any future "update" schema derived from an insert schema with defaults must do the same.** Other Zod 4 differences that apply here: `ZodError.errors` is gone (use `.issues`), and `.uuid()` is RFC-strict (version 1–8 + variant bits, plus the nil UUID) — fine for `gen_random_uuid()` ids, but a hand-written id such as `11111111-1111-…` is now rejected, so never seed fixed non-RFC ids. `drizzle-zod` must stay ≥ 0.8 for Zod 4.

- **`overrides` pins `@grpc/grpc-js`** (`package.json`): the `firebase` web SDK bundles Firestore, which requires a gRPC line with open high advisories and has no patched release. The app only imports `firebase/app` + `firebase/messaging` in the browser, so the pin changes nothing that ships — it just keeps `npm audit --audit-level=high` (a CI gate) meaningful. Remove it when `firebase` depends on `@grpc/grpc-js` ≥ 1.13.6.

- **`friendships` table can be missing on DBs that predate the Friends feature:** the `friendships` table (`shared/schema.ts`) was added with the Friends graph; a database created before that migration won't have it, and **every `/api/friends*` endpoint then 500s** with `relation "friendships" does not exist` (the failure is generic — `"Failed to send request"` / `"Failed to load friends"` — so check the server log for the Drizzle error). Fix: run `npm run db:push` (the table is new + empty, so creating its `friendships_pair_uq` unique constraint + indexes is prompt-free), or create it directly from the schema. Verify it exists wherever the app is deployed. A fresh/test DB already has it.

- **Production Docker deploy — three bugs that stop the bundled stack from ever booting (all fixed 2026-07-09, first real Hetzner/Contabo deploy):**
  1. **esbuild self-exec bundling trap (the nasty one).** Several `server/migrations/*.ts` (and `server/fetchTriviaFromAPI.ts`, `server/seedSupportFaqs.ts`) end with a standalone-CLI guard `if (import.meta.url === \`file://${process.argv[1]}\`) { …; process.exit() }`. `npm run build` esbuild-bundles every server module into one `dist/index.js`, so inside the bundle `import.meta.url` **equals** `file://${process.argv[1]}` → the guard is **true**. When `server/index.ts` dynamically imports a startup migration (e.g. `renameUserRatingsConstraints`), that block self-runs and calls `process.exit(0)` — the server exits cleanly (code 0, no error) right after the migration, never reaching `listen()`. Invisible in dev/tsx (each file has its own URL) and in tests. Fix: `server/index.ts` sets `process.env.GEOWHISPER_EMBEDDED = "1"` before the dynamic imports, and every such guard is now `if (!process.env.GEOWHISPER_EMBEDDED && import.meta.url === …)`. **No self-referential check can escape a bundle — any new file with this CLI-guard pattern must add the `!process.env.GEOWHISPER_EMBEDDED &&` prefix.**
  2. **`db:push` needs `--force` in the container.** `drizzle-kit push` always prints an interactive confirmation (and re-emits phantom composite-constraint diffs every run — see the earlier gotcha), which EOFs → exit 1 in the no-TTY `migrate` service, even on a fresh DB. `docker-compose.prod.yml`'s migrate command is `npm run db:push -- --force`.
  3. **`/app/logs` EACCES.** The production winston File transport (`server/logger.ts`) writes to `process.cwd()/logs`; `/app` is root-owned (COPY runs as root) but the runtime is `USER node`, so `mkdir /app/logs` throws EACCES and crashes the app. The `Dockerfile` now does `mkdir -p /app/logs && chown node:node /app/logs` before `USER node`. Symptom trap: once this is fixed, a *later* fatal error goes to the (now-writable) `/app/logs/app.log` instead of stdout — `docker cp geowhisper-app-1:/app/logs/app.log` to read it.

- **`react-native-audio-recorder-player` v4 default-exports a singleton, not a class:** v3 exported the class (`new AudioRecorderPlayer()`); v4 exports a ready-made instance, so `new` on it throws `TypeError: constructor is not callable` — at *render* time, crashing the whole screen. This crashed `ChatScreen` (reached from both the Chats and Discover tabs) from the v4 bump until 2026-07-15. `mobile/src/hooks/useAudioPlayer.ts` / `useAudioRecorder.ts` now import the instance directly, and `mobile/src/hooks/audioHooks.test.tsx` pins it. **`tsc` had been reporting this the whole time (`TS2351: not constructable`) and it was ignored — mobile type errors are load-bearing, don't let them accumulate.** Jest needs `transformIgnorePatterns` for `react-native-audio-recorder-player|react-native-nitro-modules` plus `mobile/__mocks__/react-native-fs.js` (RNFS builds a `NativeEventEmitter` at import time and throws under Jest). `react-native-vector-icons` (added for the emoji → MaterialCommunityIcons swap) ships the same untranspiled-ESM shape and is in the same `transformIgnorePatterns` allowlist — any test that transitively renders a component importing a per-family submodule (e.g. `react-native-vector-icons/MaterialCommunityIcons`) needs it there too. It also ships no bundled TypeScript types, so `mobile/src/types/vector-icons.d.ts` ambiently declares `react-native-vector-icons/MaterialCommunityIcons` to avoid a `TS7016` per call site.

- **Drizzle wraps Postgres errors — never test `error.code` directly:** since drizzle-orm 0.44 every driver error arrives as a `DrizzleQueryError` with **no `code`** and a message of `Failed query: <SQL>\nparams: <values>`; the real Postgres error (`code`, `constraint`, `detail`) is on `.cause`. A check like `error.code === '23505'` therefore stopped matching after the upgrade and a duplicate username at sign-up or profile update answered **500 instead of 409** (found 2026-12-02; no test covered it). Use `server/pgErrors.ts#isUniqueViolation(error, 'username')`. Second trap in the same shape: logging the raw error prints the query's **parameters** — for a `users` row that is the username and profile coordinates — so log `describeDbError(error)` instead. Pinned by `tests/integration/duplicateUsername.test.ts` and `tests/unit/pgErrors.test.ts`.

- **Express route order — `/api/posts/:id` must stay registered AFTER `/api/posts/local` and `/api/posts/global`:** Express matches in registration order, so a `:id` param route placed first swallows the literal feed routes and 404s the entire feed. `tests/integration/postDetails.test.ts` pins the ordering.

- **`user_interests` has no DB-level uniqueness (only non-unique indexes on `userId`/`interest`), so any consumer that fans it out via a raw LEFT JOIN must de-dupe itself:** `storage.getUserInterests`/`setUserInterests`/`updateUserInterests` all de-dupe via `Array.from(new Set(...))`, but the discovery-query builders (`getUsersWithinRadius`, `getMatchCandidates`, `getUsersByDistrict`, `getUsersByCity` in `server/storage.ts`) build each user's `interests` array by pushing every joined row and do **not** de-dupe — so a stale duplicate `(userId, interest)` row (e.g. from before `POST /api/users/anonymous` / `PUT /api/users/profile` de-duped their input, fixed 2026-07-17) surfaces as a repeated interest on that user's discovery card. Two concrete symptoms this caused: a React duplicate-key warning on interest chips (`mobile/src/components/UserCard.tsx` / `ProfileSection.tsx`, now defensively de-duped at the render site too) and `GET /api/users/active`'s `matchPercentage` exceeding 100 (see `server/matchService.ts#calculateInterestMatchPercentage`, which fixed the formula to be Set-based end-to-end instead of just capping the symptom).

- **One-shot migrations that must never re-run are gated by the `app_migrations` marker table:** a startup migration that is *not* naturally idempotent (e.g. a one-time backfill or a destructive cleanup) records its name in `app_migrations` on success and no-ops on every later boot if the marker is present — `server/migrations/backfillPostLocationSnapshot.ts` (the `(0,0)` Null-Island cleanup + location-snapshot backfill) is the exemplar. Naturally-idempotent migrations (`CREATE TABLE IF NOT EXISTS`, `RENAME … IF … `, `ADD COLUMN IF NOT EXISTS`) don't need the marker — they self-detect. Each startup migration also takes a transaction-scoped `pg_advisory_xact_lock` so concurrent boots serialise; the keys are `8472013001`–`8472013006` (**001–006 now taken**: rename-ratings, moderation-schema, category-stats, bean-balance-check, post-location-snapshot, normalize-demographics). A new one-shot migration picks the next free key and adds its own `app_migrations` marker.

## AI Trivia Generation (Phase 2)

Generation is a **local developer workflow** — it does NOT run on the server and uses no API keys. It drives the `claude` and `codex` subscription CLIs installed on the developer's machine.

**Flow:**
1. `npm run generate:trivia:ai` — identifies thin interest×difficulty cells, drives both CLIs to produce candidate questions, cross-verifies them against each other, and writes a batch JSON to `data/ai-trivia-*.json`.
2. Spot-check the batch and use the admin review queue to clear any `pending_review` items.
3. `npm run import:trivia:ai <batch.json>` — imports the batch into `triviaQuestions` with source/status metadata; safe to re-run (deduplication via `normalized_hash`).

**Tiering logic:** both-approve high-confidence → `status=published, source=ai:consensus`; disagreement or low confidence → `status=pending_review`; both-reject → dropped.

**Extensibility:** `server/ai/questionProvider.ts` defines a `QuestionProvider` abstraction that leaves a hook to swap in a metered-API provider server-side in a future phase without touching the orchestrator.

## Environment Variables

Required:
- `DATABASE_URL` - PostgreSQL connection string

Optional:
- `ALLOWED_ORIGINS` - CORS whitelist (comma-separated). Also gates the production HTTPS redirect: a `Host` header not on this list is not reflected into `Location` (open-redirect guard) — add your production domain(s) here.
- `CANONICAL_HOST` - host the production HTTPS redirect falls back to when the incoming `Host` is not in `ALLOWED_ORIGINS` (default `coffeeshop.chat`)
- `NODE_ENV` - development/production
- `SESSION_TTL_DAYS` - session lifetime in days, applied to **both** the DB `anonymous_sessions.expiresAt` and the `sessionToken` cookie `maxAge` (default `30`). Both derive from a single `SESSION_TTL_MS` constant in `server/routes.ts` so the DB expiry and the cookie can never drift apart. Raised from the old 2-hour lifetime (founder decision 2026-07-16) so returning registered users aren't bounced back through the closed-beta invite gate every couple of hours. NaN-safe: an unset or unparseable value falls back to `30`.
- `SIGNUP_LIMIT_PER_HOUR` - sign-up attempts allowed per hour from one IP address at `POST /api/users/anonymous` (default `5`; `server/security.ts#signupLimitPerHour`). Every attempt counts, refused ones included (taken username, wrong invite code). Everyone on one shared address (a venue's Wi-Fi) shares the budget, so a server that expects that should raise it (about `30`); coffeeshop.chat keeps the default. Only a positive whole number is accepted — anything else keeps `5` — and the startup log states the value in force (`Sign-up limit: …`) and flags an ignored value. Read once at module load, so a change needs a restart.
- `ADMIN_PANEL_PATH` - address of the admin panel (default `/admin`; `server/adminPanelPath.ts`). One path segment of letters, digits, `-` and `_`, at most 64 characters; a missing leading slash or a trailing slash is forgiven, anything else (and `/api`, `/ws`, `/assets`) keeps the default. The startup log says which case applies (`Admin panel: …`) but never prints a custom value. The client does not know the address: the server adds `<meta name="admin-panel-path">` only to the page served at that address, and the router registers the admin routes only when the tag is present. Emailed admin links and `scripts/createAdmin.ts` read the same setting. Read per request/call, but a change still needs a restart to reach the container. A hurdle against scanners, not access control.
- `BACKUP_AGE_RECIPIENT` / `BACKUP_ALLOW_PLAINTEXT` - read by `deploy/backup.sh` from `.env.production`, not by the app. The first is the `age` **public** key the nightly production dump is encrypted to (`geowhisper-*.sql.gz.age`); the private key is kept off the server and is the only way to restore. With neither set the script refuses to run rather than write a readable dump; `BACKUP_ALLOW_PLAINTEXT=yes` is the explicit opt-out. Pinned by `tests/unit/backupScript.test.ts`, which runs the script against stand-ins for `docker`, `rclone` and `age`.
- `IP_HASH_SECRET` - secret pepper for HMAC IP pseudonymization (GDPR). Generate with `openssl rand -hex 32`. If unset, a process-local random key is used (hashes stay non-reversible but are not stable across restarts). Set it in production so IP-pattern detection survives restarts.
- `RESEND_API_KEY` - email via Resend (verification, magic links, password reset). Email is enabled only when this is set (`isEmailConfigured()`). Pair with `FROM_EMAIL` (a verified Resend sender/domain) and optionally `APP_URL` (base URL embedded in email links; default `http://localhost:5000`).
- `APP_ATTEST_APP_ID` - iOS App Attest App ID (`<TeamID>.<bundleId>`, Phase 2c). Presence enables iOS attestation + the `/api/attestation/ios/*` endpoints (registered-users-only via auth+CSRF); absence → endpoints `503` and iOS Bean earning stays OFF (fail-closed).
- `APP_ATTEST_ALLOW_DEVELOPMENT` - `true` accepts dev/TestFlight attestations; forced off in production regardless of value (default off).
- `ANDROID_CERT_SHA256_FINGERPRINTS` - comma-separated SHA-256 signing-cert fingerprints (colon-hex, uppercase) published in `GET /.well-known/assetlinks.json` for Android App Links (so emailed magic links open the app). Entries are trimmed and empties dropped; when unset the current **debug-signing** cert (`FA:C6:…:3B:9C`, hardcoded in `server/wellKnown.ts`) is served. The route is public (no auth/CSRF/rate-limit — Google's verifier fetches it) and `Cache-Control: public, max-age=3600`. **APPEND** the founder-held upload-keystore fingerprint (and any Play App Signing re-signing fingerprint) here when it lands — do not replace the debug one while debug installs still exist.
- `FIREBASE_*` - push notifications (see `.env.example`)
- `VITE_FIREBASE_API_KEY` / `VITE_FIREBASE_AUTH_DOMAIN` / `VITE_FIREBASE_PROJECT_ID` / `VITE_FIREBASE_STORAGE_BUCKET` / `VITE_FIREBASE_MESSAGING_SENDER_ID` / `VITE_FIREBASE_APP_ID` / `VITE_FIREBASE_VAPID_KEY` - web push (client build-time). Web push is OFF unless ALL are set. Add a Web app + Web Push certificate (VAPID) in the existing Firebase project; the server needs no new credential (the existing `firebase-admin` sends to web tokens). The service worker (`client/public/firebase-messaging-sw.js`) reads this public config from its registration query string. Manual on-device verification: `docs/01_development/06_api_and_websocket.md`.
- `VITE_ENABLE_VOICE_NOTES` - web voice-notes feature flag (client build-time). Voice ships **disabled** at launch (Phase 1): the composer mic and the incoming-voice-note banner render only when this is exactly `"true"` (default off). Mirror on mobile via `VOICE_NOTES_ENABLED` in `mobile/src/config/features.ts`. Independent of the client flag, voice is fail-closed **server-side** via `server/entitlements.ts#hasVoiceAccess` (returns `false` in Phase 1), which gates both the `voiceNote*` signaling and the legacy audio-message path.
- `TRIVIA_MIN_PER_CELL` - minimum questions per interest/difficulty cell before `trivia:stats` emits a coverage warning, and the default per-cell generation floor (default `20`)
- `TRIVIA_FLOOR_EASY` / `TRIVIA_FLOOR_MEDIUM` / `TRIVIA_FLOOR_HARD` - per-difficulty generation floors (each defaults to `TRIVIA_MIN_PER_CELL`). A cell is "thin" (and gets AI generation) when it sits below the floor for its **own** difficulty, so the three can target a difficulty ratio independently — e.g. `300/200/100` for a 3:2:1 easy:medium:hard pool. A floor of `0` means that difficulty is never thin (left untouched). Used by `scripts/fill-ratio-targets.sh`.
- `TRIVIA_SESSION_IDLE_HOURS` - hours a TriviaBot game session may sit idle before the 5-minute sweep in `server/index.ts` auto-completes it (default `24`). Idle-swept sessions are marked `status='expired'` (vs `'completed'` for a user-ended round via `endGameSession`); keeping the window at 24h means a late answer within a day is still scored against the live session, and answering a sweep-expired round returns an explanatory "that round expired" reply (the copy interpolates this value, so it can't drift). `server/triviaConfig.ts#SESSION_IDLE_HOURS`.
- `DUEL_QUESTION_COUNT` - number of questions per duel run (default `5`)
- `DUEL_QUESTION_TIMER_SECONDS` - per-question time window for speed scoring (default `15`)
- `DUEL_TURN_WINDOW_HOURS` - hours before an unanswered duel expires (default `24`). On expiry, if exactly one player completed their run and the other never played, the finisher is recorded as the winner (a **forfeit win** — outcome only; Glicko/W-L are untouched so an absent opponent can't be farmed). Neither/both unfinished → no-contest draw; bot duels never forfeit. An explicit `category` on `POST /api/duels` is strict (no off-category backfill).
- `DUEL_MAX_OPEN_PER_OPPONENT` - max simultaneously-open (non-terminal) duels one challenger may have against the **same** opponent before `POST /api/duels` returns `429` (default `3`). Anti-spam guard; bot/practice duels are exempt. (Not an env var but documented here with its API: the `vsBot` request param on `POST /api/duels` — zod default `false` — forces a practice duel against the DuelBot and skips matchmaking entirely, distinct from `allowBot` which only *permits* a bot as a matchmaking fallback; `400` if combined with `opponentId`.)
- `DUEL_BASE_POINTS` - base points awarded for a correct answer (default `100`)
- `DUEL_SPEED_BONUS` - max additional points awarded for answering quickly (default `100`)
- `MATCHMAKING_BASE_BAND` - Glicko rating band for human-first matchmaking (default `150`)
- `GLICKO_DEFAULT_RATING` - starting Glicko rating for new players (default `1500`)
- `GLICKO_DEFAULT_RD` - starting Glicko rating deviation for new players (default `350`)
- `BADGE_MIN_ANSWERS` - minimum human-duel answers in a category before a trivia badge can go active (default `100`)
- `BADGE_MIN_ACCURACY` - minimum accuracy (0–1) in a category required alongside `BADGE_MIN_ANSWERS` (default `0.8`)
- `BADGE_ACTIVE_WINDOW_DAYS` - days since the category's last qualifying duel before an otherwise-earned badge goes dormant (default `30`)
- `AI_PUBLISH_CONFIDENCE` - 0–1 threshold above which AI-generated questions auto-publish as `source=ai:consensus` (default `0.85`)
- `AI_BATCH_PER_CELL` - number of candidate questions to generate per interest×difficulty cell (default `10`)
- `AI_CONCURRENCY` - outer fan-out cap (max concurrent CLI calls) during a generation batch (default `12`); kept ≥ the sum of the per-provider caps below
- `AI_CLAUDE_CONCURRENCY` / `AI_CODEX_CONCURRENCY` - per-provider in-flight CLI caps (defaults `6` / `3`). Each provider self-throttles independently. NOTE: high Claude concurrency over a sustained multi-pass run can exhaust the hourly Claude subscription balance (8 did) — keep modest for long fills; `scripts/fill-floor-categories.sh` defaults to a conservative `3`/`4`.
- `AI_CLAUDE_MODEL` - optional Claude model tag passed to the `claude` CLI (e.g. `claude-opus-4-5`). Default empty → the CLI uses its account-default model; set only to pin a specific, supported model.
- `AI_CODEX_MODEL` - optional Codex model tag passed to the `codex` CLI. Default empty → account-default model (availability is account-specific; e.g. `gpt-5.1-codex` is rejected on a ChatGPT-account Codex). Set only to pin a supported model.
- `AI_TOPOLOGY` - generation provider topology (default `cross`). `cross` = both models author every cell AND cross-verify every candidate (dual-approve consensus; ~2× calls split evenly). `gen-validate` = one model authors, the other is the **sole validator** — concentrates the heavy per-candidate verification (~20× more calls than authoring) on the validator to spare the author's balance. Still cross-model, but a single validator vote, so weaker than `cross`; output is tagged with a distinct `source` (`ai:codex-validated` / `ai:claude-validated`) so a later cross-verify sweep can find and re-check it. `claude-dual` = single-vendor variant of `gen-validate` that runs **both roles on the Claude CLI** with different models (`AI_GEN_MODEL` authors → `AI_VALIDATE_MODEL` validates; source `ai:opus-validated`); used by `scripts/fill-easy-400.sh`. All load lands on the Claude subscription, so keep the per-role caps small (their sum is the live Claude in-flight count).
- `AI_GENERATOR` - in `gen-validate` topology, which model authors (default `claude` → Codex validates, source `ai:codex-validated`; `codex` → Claude validates, source `ai:claude-validated`). Pair the per-provider concurrency caps to the topology — give the validator the high cap (it does the bulk) and the author a low one. `scripts/fill-ratio-targets.sh` defaults to Claude-generate / Codex-validate at `2`/`8`. (Ignored when `AI_TOPOLOGY=claude-dual`.)
- `AI_GEN_MODEL` / `AI_VALIDATE_MODEL` - in `claude-dual` topology only, the Claude model tags for the author / validator roles (defaults `sonnet` / `opus`). Passed to the `claude` CLI's `--model`.
- `AI_GEN_CONCURRENCY` / `AI_VALIDATE_CONCURRENCY` - in `claude-dual` topology only, per-role in-flight Claude CLI caps (defaults `1` / `2`). Both hit the same subscription, so their **sum** is what counts against the hourly limit — keep it small (the validator does the bulk, so it gets the larger cap).
- `FREE_PRO_UNTIL` - ISO-8601 instant; while in the future, all users get Pro *feature access* for free (launch-window stand-in for monetization). Unset/empty/past = off. `server/entitlements.ts#hasProAccess()` is the feature gate; `isPro()` stays the real-Pro **badge** signal; `effectiveSelfEntitlement()` drives the own-user payload. The lazy-reset in `getUserBySessionToken` clears leftover ghost mode once the window closes.
- `VOICE_ICE_SERVERS` - JSON array of `RTCIceServer` objects for bootstrapping P2P voice-note WebRTC connections; served to authenticated clients via `GET /api/voice/ice-servers`. Unset/empty → STUN-only default (`stun:stun.l.google.com:19302`). Set to a JSON array including TURN credentials for reliable connectivity behind strict NAT (provisioning TURN is a separate ops task). Parsed by `server/voiceNoteIce.ts#parseIceServers`; malformed JSON falls back to the STUN default.
- `INVITE_GATE_ENABLED` - the **initial** joining rule only, used when nothing is saved: truthy (`"true"`) → `code` (invite code required at `POST /api/users/anonymous`), anything else or unset → `open`. The live rule lives in `server_settings` (`join_policy`) and is changed in the admin panel's Joining tab (`PUT /api/admin/join-policy`, admin session + CSRF token); once an admin saves one, this variable is ignored. See "Joining rules" under Key Patterns. When the rule uses codes, account creation requires a valid `inviteCode` in the request body (single-use; atomically claimed and bound to the new account). Mint codes with `scripts/mintInviteCodes.ts` (see Development Commands above). Distribution no longer has to be fully manual: `POST /api/invite/request` (public, rate-limited 3/hour/IP, always-generic response — no email enumeration) lets a visitor without a code ask for one (it stores nothing when the rule does not use codes); the admin panel's Invite Requests queue (`GET /api/admin/invite-requests` + approve/deny/delete) reviews each one-by-one, and approving mints a code (label `invite-request`) and emails it via Resend when configured, fail-soft to showing the code for manual delivery otherwise. A request from an **already-registered** email writes no queue row (same silent no-op as a duplicate email); the generic response is byte-identical on every path, so no enumeration signal leaks. No new env vars — this reuses the existing invite-code and email plumbing.
