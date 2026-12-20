# Backend

The backend is a single-process Node.js application written in TypeScript, served via Express. In development `tsx` runs `server/index.ts` directly; in production the server bundle is built with `esbuild` and started with `node dist/index.js`.

---

## Bootstrap vs. app factory (`server/index.ts` + `server/app.ts`)

The entry point is split in two so the app can be imported by tests without binding a port:

- **`server/index.ts`** is a thin bootstrap. It imports `./instrument` *first* (Sentry init — see below), then `server/loadEnv.ts` (so `.env` values are available to every subsequent import), then calls `createApp()` from `server/app.ts`, starts the HTTP listener, initialises the bots, and starts the background timers. It also wires graceful shutdown.
- **`server/app.ts`** exports the `createApp()` factory, which builds and returns the configured Express app — the full middleware stack plus `registerRoutes`/`registerAdminRoutes` — *without* starting a listener. The integration tests import `createApp()` directly to exercise routes against the `geowhisper_test` database. See [Repository Structure](./02_repo_structure.md#tests).

### Observability (`server/instrument.ts`)

`server/instrument.ts` initialises `@sentry/node`. It must be imported before any other application module so Sentry can instrument them, which is why `server/index.ts` imports it first. Initialisation is env-gated by `SENTRY_DSN`: when the variable is unset, it is a no-op. A correlation middleware assigns each request an `X-Request-Id` (returned as a response header and included in the request log).

### Middleware stack

The middleware stack assembled by `createApp()`, in order:

1. `trust proxy 1` — required for correct IP handling behind reverse proxies and load balancers.
2. `ipPseudonymizationMiddleware` — SHA-256 hashes every client IP before it reaches logging or rate-limit stores (GDPR compliance). Implemented in `server/ipPseudonymization.ts`.
3. `compression` — gzip/brotli with level 6 for all text responses.
4. HTTPS redirect — in `NODE_ENV=production`, requests arriving over plain HTTP are redirected 301 to HTTPS. Disabled with `DISABLE_HTTPS_REDIRECT=true`.
5. CORS — applied only to `/api/*` routes. Allowed origins come from `ALLOWED_ORIGINS` plus the production domains (and localhost origins in development). The set is exported as `runtimeOrigins` for use in the WebSocket origin validator.
6. CSP nonce middleware — generates a 16-byte random nonce per request and stores it in `res.locals.nonce`. Used by Helmet's `contentSecurityPolicy` directive and injected into inline `<script>` and `<style>` tags in the served `index.html`.
7. Helmet — sets `Content-Security-Policy`, `Strict-Transport-Security` (HSTS 1 year + preload), `Referrer-Policy`, and other security headers.
8. `cookie-parser`, `express.json` (10 MB limit), `express.urlencoded`.
9. Request logger — logs `METHOD PATH STATUS DURATIONms` (with the `X-Request-Id` correlation id) for all `/api` requests. Response bodies are only included in development.

After middleware, `registerRoutes(app)` creates the HTTP server, attaches the WebSocket server, and registers all REST endpoints. See [API and WebSocket](./06_api_and_websocket.md) for the endpoint reference.

The bootstrap (`server/index.ts`) then binds to `0.0.0.0:${PORT}` (default `5000`). In development, Vite's dev middleware (`server/vite.ts`) is mounted after routes; in production, the compiled `dist/public` directory is served as static files with long-lived cache headers for hashed assets.

Two background timers run inside the process:
- Every 5 minutes: clean up stale trivia game sessions (idle more than `TRIVIA_SESSION_IDLE_HOURS`, default 24h). Idle-swept sessions are marked `status='expired'` (distinct from `'completed'`, which `endGameSession` sets when the user stops/restarts) so a late trivia answer within the window is still scored against the live session, and answering after the round was swept gets an explanatory "that round expired" reply instead of silently falling through to the default prompt.
- Every 60 seconds: delete expired anonymous sessions.
- Every 5 minutes: clean up expired CSRF tokens and rate-limit records.

Graceful shutdown handles `SIGTERM` and `SIGINT`.

---

## Routing split

### `server/routes.ts`

Contains the main application logic: approximately 60 REST endpoints plus the `/ws` WebSocket handler. Endpoints cover:

- Anonymous user creation and session management
- Email authentication (link email, verify, login, magic link, password reset)
- Profile and location updates
- Active users discovery and smart matching
- Posts (local/global feed), comments
- Messaging (REST mirror of WebSocket) and conversation management
- Ratings, reports (user and post)
- Push notification device token registration
- Favorites and ignore lists
- Avatar proxy
- Trivia system health checks and interest availability
- Admin utility endpoints (avatar population)

Full endpoint listing: [API and WebSocket Reference](./06_api_and_websocket.md).

### `server/adminRoutes.ts`

Registered via `registerAdminRoutes(app, authenticateSession)` at the end of `routes.ts`. All routes under `/api/admin/*` require the `requireAdmin` middleware from `server/adminAuth.ts`, which validates the `adminSessionToken` httpOnly cookie.

Admin route groups:
- **Authentication** — `POST /api/admin/auth/login`, logout, password change, password reset (token-based).
- **Report management** — review captured evidence and resolve cases. Closing an eligible report with an optional assessment can enqueue a comparison.
- **User management** — list all users with ban status, ban/unban, hard-delete user.
- **Content moderation** — list all posts, delete any post.
- **Post report management** — list post reports, take action (dismiss / delete post).
- **Trivia management** — full CRUD for trivia questions, bulk import, statistics.
- **SupportBot management** — bug reports, feature requests, FAQ entries.

---

### Local model observation

`server/moderationObservation.ts` handles optional comparisons outside the request that closes a case. The worker reads captured evidence and writes only to `moderation_observations`. `server/moderationRoutes.ts` serves status and super admin aggregates. See [configuration, worker behavior and retention](../06_analytics/03_moderation_observation.md).

[Background DM sampling](../06_analytics/05_moderation_pilot.md) is a separate pilot. `server/moderationPilot.ts` manages release approval, sampling, inference and review limits. `server/pilotResolution.ts` handles blind human decisions in a transaction. The dedicated tables contain job references and structured feedback. Evidence stays in the existing report store.

## Data-access layer (`server/storage.ts`)

The main data-access class is `DatabaseStorage`, exported as the `storage` singleton. Specialized modules also use Drizzle and SQL directly, including the moderation queue, safety review and observation worker.

The class covers every domain entity defined in `shared/schema.ts`:

| Domain | Key methods |
|--------|-------------|
| Users | `createUser`, `getUser`, `updateUser`, `deleteUserCompletely`, `getUsersByCity`, `getUsersWithinRadius`, `getMatchCandidates` |
| Sessions | `createAnonymousSession`, `getUserBySessionToken`, `deleteAnonymousSession`, `deleteExpiredAnonymousSessions` |
| Email auth | `createUserCredential`, `getUserCredentialByEmail`, `verifyUserEmail`, `incrementFailedLoginAttempts`, `lockUserAccount` |
| Magic links | `createMagicLinkToken`, `getMagicLinkToken`, `useMagicLinkToken` |
| Interests | `setUserInterests`, `getUserInterests` |
| Posts | `createPost`, `getLocalPosts`, `getGlobalPosts`, `deletePost`, `getPostById` |
| Comments | `createPostComment`, `getPostComments`, `deletePostComment` |
| Messages | `createMessage`, `getConversation`, `getConversations`, `markMessagesAsRead`, `getUnreadMessageCount`, `deleteConversation` |
| Ratings | `submitRating`, `getUserRating`, `canUserRate` |
| Reports | `reportUserDetailed`, `reportPost`, `getAllReports`, `getAllPostReports`, `updateReportStatus` |
| Ignore / Favorites | `ignoreUser`, `unignoreUser`, `getIgnoredUsers`, `addToFavorites`, `removeFromFavorites` |
| Bans | `banUser`, `unbanUser`, `getActiveBan` |
| Admins | `getAdminByEmail`, `createAdminSession`, `getAdminSession`, `deleteAdminSession` |
| CSRF / Rate limits | `generateCsrfToken`, `validateCsrfToken`, `cleanupExpiredCsrfTokens`, `cleanupExpiredRateLimits` |
| Bots | `getBotUser`, `isBotUser`, `getBotType` |
| Trivia | `getTriviaQuestions`, `getTriviaQuestion`, `createTriviaQuestion`, `updateTriviaQuestion`, `softDeleteTriviaQuestion`, `bulkCreateTriviaQuestions`, `getQuestionStats`, `createGameSession`, `getActiveGameSession`, `updateGameSession`, `endGameSession`, `recordAnswer` |
| SupportBot | `searchFaqs`, `createBugReport`, `createFeatureRequest`, `getAllBugReports`, `getAllFeatureRequests`, `getAllFaqEntries` |
| Device tokens | `registerDeviceToken` (delegated to `notificationService.ts`) |

---

## Service modules

### `server/db.ts`

Creates the Drizzle ORM `db` instance and exports `pool`. Auto-detects Neon cloud databases (URL contains `neon.tech`) and uses `@neondatabase/serverless` with a WebSocket transport; all other URLs use the standard `pg` pool. Throws immediately if `DATABASE_URL` is unset.

### `server/emailService.ts`

Wraps Nodemailer (SMTP) for transactional email. Exports `sendVerificationEmail`, `sendMagicLinkEmail`, `sendPasswordResetEmail`, `sendWelcomeEmail`, and `isEmailConfigured` (used to guard password-reset flow when SMTP credentials are absent).

### `server/matchService.ts`

Exports `scoreAndRankMatches`. Scores a list of candidate users against the requesting user's interests, gender, and age range using weights defined in `shared/matchConfig.ts`. Returns the top-N matches sorted by score.

### `server/notificationService.ts`

Initialises the Firebase Admin SDK on first import (supports both service-account-file and Application Default Credentials). Exports:
- `registerDeviceToken` — upserts an FCM token in the `device_tokens` table.
- `sendMessageNotification` — sends a chat message push notification to a user's active device tokens and deactivates any stale tokens that FCM reports as invalid.
- `sendPostLikeNotification`, `sendPostCommentNotification`, `sendRatingNotification` — typed notification helpers.

### `server/security.ts`

Exports the HTTP rate limiters, CSRF middleware, WebSocket rate checks, sanitizers and validators. [Security baseline §2](../08_security/01_security_baseline.md) lists signup, per-account, email and shared network limits.

### `server/logger.ts`

Winston-based logger. Exports `logSecurityEvent(event: SecurityEvent, …)` which writes structured security audit entries (AUTH_FAILURE, SESSION_CREATED, USER_CREATED, RATE_LIMIT_EXCEEDED, USER_REPORTED, USER_RATED) to the configured transport. In production, sensitive fields are redacted.

### `server/passwordUtils.ts`

Exports `hashPassword` (bcrypt, cost factor 12), `verifyPassword`, `validatePasswordStrength` (min 8 chars, uppercase, lowercase, digit, special character), and `validateEmail` (regex).

### `server/ipPseudonymization.ts`

Express middleware that SHA-256 hashes `req.ip` and stores the result in `req.hashedIp` before any other handler sees the request. Also exports `hashWebSocketIp` for the WebSocket upgrade path, which bypasses the Express middleware chain.

---

## Further reading

- Endpoint details: [API and WebSocket Reference](./06_api_and_websocket.md)
- Database schema tables and columns: [Schema and Tables](../04_database/02_schema_and_tables.md)
- Local development setup: [Local Setup](./01_local_setup.md)
