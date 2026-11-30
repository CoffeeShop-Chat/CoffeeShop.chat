# Prerequisites and Environment

## System Requirements

| Requirement | Minimum | Notes |
|---|---|---|
| Node.js | 20.x | 20 is the target runtime; `deploy.sh` enforces Node 18 as a floor |
| PostgreSQL | 14+ | Development currently uses a local **PostgreSQL 17** (on port `5433`); any PostgreSQL 14+ provider works |
| npm | 11.x | Pinned to npm 11 in CI and the Docker image (the version that authored `package-lock.json`); `npm ci` is used for reproducible installs |
| Docker | Optional | Only needed for the containerised workflow (see [Running with Docker](../03_hosting/05_running_with_docker.md)); not required for native local development |

No other system-level dependencies are required. The DB driver in `server/db.ts` auto-switches: it uses the `@neondatabase/serverless` driver only when `DATABASE_URL` points at a serverless host (e.g. `neon.tech`), and the standard `node-postgres` driver otherwise — so a local PostgreSQL instance is the normal path, but you can equally point `DATABASE_URL` at a remote serverless provider such as Neon.

---

## Environment Variables

The repository ships two example files:

- `.env.example` — development defaults
- `.env.production.example` — production-ready template

Copy the appropriate file and fill in the values before starting the application:

```bash
# Development
cp .env.example .env

# Production
cp .env.production.example .env.production
```

The server loads `.env` automatically at startup via `server/loadEnv.ts` (which calls `dotenv.config()` before any other module is evaluated).

### Full Variable Reference

| Variable | Required | Default / Placeholder | Description |
|---|---|---|---|
| `DATABASE_URL` | **Required** | `<DATABASE_URL>` | PostgreSQL connection string. Format: `postgresql://user:pass@host:5432/dbname`. Obtain from your PostgreSQL provider (Neon, Supabase, Railway, self-hosted). |
| `NODE_ENV` | **Required** | `development` | Set to `production` in production. Enables security features: HTTPS redirect, sanitised error responses, and production-only middleware. |
| `ALLOWED_ORIGINS` | **Required in production** | `http://localhost:5000,http://127.0.0.1:5000` | Comma-separated list of origins allowed by CORS for `/api` routes. In production, set to your actual domains (e.g. `https://coffeeshop.chat,https://www.coffeeshop.chat`). |
| `TRUST_PROXY` | **Required in production** | `1` | Set to `1` when the app runs behind a reverse proxy or CDN. Tells Express to trust `X-Forwarded-For` and `X-Forwarded-Proto` headers for accurate IP addresses and HTTPS detection. |
| `PORT` | Optional | `5000` | TCP port the HTTP server binds to. Locally `5001` is commonly used to avoid the macOS ControlCenter/AirPlay collision on `5000`. |
| `SENTRY_DSN` | Optional | unset (disabled) | Server-side error tracking DSN. No-op if unset. Not a secret (safe to embed). Wired up via `server/instrument.ts`. |
| `DISABLE_HTTPS_REDIRECT` | Optional | unset (redirect is on) | Set to `true` to suppress the server-side HTTPS redirect in `server/index.ts`. Only needed if your upstream proxy already handles the redirect and you want to avoid a double redirect. Has no effect in development. |
| `VITE_GA4_MEASUREMENT_ID` | Optional | `G-XXXXXXXXXX` | Google Analytics 4 Measurement ID. Injected into `index.html` at build time by the `html-transform` Vite plugin. The value in the example files is the project's live GA4 property; replace it if you fork the project. |
| `LOG_LEVEL` | Optional | `info` | Winston log level. Accepted values: `error`, `warn`, `info`, `debug`. |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Optional | `<path/to/serviceAccountKey.json>` | Path to a Firebase service-account JSON file. Used for push notification delivery. Preferred for development. |
| `FIREBASE_PROJECT_ID` | Optional | `<FIREBASE_PROJECT_ID>` | Firebase project ID. Used when Application Default Credentials are available (preferred for production deployments with workload identity). |
| `EMAIL_FROM` | Optional | `noreply@yourdomain.com` | Sender address for transactional emails (verification, password reset). |
| `EMAIL_USER` | Optional | `<EMAIL_USER>` | SMTP username. |
| `EMAIL_PASS` | Optional | `<EMAIL_PASS>` | SMTP password. |
| `SMTP_HOST` | Optional | `smtp.gmail.com` | SMTP server hostname. |
| `SMTP_PORT` | Optional | `587` | SMTP server port. |

> **Note:** There is no `SESSION_SECRET`. The app uses a custom session-token auth scheme (httpOnly cookie validated against the database), not signed session cookies — the Replit-era `SESSION_SECRET` and the `sessions` table have been removed.

---

## Notes on Security-Sensitive Variables

- `DATABASE_URL`, `EMAIL_PASS`, and the Firebase credentials are secrets. Store them in your hosting platform's secret/env-var manager, not in committed files.
- `.env` and `.env.production` are (and should remain) in `.gitignore`.
- `VITE_GA4_MEASUREMENT_ID` is embedded at build time into the client bundle; treat it as public.
