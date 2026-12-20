# Local Setup

This guide walks you through getting GeoWhisper running on your local machine. The server and client are served together on a single port from `server/index.ts`.

## Prerequisites

| Tool | Minimum version |
|------|----------------|
| Node.js | 24 |
| npm | 11 or newer (`engines` in `package.json`) — `npm install -g npm@11`. The npm 10 bundled with Node 20/22 cannot read `package-lock.json` (`npm ci` fails with "Missing: bufferutil@4.2.0 from lock file") |
| PostgreSQL | 14+ (local) **or** a [Neon](https://neon.tech) database URL |

> The server auto-detects Neon URLs and switches to the `@neondatabase/serverless` WebSocket driver; all other connection strings use the standard `pg` driver. See `server/db.ts`.

---

## Steps

### 1. Install dependencies

```bash
npm install
```

### 2. Create `.env`

Copy the example file and fill in the required values:

```bash
cp .env.example .env
```

Open `.env` in an editor. The required and optional variables are described below.

#### Required variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Full PostgreSQL connection string — `postgresql://user:pass@host:5432/db` |
| `SESSION_SECRET` | Secret used to sign session cookies. Generate with: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` (must be 128 hex characters in production) |
| `ALLOWED_ORIGINS` | Comma-separated list of allowed CORS origins — e.g. `https://coffeeshop.chat,https://www.coffeeshop.chat`. Localhost origins are added automatically in development. |
| `TRUST_PROXY` | Set to `1` when running behind a reverse proxy (nginx, load balancer). Required for correct IP handling. |

#### Optional variables

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default: `5000`) |
| `NODE_ENV` | `development` or `production` (default: `development`) |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Absolute path to a Firebase service account JSON file — enables FCM push notifications |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | The same key as one line of JSON (single-quoted in an env file) — the form to use in Docker, where the container cannot see a key file. Wins over the path when both are set |
| `FIREBASE_PROJECT_ID` | Firebase project ID — on its own it selects Application Default Credentials (Google infrastructure only); next to a key it overrides the key's project |
| `EMAIL_FROM` | Sender address for transactional emails |
| `EMAIL_USER` / `EMAIL_PASS` | SMTP credentials |
| `SMTP_HOST` / `SMTP_PORT` | SMTP server settings (default host: `smtp.gmail.com`, port: `587`) |
| `VITE_GA4_MEASUREMENT_ID` | Google Analytics 4 Measurement ID (prefix `G-`) |
| `DISABLE_HTTPS_REDIRECT` | Set to `true` to skip the production HTTPS redirect |
| `SENTRY_DSN` | Sentry DSN for error/performance reporting. When unset, Sentry initialisation in `server/instrument.ts` is a no-op. |

> Never commit `.env` to version control. It is listed in `.gitignore`.

### 3. Push the database schema

```bash
npm run db:push
```

This runs `drizzle-kit push`, which applies the Drizzle ORM schema from `shared/schema.ts` to the target database. All migration SQL files are also stored in `migrations/`.

### 4. Start the development server

```bash
npm run dev
```

This executes `NODE_ENV=development tsx server/index.ts`. The server binds to `0.0.0.0:5000`. Vite's dev middleware is mounted inside the Express app and serves the React client at the same port with Hot Module Replacement.

Open `http://localhost:5000` in your browser.

> **Note**: `server/index.ts` is a thin bootstrap — it imports `./instrument` (Sentry, env-gated) first, then builds the Express app via the `createApp()` factory in `server/app.ts`, then starts the listener and background workers. See [Backend](./03_backend.md).

### 5. Run the test suite (optional)

Tests use [Vitest](https://vitest.dev) + supertest and run against a dedicated `geowhisper_test` database (never your dev DB). Provision it once:

```bash
scripts/setup-test-db.sh
```

Then:

```bash
npm test            # run all tests once (vitest run)
npm run test:watch  # watch mode
```

The integration tests import the Express app directly via `createApp()` (no listener), so they exercise real routes against the test DB. A guarded `resetDb()` helper refuses to run against a non-test database.

### 6. Lint (optional)

```bash
npm run lint        # eslint . — flat config in eslint.config.js
```

The baseline is lenient: errors fail, warnings are allowed.

---

## Running with Docker

As an alternative to a local Node + PostgreSQL setup, the app and a PostgreSQL instance can be started together:

```bash
docker compose up
```

This builds the image from `Dockerfile` and brings up the services defined in `docker-compose.yml`. Provide the required environment variables (e.g. via `.env`) as usual.

---

## npm scripts reference

| Script | Command |
|---|---|
| `npm run dev` | Start the development server with Vite HMR |
| `npm run build` | Vite build of the client + esbuild bundle of the server |
| `npm start` | Run the production build (`NODE_ENV=production node dist/index.js`) |
| `npm run check` | Run the TypeScript compiler (`tsc`) with no emit |
| `npm run lint` | Run ESLint (`eslint .`) using the flat config |
| `npm test` | Run the Vitest suite once (`vitest run`) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run db:push` | Push Drizzle schema to the database |

See [Development Workflow](./07_development_workflow.md) for the full list of npm scripts including trivia data utilities.

---

## Troubleshooting

**"DATABASE_URL must be set"** — The server throws this error immediately on startup if the variable is missing. Check that your `.env` file is in the repo root and is readable.

**CORS errors in browser** — `ALLOWED_ORIGINS` must exactly match the origin shown in the browser address bar (scheme, hostname, port). No trailing slash.

**HTTPS redirect loop** — If you are running locally behind a proxy that terminates TLS, set `TRUST_PROXY=1` and ensure the proxy forwards the `X-Forwarded-Proto` header.

**Push notifications not arriving** — Verify `FIREBASE_SERVICE_ACCOUNT_PATH` points to a valid service account file and the path has read permissions (`chmod 600`), or that `FIREBASE_SERVICE_ACCOUNT_JSON` holds the whole key on one single-quoted line. The startup log says which credentials were used, or names the setting that could not be read; `GET /api/server-info` shows `features.pushProjectId` when push is configured.
