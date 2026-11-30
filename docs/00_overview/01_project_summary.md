# Project Summary

GeoWhisper (production domain: **coffeeshop.chat**) is a location-based anonymous social app. Users arrive without creating a traditional account: a random handle is generated on the spot, and all interaction happens under that pseudonym. The core value proposition is discovering and chatting with real people nearby — or anywhere in the world — filtered by shared interests, without revealing a real identity.

---

## Primary Goals

| Goal | Description |
|------|-------------|
| Anonymous discovery | Users find each other by physical proximity or chosen city, not by real name or social graph. |
| Interest-based matching | Shared interest tags drive match scoring so conversations start with something in common. |
| Low-friction onboarding | No email required at sign-up; an optional email can be linked later for account recovery. |
| Community safety | Built-in report/ignore flows, TriviaBot, SupportBot, and a full admin moderation panel keep the environment healthy. |

---

## Functional Areas

### Anonymous Onboarding
Users register via `POST /api/users/anonymous`. The server generates a random username (adjective + noun + random two-digit number, max 15 chars — see `server/routes.ts`) and assigns a DiceBear avatar. No password is required. A custom httpOnly `sessionToken` cookie is issued immediately and validated via `storage.getUserBySessionToken` against the `anonymous_sessions` table in `shared/schema.ts` (not express-session).

### Location Modes
Three modes are supported (stored as `latitude`/`longitude` real columns on the `users` table in `shared/schema.ts`):

- **GPS** — device coordinates rounded to `0.001°` (~111 m) for privacy (`roundCoordinate()` in `server/routes.ts`).
- **Custom city** — user selects a country/city from the `LOCATIONS` constant; the server looks up canonical coordinates from `CITY_COORDINATES` in `shared/schema.ts`.
- **No location** — user skips location entirely; only the global feed is available.

### Active Users and Matching
The `/api/users/active` endpoint returns nearby users. Match percentage is computed by `scoreAndRankMatches()` in `server/matchService.ts`, which compares `userInterests` rows (up to 15 interests from the `INTERESTS` constant in `shared/schema.ts`). PostGIS `ST_DWithin` geography queries power the proximity filter (requires the PostGIS extension to be enabled in the database).

### Real-Time Private Chat
Direct messages are delivered over a persistent WebSocket connection at path `/ws` (registered in `server/routes.ts` via `ws@8`). The `messages` table in `shared/schema.ts` stores sender/receiver UUIDs, content, `isRead`, and `createdAt`. Unread counts are computed per conversation and surfaced to the client.

### Local and Global Feed
Users post short items (max 200 chars, `posts` table) with optional GPS coordinates. The feed has two modes:

- **Local** — PostGIS filters posts within a configurable radius.
- **Global** — all posts, reverse-chronological.

Comments attach to posts via the `postComments` table (cascade-delete on parent post deletion).

### Ratings
After interacting in chat, users can rate each other 1–5 stars. The `userRatings` table enforces uniqueness per `(ipAddress, ratedUserId)` and per `(conversationPartnerId, raterId, ratedUserId)` to prevent ballot stuffing. Rolling averages are stored on `users.averageRating` and `users.ratingCount`.

### Reports and Ignore
Users can file user reports (`userReports` table) and post reports (`postReports` table) with structured reason arrays and optional free-text. They can also silently ignore another user (`ignoredUsers` table), which hides that user from feeds and active-user lists. Reports land in the admin moderation queue.

### TriviaBot
An in-chat bot powered by `server/initializeTriviabot.ts` and `server/triviaGameEngine.ts`. Questions live in the `triviaQuestions` table, organized by `interest` and `difficulty` (`easy` / `medium` / `hard`). Adaptive difficulty progression and per-session state are tracked in `triviaGameSessions` and `triviaAnswers`. Stale sessions are cleaned up every 5 minutes by a `setInterval` loop in `server/index.ts`.

### SupportBot
A second bot (`server/initializeSupportbot.ts`) responds to help requests in chat. It draws on `supportFaqEntries` (keyword search, by category), accepts `supportBugReports`, and tracks `supportFeatureRequests`. Entries are seeded with `server/seedSupportFaqs.ts`.

### Admin Moderation
Separate admin accounts live in the `admins` table with roles `super_admin` / `moderator`. Admin routes are registered in `server/adminRoutes.ts` and are protected by `adminSessions` tokens (24-hour TTL, separate from user sessions). Admin actions are written to `adminActionLogs` for a full audit trail. Capabilities include reviewing/dismissing user reports and post reports, banning users (`bannedUsers` table), and deleting posts.

### Email Authentication (Optional)
Users may link an email address to their anonymous account via `userCredentials`. This enables:

- Password-based login
- Magic-link passwordless login (`magicLinkTokens`)
- Email verification (`verificationToken`)
- Password reset (`passwordResetToken`)

Email delivery uses Nodemailer + Resend (`server/emailService.ts`).

### Push Notifications
FCM device tokens are stored in `deviceTokens` (Android/iOS) and sent via Firebase Admin SDK (`firebase-admin@13`) in `server/notificationService.ts`.

---

## Technology Snapshot

All versions are taken from `package.json` and `mobile/package.json` at the repo root.

### Web Client (`client/`)

| Layer | Library | Version |
|-------|---------|---------|
| UI framework | React | 18.3.1 |
| Build tool | Vite | 7.2.4 |
| Language | TypeScript | 5.6.3 |
| Routing | Wouter | 3.3.5 |
| Data fetching | TanStack Query | 5.60.5 |
| Component primitives | Radix UI / shadcn | (various ^1–^2) |
| Styling | Tailwind CSS | 3.4.17 |
| Animations | Framer Motion | 11.13.1 |

### Server (`server/`)

| Layer | Library | Version |
|-------|---------|---------|
| HTTP framework | Express | 4.21.2 |
| Language | TypeScript (tsx runner) | 5.6.3 / 4.19.1 |
| ORM | Drizzle ORM | 0.39.1 |
| Database client | Neon serverless or node-postgres | 0.10.4 / pg |
| WebSocket | ws | 8.18.0 |
| Security | Helmet | 8.1.0 |
| Auth | Custom httpOnly `sessionToken` cookie (validated against `anonymous_sessions`) | — |
| Validation | Zod | 3.24.2 |
| Password hashing | bcrypt | 6.0.0 |
| Email | Nodemailer + Resend | 7.0.10 / 6.5.2 |
| Push | firebase-admin | 13.6.0 |
| Logging | Winston | 3.18.3 |

### Database
PostgreSQL with the PostGIS extension (required for GPS-based local feeds and radius user search). Schema managed by Drizzle Kit (`drizzle-kit@0.31.7`). Migration SQL files live in `migrations/`.

### Mobile App (`mobile/`)
React Native 0.82.1 (bare workflow) targeting Android and iOS. Uses React Navigation, TanStack Query, `react-native-geolocation-service`, and React Native Firebase for push notifications. Shares type definitions from `shared/schema.ts` via the monorepo path alias `@shared`.

### Hosting and Tooling
The app no longer runs on Replit (the `.replit` config and `@replit/*` Vite plugins have been removed). It currently runs on a local machine; the production host is TBD. The full stack (app + Postgres + a migrate step) is reproducible via `docker compose up` (Dockerfile + docker-compose). A Vitest + supertest suite (`npm test`, ~23 tests under `tests/` against a `geowhisper_test` database) and a GitHub Actions CI gate (`.github/workflows/ci.yml`: typecheck, ESLint, build, `npm audit --audit-level=high`, tests) run on every PR. Server error tracking is via Sentry (env-gated `SENTRY_DSN`), with `X-Request-Id` correlation and a `GET /api/health` endpoint.

---

## Related Documentation

- Architecture details: [System Architecture](./02_system_architecture.md)
- Feature details: [Feature Overview](./03_feature_overview.md)
- Development setup: [Local Setup](../01_development/01_local_setup.md)
- Backend internals: [Backend](../01_development/03_backend.md)
- Database schema: [Schema and Tables](../04_database/02_schema_and_tables.md)
- Security baseline: [Security Baseline](../08_security/01_security_baseline.md)
