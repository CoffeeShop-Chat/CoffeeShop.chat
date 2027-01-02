# System Architecture

GeoWhisper is a TypeScript monorepo with a unified Express server that serves the compiled React SPA and hosts both the REST API and the WebSocket endpoint. The mobile app is a separate React Native project that talks to the same server over HTTPS/WSS.

---

## Monorepo Layout

```
/
├── client/               # Vite + React 18 SPA
│   ├── index.html
│   └── src/
│       ├── components/   # Radix UI / shadcn components
│       ├── pages/        # Wouter route targets
│       ├── hooks/        # TanStack Query hooks
│       └── lib/          # Utilities, avatar helpers
├── server/               # Express 4 + TypeScript API
│   ├── app.ts            # createApp() factory: builds the Express app + middleware stack (reused by tests)
│   ├── index.ts          # Thin bootstrap: loads env, calls createApp(), starts the HTTP/WebSocket server
│   ├── routes.ts         # All user-facing REST + WebSocket routes
│   ├── adminRoutes.ts    # Admin-only routes
│   ├── storage.ts        # Drizzle query layer (database interface)
│   ├── db.ts             # Neon / node-postgres driver selection
│   ├── security.ts       # Rate limiters, CSRF, input validators
│   ├── matchService.ts   # Interest-based match scoring
│   ├── triviaGameEngine.ts
│   ├── initializeTriviabot.ts
│   ├── initializeSupportbot.ts
│   ├── emailService.ts
│   ├── notificationService.ts
│   ├── ipPseudonymization.ts
│   ├── logger.ts
│   └── passwordUtils.ts
├── shared/               # Code shared by client, server, and mobile
│   ├── schema.ts         # Drizzle table definitions + Zod insert schemas + TypeScript types
│   └── avatarUtils.ts
├── mobile/               # React Native 0.82 bare app (Android + iOS)
│   ├── src/
│   └── package.json
├── migrations/           # Drizzle Kit SQL output (applied to Postgres)
├── db/                   # Legacy migration scripts (kept for PostGIS setup)
├── scripts/              # Utility scripts (trivia seeding, mock users)
└── docs/                 # This documentation tree
```

---

## HTTP Request Path

```
Browser / Mobile App
        │  HTTPS (single port, default 5000 / TLS terminated by the host's reverse proxy)
        ▼
    Express (built by createApp() in server/app.ts; bootstrapped by server/index.ts)
        │
        ├─ trust proxy = 1            (enables req.ip behind reverse proxy)
        ├─ ipPseudonymizationMiddleware  (SHA-256 hash of client IP, GDPR)
        ├─ compression()              (gzip/brotli, level 6)
        ├─ HTTPS redirect             (production only, x-forwarded-proto check)
        ├─ CSP nonce middleware        (crypto.randomBytes(16) per request)
        ├─ helmet()                   (CSP, HSTS 1 year, referrer-policy, etc.)
        ├─ cors()                     (applied to /api/* only; origin whitelist)
        ├─ cookieParser()
        ├─ express.json({ limit: '10mb' })
        ├─ express.urlencoded(...)
        └─ request logging middleware  (method, path, status, duration)
                │
                ▼
        registerRoutes(app)   (server/routes.ts + server/adminRoutes.ts)
                │
                ├─ /api/*  ──► Express route handlers
                │                │
                │                ▼
                │          storage.*()   (server/storage.ts)
                │                │
                │                ▼
                │          Drizzle ORM  (server/db.ts)
                │                │
                │                ▼
                │          PostgreSQL (Neon or local pg)
                │
                └─ * (catch-all)  ──► dist/public/index.html  (production)
                                  OR  Vite dev middleware      (development)
```

### Static Asset Serving (Production)

After `npm run build`, Vite outputs the SPA to `dist/public/`. Express serves it with cache headers tuned per asset type:

| Asset type | Cache-Control |
|-----------|---------------|
| Script, style or font that the build emitted directly under `/assets` with a content hash in its name (`index-R-cpQYK6.js`) | `public, max-age=31536000, immutable` |
| Images | `public, max-age=2592000` (30 days) |
| HTML | `no-cache, no-store, must-revalidate` |
| Everything else (the policy `.md` files, the service worker, `robots.txt`) | Express's default, `public, max-age=0`: checked with the server on every visit |
| A file under `/assets` that does not exist | `404` with `no-store` |

The rule is `cacheControlFor()` in `server/staticServing.ts`, applied only to a file that is being served. `client/public/assets` is copied into `/assets` as it is and holds pictures only, so a script, style or font there always comes from the build. Until 2026-12-26 the rule sat in `server/index.ts` in front of the file handler and looked for a hexadecimal hash; Vite's hashes use the base64url alphabet, so the main script and style went out with no `Cache-Control` and were requested again on every visit, and a missing font would have been answered with a `404` marked as cacheable for a year.

The policy documents (`/TOS.md`, `/PRIVACY.md`, `/CHILD-SAFETY.md`, `/DELETE-ACCOUNT.md`, `/legal/archive/*.md`) are served as Markdown files, which the website and the apps read and draw. A person who opens one of those addresses in a browser (the request's `Accept` names `text/html`) is redirected to the page that draws it (`readablePageFor()` in the same module); a program that fetches the file gets it unchanged.

The `index.html` catch-all also injects per-request CSP nonces into inline `<script>` and `<style>` tags using `node-html-parser`.

---

## Real-Time WebSocket Path

```
Browser / Mobile App
        │  WSS upgrade on path /ws
        ▼
    ws.WebSocketServer  (attached to the same http.Server in server/routes.ts)
        │
        ├─ Origin validation       (against runtimeOrigins set from server/index.ts)
        ├─ IP hashing              (hashWebSocketIp from server/ipPseudonymization.ts)
        ├─ Cookie parsing          (reads sessionToken from upgrade request headers)
        ├─ Session auth            (validates session against anonymous_sessions table)
        └─ Message dispatch
                │
                ├─ chat messages  ──► storage.createMessage()  ──► messages table
                │                    + fan-out to recipient's WebSocket if online
                ├─ trivia actions ──► TriviaGameEngine        ──► trivia_game_sessions table
                └─ typing / read  ──► in-memory broadcast to all of a person's connections
```

Open connections are held in this process's memory by user ID, one for each of a person's devices and tabs (`server/liveConnections.ts`). When a message arrives the server sends it at once to every connection of the recipient, and to the sender's other devices; persistence is always written to PostgreSQL first.

---

## Session and Cookie Authentication

GeoWhisper uses **httpOnly cookie sessions** — there is no JWT or `Authorization` header.

### Anonymous Users
On `POST /api/users/anonymous`, the server inserts a row in `users`, then inserts a row in `anonymous_sessions` (UUID token, `expiresAt`). Web and mobile clients both receive the session through the HttpOnly `sessionToken` cookie.

### Registered Users (Email)
`POST /api/auth/login` validates credentials against `userCredentials.passwordHash` (bcrypt). On success the same custom `sessionToken` scheme is used — a row is issued in `anonymous_sessions` and set as an httpOnly `sessionToken` cookie (not express-session; there is no `connect.sid` cookie or `sessions` table). A successful password reset invalidates the user's existing sessions.

### Admin Users
Admin login (`POST /api/admin/login` in `server/adminRoutes.ts`) creates a row in `adminSessions` (24-hour TTL). The session token is returned in a response header and must be sent as `Authorization: Bearer <token>` on subsequent admin API calls.

### Ban Check
A `checkIfBanned` middleware imported from `server/security.ts` inspects `bannedUsers` on every authenticated request and rejects banned users with HTTP 403.

---

## Database Driver Selection (`server/db.ts`)

The server auto-detects the database type from `DATABASE_URL`:

```
DATABASE_URL contains "neon.tech" / "neon.database" / ".neon." / "neon.build"
    └─► @neondatabase/serverless (WebSocket-based, used in Neon cloud)
Otherwise
    └─► node-postgres (pg Pool, used locally or against any standard Postgres)
```

Both paths produce the same Drizzle `db` object, so the rest of the codebase is driver-agnostic.

---

## Shared Code and Mobile Reuse

`shared/schema.ts` exports:

- Drizzle table definitions (single source of truth for the database schema)
- Zod insert schemas for input validation
- TypeScript inferred types (`User`, `Post`, `Message`, `Conversation`, etc.)
- Domain constants (`INTERESTS`, `LOCATIONS`, `CITY_COORDINATES`, `AGE_RANGES`, `GENDERS`)

Both the web server and the React web client import from `@shared/schema` via the TypeScript path alias. The mobile app (`mobile/`) consumes the same types through its `babel-plugin-module-resolver` configuration, enabling end-to-end type safety across all three runtimes.

`shared/avatarUtils.ts` provides deterministic DiceBear avatar URL generation (`generateAvatarFromUser()`), used by both `server/routes.ts` at registration time and by front-end components to render avatars.

---

## Key Infrastructure Decisions

| Decision | Rationale |
|----------|-----------|
| Single Express process for API + SPA | One process serves the REST API, the SPA, and the WebSocket on a single port — fewer moving parts to deploy and operate. (No longer tied to Replit; runs locally and in a container, production host TBD.) |
| `createApp()` factory split from bootstrap | `server/app.ts` builds the Express app so the supertest suite can mount it without binding a port; `server/index.ts` stays a thin env-load + start shim. |
| WebSocket on same `http.Server` | Avoids a second port; upgrade requests share the same TLS termination. |
| Auto-switching DB driver (Neon vs node-postgres) | `server/db.ts` uses the Neon serverless (WebSocket) driver when `DATABASE_URL` points at Neon, otherwise standard `pg.Pool`. `db` is typed so both keep full schema inference. |
| Containerized, reproducible environment | A Dockerfile + docker-compose (app + Postgres + migrate) bring the whole stack up with `docker compose up`. |
| Drizzle ORM with schema-first approach | `shared/schema.ts` is the canonical schema definition; `drizzle-kit push` / SQL migrations keep Postgres in sync. |
| PostGIS for spatial queries | `ST_DWithin` geography queries for local feed and nearby-user radius search. Requires `CREATE EXTENSION IF NOT EXISTS postgis;` on the database. |
| IP pseudonymization before logging | `server/ipPseudonymization.ts` SHA-256 hashes client IPs before they reach any log line or rate-limit key, satisfying GDPR data-minimization requirements. |
| Custom session-token auth (no express-session) | Sessions are rows in `anonymous_sessions` validated by `storage.getUserBySessionToken`; survives restarts and scales across processes without in-memory state. |
| CI gate + automated tests | GitHub Actions (`.github/workflows/ci.yml`) runs typecheck, ESLint, build, `npm audit --audit-level=high`, and the Vitest/supertest suite on every PR. |
| Sentry + request correlation | Env-gated Sentry (`SENTRY_DSN`) captures server errors; an `X-Request-Id` header correlates logs; `GET /api/health` exposes liveness. |

---

## Related Documentation

- Feature inventory: [Feature Overview](./03_feature_overview.md)
- Repository layout detail: [Repo Structure](../01_development/02_repo_structure.md)
- Backend internals: [Backend](../01_development/03_backend.md)
- API and WebSocket reference: [API and WebSocket](../01_development/06_api_and_websocket.md)
- Database schema: [Schema and Tables](../04_database/02_schema_and_tables.md)
- Security controls: [Security Baseline](../08_security/01_security_baseline.md)
- Privacy and GDPR: [Privacy and GDPR](../08_security/04_privacy_and_gdpr.md)
