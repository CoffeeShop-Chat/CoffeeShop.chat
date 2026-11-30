# Install and Run

## 1. Clone and Install Dependencies

```bash
git clone <repository-url>
cd GeoWhisper

# Install all dependencies using the lockfile for a reproducible install
npm ci
```

Use `npm ci` (not `npm install`) to ensure exact versions from `package-lock.json` are used. In a CI/CD context or on a fresh deployment machine this is especially important.

---

## 2. Configure Environment

Create your environment file before starting the server — the process exits early if `DATABASE_URL` is missing.

```bash
cp .env.example .env
# Edit .env and fill in at minimum: DATABASE_URL
```

See [Prerequisites and Environment](./01_prerequisites_and_environment.md) for the full variable reference. (There is no `SESSION_SECRET` — the app uses custom session-token auth.)

> **Prefer containers?** `docker compose up --build` starts the app together with a Postgres database and applies the schema automatically — no local Postgres or `.env` editing needed. See [Running with Docker](../03_hosting/05_running_with_docker.md). The steps below cover the native (non-Docker) workflow.

---

## 3. Apply Database Migrations

```bash
npm run db:push
```

This runs `drizzle-kit push`, which applies the Drizzle ORM schema to the target database. Run it once after initial setup and again whenever the schema changes.

---

## 4. Running in Development

```bash
npm run dev
```

**What this does:** runs `NODE_ENV=development tsx server/index.ts` directly.

- `tsx` compiles TypeScript on-the-fly — no separate build step required.
- Vite's development server is started in-process (via `setupVite` in `server/vite.ts`) and handles hot module replacement for the React client.
- The server listens on port `5000` (or `PORT` if overridden). On macOS, set `PORT=5001` to avoid the ControlCenter/AirPlay collision on `5000`.
- API logs include full response bodies to aid debugging.
- CORS allows all origins, and no HTTPS redirect is applied.

You should see output like:

```
serving on port 5000
TriviaBot initialized successfully
SupportBot initialized successfully
All initialization complete, server is ready
```

The application (API + client) is then accessible at `http://localhost:5000`.

---

## 5. Running in Production

Production requires a build step before the server starts.

### 5a. Build

```bash
npm run build
```

This runs two bundlers in sequence (see the full breakdown in [Build and Release Process](./03_build_and_release_process.md)):

1. **Vite** bundles the React client into `dist/public/`
2. **esbuild** bundles the Express server into `dist/index.js`

### 5b. Start

```bash
npm start
```

**What this does:** runs `NODE_ENV=production node dist/index.js`.

- The server reads `.env` (or platform-injected env vars) on startup.
- Static client files are served from `dist/public/` directly by Express.
- HTTPS redirect is enforced unless `DISABLE_HTTPS_REDIRECT=true`.
- API error responses are sanitised (no stack traces).
- The server listens on `0.0.0.0:<PORT>`.

### Build Output Summary

| Path | Contents |
|---|---|
| `dist/public/` | Compiled React SPA (HTML, hashed JS/CSS bundles, assets) |
| `dist/index.js` | Self-contained Express server bundle (ESM format) |

The server checks for both paths at startup and exits with a clear error message if either is missing.

---

## 6. Useful Supporting Scripts

| Script | Command | Purpose |
|---|---|---|
| Type check | `npm run check` | Run `tsc` without emitting — catches type errors before build |
| Lint | `npm run lint` | Run ESLint over the repo (`eslint.config.js`) |
| Tests | `npm test` | Run the Vitest suite (`vitest run`); these also run in CI on every PR |
| DB migrations | `npm run db:push` | Apply Drizzle schema to the database |
| Seed trivia | `npm run ensure:trivia` | Idempotent: seeds trivia questions only if the table is empty |
| Seed trivia (force) | `npm run seed:trivia` | Always runs the full seed |
| Fetch trivia (API) | `npm run fetch:trivia` | Pull fresh questions from external trivia API |
| Trivia stats | `npm run trivia:stats` | Print counts/coverage for loaded trivia questions |
