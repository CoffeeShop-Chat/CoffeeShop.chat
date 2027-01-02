# Repository Structure

GeoWhisper is a Node.js monorepo. The server and the React web client share a single `package.json` at the root. The React Native mobile app lives in `mobile/` with its own `package.json`. Shared TypeScript types are published from `shared/`.

```
GeoWhisper/
├── client/               # React / Vite web client
├── server/               # Express backend (Node.js)
├── shared/               # Code shared between client and server
├── mobile/               # React Native mobile app
├── tests/                # Vitest unit + integration tests + helpers
├── migrations/           # Active Drizzle SQL migration files
├── db/                   # Legacy SQL files (not used by drizzle-kit)
├── scripts/              # Standalone Node utility + ops shell scripts
├── docs/                 # This documentation tree
├── .github/workflows/    # CI (ci.yml), CodeQL (codeql.yml), iOS Release build (ios-release.yml)
├── package.json          # Root — web dependencies + npm scripts
├── tailwind.config.ts    # Tailwind v3 config with custom palette tokens
├── vite.config.ts        # Vite config (client build + dev server)
├── vitest.config.ts      # Vitest test runner config
├── eslint.config.js      # ESLint flat config (web/server lint)
├── drizzle.config.ts     # Drizzle Kit config pointing to shared/schema.ts
├── Dockerfile            # Production container image
├── docker-compose.yml    # App + PostgreSQL for local/containerised runs
├── .dockerignore         # Build-context exclusions for Docker
└── tsconfig.json         # Root TypeScript config
```

---

## `client/`

The Vite + React web application.

```
client/
├── index.html            # Vite entry HTML; CSP nonce injection in production
├── public/               # Static assets served as-is (incl. PRIVACY.md, TOS.md)
│                         #   assets/ — Café Quotidien brand marks: icons/ (logo-cup, saucer, city-globe, local-rings, constellation), logo-cup-light/dark.svg, og-card.svg + og-card.png (1200×630 social card; referenced by index.html og:image). Every cup here, favicon.svg and favicon.png (tab icon + browser-notification icon) are written by scripts/renderBrandAssets.mjs — do not edit them by hand
└── src/
    ├── App.tsx            # Root component: providers + Wouter routes
    ├── main.tsx           # ReactDOM.createRoot entry point
    ├── fonts.css          # @font-face rules for our own font copies in assets/fonts/ (OFL; no Google Fonts)
    ├── index.css          # Tailwind directives + CSS custom properties (design tokens)
    ├── contexts/          # React contexts: UserContext, WebSocketContext, ThemeContext
    ├── pages/             # Top-level route components (home, admin, privacy, auth callbacks, …)
                           #   duels.tsx — Trivia Duels surface (hub, finding, gameplay, waiting, results, expired, save-rank)
                           #   friends.tsx — Friends surface (list / requests tabs, empty states; no location or presence)
                           #   ignored.tsx — Ignored people (`/ignored`): the list, Stop ignoring with Undo; helpers in lib/ignoredPeople.ts
    ├── components/        # Feature component groups (auth, chat, feed, admin, …)
                           #   admin/InviteRequestsQueue.tsx — invite-request review queue tab (pending/approved/denied,
                           #     approve/deny/delete actions), wired in pages/admin.tsx
                           #   admin/JoiningSettings.tsx — admin "Joining" tab: rule, venue name, location, radius
                           #   admin/SameNetworkPanel.tsx, BulkBanDialog.tsx, BlockNetworkDialog.tsx, BlockedNetworks.tsx,
                           #     SharedNetworkCaution.tsx — spam-wave tools in the Users tab (and "Same network" on a
                           #     reported user); lib/abuseTools.ts (pure helpers) + lib/abuseToolsApi.ts (requests)
                           #   admin/twoStep/ — the admin second sign-in step: SecondStep.tsx (code / backup code /
                           #     three set-up screens, shown by pages/adminLogin.tsx after the password),
                           #     SecurityDialog.tsx (header "Security": backup codes, new phone), CodeInput.tsx
                           #   admin/ServerIdentitySettings.tsx — "Server" block above the Joining form: name, operator, contact
                           #   onboarding/SignupHold.tsx — shown by pages/home.tsx when the last sign-up was refused as full or by
                           #     the per-address limit: the visitor's choice stamped "kept", countdown + retry, sign-in, "Start over"
                           #   onboarding/TablesFullNotice.tsx — one-line "all tables are full" notice on the sign-up steps
                           #   onboarding/LocationGlyphs.tsx — the three location-option icons (shared by OnboardingFlow + SignupHold)
                           #   onboarding/InviteCard.tsx — invite-code input + validate + "Request an invitation" branch
                           #     (email + optional message + 18+ attestation, posts to POST /api/invite/request); the
                           #     reusable middle extracted from InviteStep.tsx (which is now a thin full-screen wrapper around JoinGate,
                           #     used by OnboardingFlow's fallback invite step). LandingPage.tsx mounts InviteCard
                           #     via JoinGate (rule from GET /api/join/policy through hooks/useJoinPolicy; a rule that cannot be read shows a
                           #     "couldn't load" message with a Try again button, never a guessed rule) in the profile form's place
                           #     until the newcomer passes the rule (code validated or location checked), with an "INVITE ONLY" eyebrow in the marketing header shown only under the `code` rule; the
                           #     join pass (code and/or proof coordinates) threads through home.tsx into OnboardingFlow, which then skips its
                           #     own invite step.
                           #   onboarding/JoinGate.tsx + NearbyCard.tsx — which cards a newcomer sees for the joining rule; "I'm here" location check
                           #   ui/ — shadcn primitives + brand marks: CoffeeMark.tsx (the CoffeeShop mark, a cup that is also a speech bubble: display cut with steam that rises on the landing page, glyph cut in the web app header), StampAvatar
                           #   duels/ — StampAvatar, CountdownRing, VersusBlock (duel-screen primitives)
                           #   friends/ — AddFriend.tsx (4-state inline add-friend affordance, status-driven)
                           #   badges/ — BadgeChip.tsx (inline chip, active-users/chat-header/friend rows),
                           #     BadgeProgress.tsx (own-progress cards; mounted in ActiveUsersTab, ChatWindow,
                           #     user-action-dialog, ProfileTab)
                           #   beans/ — atoms.tsx (BeanGlyph + shared Café Quotidien primitives)
                           #   chat/voiceNote/ — VoiceNoteComposerButton.tsx (mic affordance + sender-state feedback),
                           #     IncomingVoiceNoteBanner.tsx (app-wide accept/decline banner + receiver hook),
                           #     VoiceNoteMarker.tsx (thread outcome bubble — accepted/declined/missed)
    ├── hooks/             # Custom React hooks (useJoinPolicy: the sign-up page's joining rule as loading / ready / unavailable, with a quiet retry)
                           #   useSignupFull.ts — polls GET /api/signup/status every 30 s while the tab is visible
                           #   useVoiceNote.ts — sender-side orchestration: wires recorder + WebRTC sender
                           #     session + state machine + WebSocket signaling; one hook per open conversation
    └── lib/               # Utilities: queryClient, apiClient, analytics, avatar helpers, joinPolicy (joining rule: `loadJoinPolicy` with three tries that reports an unreadable rule instead of guessing one, copy, location check, admin form), serverIdentity (admin form for the server's name and operator), stillSending (drops a temporary chat row once the reloaded history holds the message), profileSection (the feed's "Change" link opens the location settings), errorText (`serverSentence`: the server's own sentence from a refused request, without the status code), accountCopy (sign-out risk, and when "Sign out anyway" deletes the account)
                           #   duelApi.ts — typed fetch helpers for the /api/duels endpoints
                           #   friendsApi.ts — typed fetch helpers for the /api/friends endpoints
                           #   beansApi.ts — bundle catalog (mirrors server) + /api/me/beans order helpers
                           #   voiceNote/ — recorder.ts (MediaRecorder wrapper; injectable deps),
                           #     webrtcVoice.ts (RTCPeerConnection + RTCDataChannel blob transfer; injectable peer factory),
                           #     voiceNoteMachine.ts (pure sender + receiver reducers; no browser/React deps)
```

See [Frontend](./04_frontend.md) for a full breakdown of pages, components, and contexts.

---

## `server/`

The Express API and WebSocket server. All files are TypeScript; `tsx` is used as the dev runtime and `esbuild` for production bundling.

```
server/
├── index.ts              # Thin bootstrap: imports ./instrument, builds the app via createApp(), starts listener + bots + intervals, graceful shutdown
├── app.ts                # createApp() factory — builds the Express app (middleware + routes) without starting the listener (importable by tests)
├── instrument.ts         # Sentry init (env-gated by SENTRY_DSN); imported first by index.ts
├── routes.ts             # ~60 REST endpoints + /ws WebSocket handler
├── adminRoutes.ts        # Admin-only REST endpoints (reports, users, content, trivia)
├── adminAuth.ts          # requireAdmin middleware (admin session validation; refuses a session without the second step)
├── triviaSimilarity.ts   # Reworded-copy check for trivia (same interest + answer, TF-IDF cosine ≥ 0.7), pure
├── triviaSimilarityPool.ts # Loads that check from the DB; createImportGuard() for importers (also refuses leftover HTML codes)
├── triviaImportCategories.ts # OpenTDB / The Trivia API category → interest tables (no mixed general-knowledge categories)
├── triviaText.ts         # Complete HTML-code decoder for imported trivia text
├── appBuild.ts           # X-App-Build on API replies: the built page's main script, so admin tabs open across a deploy reload
├── adminTwoStep.ts       # Admin second sign-in step: pending/confirmed secrets, codes used once, backup codes, finishSession, resetAdminTwoStep
├── adminTwoStepRoutes.ts # Its routes: /api/admin/auth/two-step/* (half-open session) and /api/admin/two-step/* (signed in, CSRF)
├── adminTwoStepSecrets.ts # ADMIN_TWO_STEP_KEY: AES-256-GCM for secrets, HMAC for backup codes, the startup line
├── totp.ts               # Pure TOTP (RFC 6238) + base32 + otpauth:// link
├── storage.ts            # DatabaseStorage class — all data-access logic via Drizzle ORM
├── exportExtras.ts       # The data export beyond profile, posts and messages (friends, ignores, duels, Beans, reports sent…) and the four rules for what may go in
├── db.ts                 # Database connection (auto-detects Neon vs standard pg)
├── security.ts           # Rate limiters, CSRF, sanitization, IP helpers, ban check
├── adminPanelPath.ts     # ADMIN_PANEL_PATH: validation, startup line, the meta tag added to admin pages only
├── logger.ts             # Winston-based logger + security event logging
├── emailService.ts       # Nodemailer / Resend transactional email
├── matchService.ts       # Interest-based user scoring algorithm
├── notificationService.ts# Firebase Admin SDK — FCM push notifications
├── liveConnections.ts    # A person's open live connections, one per device or tab: send to all, replace the same device's, close by sign-in, at most 6; pure but for the sockets
├── pushPresence.ts       # Which live connections said nobody is looking (`appState` frame: app off screen, website tab hidden); wantsPush() decides over all of a person's connections whether a push goes out as well; pure
├── messageReplies.ts     # Replying to one message: resolveReplyTarget() (same conversation only) and withReplyPreviews() (the quote every client is given)
├── messageReplyPreview.ts # Pure: the one-line quote (140 characters; a voice message by kind only) and the id check
├── personCard.ts          # Pure: the facts the app's chat window shows about the other person (distance only inside the discovery radius, on the privacy grid; interests once). Served by GET /api/users/:id/card; app side: mobile/src/components/ChatPersonHeader.tsx, ChatIntroCard.tsx, utils/chatPerson.ts
├── firebaseCredentials.ts # Which Firebase credentials apply (JSON in env, key file, or project id); pure
├── passwordUtils.ts      # bcrypt hashing, password strength validation
├── ipPseudonymization.ts # GDPR-compliant IP hashing middleware
├── loadEnv.ts            # Loads .env before any module is imported
├── initializeTriviabot.ts# Seeds and warms the TriviaBot bot user on startup
├── initializeSupportbot.ts# Seeds and warms the SupportBot bot user on startup
├── botCommands.ts        # What a message to TriviaBot or SupportBot asks for (pure)
├── initializeDuelBot.ts  # Seeds the rating-neutral DuelBot used as async fallback opponent
├── duelConfig.ts         # Tunable duel constants (question count, timer, scoring weights, etc.)
├── duelScoring.ts        # Speed-weighted point calculation for duel answers
├── glickoRating.ts       # Glicko-2 rating algorithm wrapper
├── duelEngine.ts         # Duel lifecycle orchestration (create, answer, complete, expire)
├── duelMatchmaking.ts    # Human-first matchmaking with async bot fallback
├── duelRoutes.ts         # Duel REST endpoints (mounted at /api/duels and /api/me/stats)
├── duelWebSocket.ts      # WebSocket handlers for duelGetQuestion and duelAnswer events
├── friendRoutes.ts       # Friends endpoints (mounted at /api/friends): mutual-consent request/accept/decline/list/status; sanitizeFriendUser strips location + presence
├── inviteCodes.ts        # Closed-beta invite-code gate: isInviteGateEnabled(), generateCode/normalizeCode/formatCode, atomic claim
├── admission.ts          # Sign-up gate: active-account limit plus named holds (slow, review); setHold, pauseEnabled
├── capacityMetrics.ts    # Per-minute [capacity] log line; feeds the slowness watcher (production only)
├── holdAlerts.ts         # One email when an automatic sign-up pause starts or ends
├── slowHold.ts           # Slowness watcher: pure state machine (2 bad minutes hold, 10 good release)
├── reviewHold.ts         # Review watcher: pending/overdue-urgent counts, hold rule, once-a-minute check
├── joinPolicy.ts            # Joining rule: stored policy (server_settings), evaluateJoin, haversine nearby check
├── discoveryOrder.ts        # Order of the people list: match groups, daily shuffle, first-page mix (pure)
├── aroundDiscovery.ts       # Widening of the people list in quiet areas (24-hour snapshot, steps)
├── dangerousSites.ts        # Daily public list of phishing sites, kept in memory; refuses links to them
├── newAccount.ts            # First-day rules (new-conversation cap, no links, post cap), link detection, real-location-change test
├── repeatMessages.ts       # Keyed fingerprints of a message, to refuse the same text sent to many people
├── turnstile.ts            # Sign-up human check (Cloudflare Turnstile): keys, token check, the apps' /human-check page
├── serverInfo.ts         # "About this server": stored identity (server_settings 'identity'), buildServerInfo, GET /api/server-info
├── inviteRequests.ts     # Self-serve invite-request queue: createInviteRequest (dedupe-aware, POST /api/invite/request), listInviteRequests, approveInviteRequest (mints + links a code in one transaction), denyInviteRequest, deleteInviteRequest, markInviteEmailSent, countPendingInviteRequests (for the daily staff email), startInviteRequestCleanup (deletes decided requests after 90 days) — backs the admin review queue in server/adminRoutes.ts
├── reportEvidenceCleanup.ts # Deletes report evidence 90 days after the review: at startup, then hourly
├── badges.ts             # Trivia-badge derivation: computeBadges (read-time, registered-only), badgeStateForRow (own-progress), fail-soft getBadgesForUsers batch lookup, groupCategoryDeltas (write-path helper)
├── badgeConfig.ts        # Env-tunable badge thresholds: BADGE_MIN_ANSWERS/BADGE_MIN_ACCURACY/BADGE_ACTIVE_WINDOW_DAYS
├── badgeRoutes.ts        # GET /api/me/badges — own-progress endpoint (per-category answers/accuracy/state)
├── appAttestVerifier.ts  # iOS App Attest assertion verifier (Phase 2c) behind the composite seam: key→user binding, ECDSA over SHA-256(nonce), signCount rollback
├── appleAppAttest.ts     # Live-Apple glue: attestation cert-chain verify via node-app-attest + in-house assertion verify; get/setAppAttestConfig route-config singleton
├── iosAttestationRoutes.ts # iOS App Attest endpoints: POST /api/attestation/ios/challenge + /register (auth+CSRF+rate-limited)
├── voiceNoteWebSocket.ts # P2P voice-note signaling relay + outcome marker writer
│                         #   (relays SDP/ICE between peers; no audio; deps injected for tests)
├── voiceNoteIce.ts       # parseIceServers(): parses VOICE_ICE_SERVERS env → RTCIceServer[];
│                         #   STUN-only default; fail-soft on malformed JSON
├── triviaGameEngine.ts   # Trivia question selection, answer parsing, scoring
├── triviaConfig.ts       # Shared trivia constants (min-per-cell threshold, status enums, etc.)
├── triviaDeduplication.ts# Deduplication logic for trivia imports
├── seedTriviaQuestions.ts # One-shot seed script (npm run seed:trivia)
├── fetchTriviaFromAPI.ts  # Fetches trivia from Open Trivia DB (npm run fetch:trivia)
├── fetchTriviaFromTheTriviaAPI.ts # Fetches all The Trivia API categories (npm run fetch:thetriviaapi)
├── triviaImportStats.ts   # Prints trivia DB statistics (npm run trivia:stats)
├── seedSupportFaqs.ts     # SupportBot's stock answers; adds the missing ones at every boot
├── supportCounts.ts       # Counts questions put to SupportBot and the ones without an answer (no text kept)
├── httpTimeouts.ts        # Keeps idle connections longer than the proxy in front reuses them (HTTP_KEEP_ALIVE_SECONDS)
├── moderationNotices.ts   # SupportBot moderation notices — warn/restrict DMs; DI-initialized from routes
├── contentFlagger.ts      # Pure local keyword scanner (scanText) — csae, solicitation, contact, link, scam, slur
├── contentFlaggerTerms.ts # Operator-editable word lists for the flagger
├── minorContactRules.ts   # Pure child-safety rules: abuse-material requests; advances after an under-18 age statement (flag only)
├── contentFlagReports.ts  # Files flagger hits as SupportBot 'auto' reports + evidence (flag only; dedupe + daily cap)
├── dbPoolConfig.ts        # Pool size, wait/idle timeouts, per-statement limit from env (pure; used by db.ts)
├── schemaGuard.ts         # Checks around the deploy's schema step: what a push would drop, what is missing afterwards, ALLOW_SCHEMA_DROPS (used by scripts/guardedDbPush.ts)
├── lastActive.ts          # users.last_active write throttle (skip when under a minute old)
├── migrations/            # Idempotent, advisory-lock-guarded schema touch-ups run at startup
│                          #   (self-heal what db:push can't apply cleanly on a populated DB; no-op once applied)
│   ├── renameUserRatingsConstraints.ts # In-place RENAME of the two user_ratings unique constraints
│   ├── preservePostReports.ts          # Backfills post evidence and removes cascading post deletion
│   ├── addModerationSchema.ts          # Adds user_reports.context_type + report_evidence + moderation_actions
│   │                                   #   (FK-less report_evidence; SET NULL report_id/created_by on moderation_actions)
│   ├── backfillCategoryStats.ts        # Creates user_category_stats (trivia badges) + one-time backfill from
│                                       #   historical duel_answers when the table is empty
│   └── addGeographyIndexes.ts          # GiST indexes on ST_Point(lng,lat)::geography for posts + users
│                                       #   (db:push drops them; recreated every boot; key 8472013007)
└── ai/                    # AI question-generation pipeline (local developer tool; not deployed)
    ├── questionProvider.ts   # QuestionProvider abstraction + metered-API hook for future server-side swap
    ├── jsonExtract.ts        # Extracts + repairs JSON from freeform CLI output
    ├── structuralChecks.ts   # Validates candidate question shape before scoring
    ├── classify.ts           # Classifies candidate questions by confidence tier
    ├── cliProviders.ts       # Claude CLI + Codex CLI providers with injectable runner (testable)
    └── generateBatch.ts      # Orchestrator: drive both models, cross-verify, tier results, write batch JSON
```

See [Backend](./03_backend.md) and [API and WebSocket](./06_api_and_websocket.md) for deeper coverage.

---

## `shared/`

TypeScript code imported by both `client/` and `server/` (and `mobile/`). The `tsconfig.json` path alias `@shared/*` resolves here.

```
shared/
├── schema.ts         # Drizzle ORM table definitions, Zod schemas, and domain constants
│                     # (INTERESTS, AGE_RANGES, GENDERS, BANGLADESH_DISTRICTS,
│                     #  CITY_COORDINATES, and all insert/select types)
├── adminPanelPath.ts # What server and client agree on for ADMIN_PANEL_PATH (default, meta-tag name, format) — never the value
├── avatarUtils.ts    # Deterministic DiceBear avatar URL generator
├── matchConfig.ts    # Scoring weights for the interest-match algorithm
└── voiceNote.ts      # P2P voice-note shared contract: VOICE_NOTE_WS signal type names,
                      #   VOICE_NOTE_MESSAGE_TYPE, VoiceNoteOutcome, and all WS payload
                      #   shapes (imported by both client and server; no audio flows here)
```

---

## `mobile/`

A bare React Native 0.82.1 app (not Expo). Its own `node_modules`, `package.json`, and build configs are fully isolated from the root.

```
mobile/
├── package.json      # RN 0.82.1, @react-native-firebase/*, React Navigation, etc.
├── app.json          # { name: "CoffeeShopMobile", displayName: "CoffeeShopMobile" }
├── android/          # Android project files (Gradle, google-services.json goes here)
├── ios/              # iOS project files (CocoaPods)
├── assets/icon/      # app-icon.svg + play-store-icon-512.png, written by ../scripts/renderBrandAssets.mjs
├── assets/fonts/     # Bundled OFL font assets (Bricolage Grotesque SemiBold, Geist Regular+Medium,
│                     #   JetBrains Mono Regular, Young Serif Regular for the name only) — sources + licenses in OFL-LICENSES.md; linked via
│                     #   react-native.config.js + react-native-asset (Android copy + iOS plist/pbxproj)
└── src/
    ├── theme/        # cafeQuotidien.ts — app-wide Café Quotidien light+dark MD3 themes (roundness: 3,
                      #   three-font configureFonts map, typed useAppTheme() with custom roles
                      #   cremaText/warn/warnText/success); see docs/01_development/05_mobile_app.md
                      #   duelTokens.ts — Duels-only palette layered on the shared roles (replaced the
                      #     retired screens/main/duelsTheme.ts; Duels now follows the light/dark toggle)
    ├── screens/      # Feature screens grouped by flow (auth/, main/, onboarding/)
                      #   auth/OnboardingScreen.tsx — welcome screen; "invite only" Eyebrow (rule `code`) + a one-line
                      #     note for every rule except `open` (joinApi.policyCached())
                      #   auth/InviteScreen.tsx — join gate, first gating screen of signup; renders by
                      #     joining rule (code entry + request-an-invitation form / "I'm here" location
                      #     check / both; a "couldn't reach the server" state with Try again when the rule cannot be read);
                      #     rule via joinApi.policyCached() (shared with the
                      #     welcome screen)
                      #   onboarding/TermsOfServiceScreen.tsx — renders the LIVE canonical ToS
                      #     (tosApi.fetchTos() + react-native-markdown-display), summary fallback offline
                      #   onboarding/LocationScreen.tsx — final signup step (GPS/city/anywhere via
                      #     LocationSelector); account creation happens here (web parity)
                      #   main/DuelsHubScreen.tsx — duel list in two sections (In play / Finished, utils/duelSections.ts), create challenge, Play DuelBot
                      #   main/DuelScreen.tsx — in-progress duel question/answer flow
                      #   main/FriendsScreen.tsx — friends list / requests tabs (no location/presence)
                      #   server/ChooseServerScreen.tsx — type or receive a server address, check it
                      #   server/ConfirmServerScreen.tsx — who runs the server, what works there; the
                      #     only button that switches server
    ├── components/   # Shared RN UI components
                      #   CafeTabBar.tsx — custom bottom tab bar (crema active tint + top indicator,
                      #     hairline, mono micro-labels, tabBarBadge dot); themes the 5 main tabs
                      #   AddFriend.tsx — 4-state add-friend affordance (on discovery rows)
                      #   BadgeChip.tsx — inline trivia-badge chip (UserCard, ProfileScreen)
                      #   BadgeProgress.tsx — own-progress cards (react-native-paper idiom)
                      #   AvatarTile.tsx — card avatar tile: resolveAvatarUrl → PNG proxy render with
                      #     stamp-initial fallback (never blank)
                      #   EarlierMessages.tsx — above the oldest message a chat shows: "Show earlier messages",
                      #     or the mark of the conversation's beginning
                      #   NewMessagesBelow.tsx — "3 new" marker over the chat list for someone reading further up
                      #   ui/ — Café Quotidien design primitives: Eyebrow.tsx (mono uppercase
                      #     micro-label), WarnCallout.tsx (boxed warn-toned callout)
    ├── contexts/     # ServerContext (loads the server choice first; a switch remounts everything below),
                      #   UserContext, WebSocketContext, ThemeContext, NotificationContext
    ├── navigation/   # React Navigation stacks (AppNavigator.tsx + navigationService.ts)
    ├── config/       # devServer.ts — one-flip local-dev targeting (USE_PRODUCTION_SERVER,
                      #     DEV_SERVER_PORT=5001); read only by services/serverStore.ts
    ├── services/     # apiClient.ts (talks to the active server; per-server cookies + CSRF), queryClient.ts
                      #   serverStore.ts — THE one place that knows the server address: DEFAULT_SERVER,
                      #     getActiveServer/setActiveServer, knownServers, fetchServerInfo
                      #   legacySignInMigration.ts — one-time move of the old sign-in keys to per-server keys
                      #   pushRegistration.ts — push only where it can work; unregister before leaving a server
                      #   appFirebase.ts — the Firebase project this build was made with
                      #   authApi.ts — anonymous account creation (createAnonymousUser → POST /api/users/anonymous,
                      #     sends ageAttested; establishes the session cookie)
                      #   duelApi.ts — typed fetch helpers for the /api/duels endpoints (mobile)
                      #   friendsApi.ts — typed fetch helpers for the /api/friends endpoints (mobile)
                      #   badgesApi.ts — typed fetch helper for GET /api/me/badges
                      #   joinApi.ts — the server's joining rule: policy() (null when it cannot be read, never a guess), module-cached
                      #     policyCached() (a failed load is not cached), checkNearby(lat, lng); copy lives in utils/joinPolicy.ts
                      #   deviceLocation.ts — getDevicePosition(): permission + one fresh fix, no UI
                      #   inviteApi.ts — closed-beta invite gate: fail-closed required() + its module-cached
                      #     requiredCached() (one fetch/app-run; no screen calls it now),
                      #     validate(code), request({email,message?,ageAttested})
                      #   tosApi.ts — fetchTos() GETs the active server's /TOS.md (its live Terms); throws on
                      #     non-200/network/empty so the Terms screen owns the summary fallback
    ├── types/        # Mobile-specific TypeScript types; also hand-mirrors @shared/* runtime VALUES for the
                      #   @shared babel alias (see CLAUDE.md gotcha) — schema.ts mirrors INTERESTS/AGE_RANGES/GENDERS,
                      #   constants.ts mirrors BADGE_NAMES and API_VERSION (the latter pinned by tests/unit/apiVersionMirror.test.ts)
    └── utils/        # Utility helpers
                      #   avatarUrl.ts — absolutizes the server's relative avatar path as ?format=png
                      #   serverAddress.ts — pure server-address helpers: normalizeServerAddress, per-server
                      #     key names, webSocketUrl, parseServerInfo (no native imports)
                      #   serverCopy.ts — pure: choose-a-server messages, pushAllowed / attestationAllowed,
                      #     the "On this server" lines
                      #   botUtils.ts — isBot() predicate for identifying bot usernames
                      #   chatWindow.ts — pure: which messages a chat lays out (the newest 50, more on request), what stands
                      #     above them, and SERVER_HISTORY_LIMIT (pinned to the server's by tests/unit/chatHistoryLimitMirror.test.ts)
                      #   followEnd.ts — going to a chat's newest message: only for a reason (a message, the frame changing),
                      #     and for a short while after one; never because the list merely changed size
                      #   signupHold.ts / apiError.ts — refused-as-full helpers (refusalKind, countdown text) and the ApiError the client throws
                      #   joinPolicy.ts — pure joining-rule helpers: readPublicJoinPolicy (null for anything that is not a rule), rule-dependent copy,
                      #     joinRefusalAlert (no native imports, so screens can use it under Jest)
```

See [Mobile App](./05_mobile_app.md) for full coverage.

---

## `migrations/`

Drizzle Kit manages the schema; running `npm run db:push` applies `shared/schema.ts` directly to the connected database. The SQL files in `migrations/` are reference snapshots of each incremental migration:

- `0000_third_stark_industries.sql` — initial schema
- `0001_add_performance_indexes.sql` — database indexes
- `add_admin_tables.sql`, `add_email_auth.sql`, `add_triviabot_tables.sql`, `add_post_reports.sql`, `add_user_favorites.sql`, `add_admin_password_auth.sql` — incremental feature migrations

---

## `db/`

Legacy SQL files kept for historical reference. Drizzle Kit does not read from this directory. Do not run these files against a live database.

---

## `scripts/`

Standalone Node/TypeScript utility scripts (run with `tsx`) plus operational shell scripts.

| File | Purpose |
|------|---------|
| `scripts/renderBrandAssets.mjs` | Writes every static copy of the CoffeeShop mark from one 24 x 24 drawing: the SVG sources (tab icon, logo files, share card, app icon) and, through headless Chrome, the PNGs (browser-notification icon, share card, iPhone and Play Store icons, Android 7 launcher icons, the in-app glyph, the iPhone launch mark). `node scripts/renderBrandAssets.mjs`; `CHROME_BIN` overrides the browser. The hand-written copies (`CoffeeMark.tsx`, the Android vector drawables) are pinned to it by `tests/unit/cupMark.test.ts` and `mobile/src/utils/brandAssets.test.ts` |
| `scripts/ensure-trivia-questions.ts` | Checks minimum trivia question count and seeds if below threshold (`npm run ensure:trivia`) |
| `scripts/guardedDbPush.ts` | Production's schema step (`npm run db:push:guarded`): refuses a push that would drop a table or column not named in `ALLOW_SCHEMA_DROPS`, runs `drizzle-kit push --force`, then fails unless the database holds everything the code declares. `npm run db:check` is its read-only form |
| `scripts/backfill-trivia-hash.ts` | Computes `normalized_hash` for all existing questions and NULLs the hash on deactivated duplicates — run before `db:push` on DBs that already have questions (`npm run backfill:trivia:hash`) |
| `scripts/ensureAvatarsPopulated.ts` | Back-fills missing `avatarUrl` for existing users |
| `scripts/populateAvatars.ts` | Bulk-generates avatars from DiceBear |
| `scripts/verifyAvatars.ts` | Verifies avatar URL reachability |
| `scripts/migrateToProxyUrls.ts` | Migrates avatar URLs to the `/api/avatars/` proxy format |
| `scripts/seedMockUsers.ts` | Creates mock users for local development |
| `scripts/createAdmin.ts` | Creates the first admin user in the database |
| `scripts/resetAdminTwoStep.ts` | `--email …`: clears an admin's second sign-in step (lost phone, no backup codes) and signs them out; audit-logged |
| `scripts/setup-test-db.sh` | Provisions the dedicated `geowhisper_test` database used by the test suite |
| `scripts/e2e/run.sh` | Live end-to-end feature-test orchestrator: boots the app against the test DB, seeds 50 users + 1 admin + 2 moderators, runs the harness, tears down |
| `scripts/e2e/featureTest.ts` | The harness — drives every feature group over real HTTP + WebSocket + CSRF and writes `scripts/e2e/REPORT.md` |
| `scripts/generate-trivia-ai.ts` | Drives the Claude + Codex CLIs to generate candidate questions for thin interest×difficulty cells; writes a reviewed `data/ai-trivia-*.json` batch (local dev only, not deployed) |
| `scripts/import-ai-trivia.ts` | Imports a generated batch into `triviaQuestions`; sets `source`, `status`, and metadata; dedup-safe |
| `scripts/backup-db.sh` | Dumps the PostgreSQL database (operational backup) |
| `scripts/restore-db.sh` | Restores the database from a backup dump |
| `scripts/launchd/` | macOS launchd plists for scheduling ops jobs (e.g. backups) |

---

## `tests/`

Vitest test suite. Integration tests import the Express app via `server/app.ts`'s `createApp()` factory (no live listener) and run against the dedicated `geowhisper_test` database, provisioned by `scripts/setup-test-db.sh`. A guarded `resetDb()` helper refuses to run against a non-test database.

```
tests/
├── unit/            # Unit tests
├── integration/     # Route/integration tests against the test DB
├── helpers/         # Shared test helpers (resetDb, app/request setup)
└── setup/           # Loaded before every test file (vitest setupFiles): supertest listens on 127.0.0.1 only
```

Coverage spans the anonymous-session lifecycle, CSRF enforcement, authorization/sanitization of `/api/users/:id`, password-reset session invalidation, GDPR export/erasure, and the request-id + `/api/health` plumbing. Run with `npm test` (or `npm run test:watch`).

---

## Key root config files

| File | Purpose |
|------|---------|
| `package.json` | Root npm scripts and all web + server dependencies |
| `tailwind.config.ts` | Tailwind v3 — fonts, palette tokens, box shadows, keyframes |
| `vite.config.ts` | Vite build config — `@shared` and `@` path aliases, plugins |
| `vitest.config.ts` | Vitest test runner config |
| `eslint.config.js` | ESLint flat config for the web/server codebase |
| `drizzle.config.ts` | Points Drizzle Kit at `shared/schema.ts` and `DATABASE_URL` |
| `tsconfig.json` | Base TypeScript config — path aliases and strict settings |
| `components.json` | shadcn/ui component registry config |
| `postcss.config.js` | PostCSS with autoprefixer |
| `LICENSE` | GNU AGPL-3.0 licence text (the code licence; see `README.md` for what it does and does not cover) |
| `README.md` / `CONTRIBUTING.md` / `SECURITY.md` | Project front page, contribution guide, and vulnerability-reporting policy |
| `Dockerfile` | Production container image build |
| `docker-compose.yml` | App + PostgreSQL services for local/containerised runs |
| `.dockerignore` | Files excluded from the Docker build context |
| `.github/workflows/ci.yml` | CI pipeline — `build-test` job (check, lint, build, audit, tests) |
| `.github/workflows/ios-release.yml` | Unsigned iOS Release build with the JavaScript bundle (not a required check) |
| `ecosystem.config.js` | PM2 process config for production deployments |

## Moderation additions

- `server/ageAssessment.ts` classifies age and exploitation cues. `server/safetyReview.ts` records evidence and checks account holds. `server/safetyResolution.ts` handles staff decisions.

- `server/directedLanguage.ts` holds multilingual threat, insult and stop-request rules. `scripts/evaluateModeration.ts` reads `tests/fixtures/moderation*.txt`. `scripts/testModerationAlert.ts` checks the mail configuration.
- `server/chatSafety.ts` and `server/migrations/addSafetyTables.ts` handle private chat decisions and schema setup.
- `server/moderationRoutes.ts`, `moderationQueue.ts`, `moderationAlerts.ts`, `incident.ts` and `localReview.ts` handle case priority, staff mail, feature pauses and optional evidence summaries.
- `scripts/reviewModeration.ts` builds standalone pages from `scripts/moderationReview.html` and compares completed responses. `scripts/benchmarkModeration.ts` and `scripts/publicModerationData.py` handle the [public research check](../06_analytics/04_independent_moderation_review.md).
- `server/banglaContext.ts` supplies offline reading hints. `scripts/banglaTrial.ts` compares model releases and produces interactive reports using `scripts/banglaResults.html`. See [the evaluation workflow](../06_analytics/06_bangla_evaluation.md).
- `scripts/dialogueTrial.ts` compares the original and [Phase 17](../06_analytics/06_bangla_evaluation.md#phase-17--conversation-context) prompts on one local model. `scripts/dialoguePrompt.ts` contains fixed teaching examples. `tests/fixtures/dialogueContrasts.ts` holds separate fictional cases for scoring.
- `server/moderationPilot.ts` samples new DMs under explicit approval. `server/pilotResolution.ts` handles human resolution. `client/src/components/admin/PilotPanel.tsx` provides the assessment form and per-release results.
- `server/moderationObservation.ts` processes labeled, closed reports. `server/observationPrompt.ts` defines the versioned model instructions, synthetic demonstrations and response schema. `client/src/components/admin/ObservationPanel.tsx` uses the shared contract in `shared/moderationObservation.ts`. `scripts/evaluateObservation.ts` runs the synthetic rehearsal.
- `client/src/components/admin/ReviewerReadinessPanel.tsx` shows reviewer coverage. `server/reviewerReadiness.ts` shares eligibility queries with the task queues, database warnings and `scripts/checkReviewerCoverage.ts`.
- `server/reviewerShortages.ts` records changes to independent review capacity. `server/incidentFollowUpMail.ts` runs the minute check and coordinates notifications with blocked-review mail.
- `server/reviewerEmergency.ts` tracks periods with no eligible super admins, sends operator alerts and records delivery results.
- `server/emergencyMailTest.ts` manages manual test sends, cooldown, receipt confirmation and delivery health for `client/src/components/admin/EmergencyMailHealth.tsx`.
- `client/src/components/admin/ModerationPanel.tsx` opens the existing user and post reviewers. `shared/moderation.ts` and `shared/incident.ts` define the shared contracts.
