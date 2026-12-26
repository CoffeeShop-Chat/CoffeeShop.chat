# Current Hosting

## Platform

The application is **no longer hosted on Replit** — the `.replit` config has been deleted and the `@replit/*` Vite plugins removed.

**Production host: a Contabo VPS in the EU** (4 vCPU / 8 GB at the time of writing; the Privacy Policy names it) — runs `docker-compose.prod.yml` (Caddy TLS termination + PostGIS Postgres), with encrypted off-box pg_dump + rclone backups. It is an intentionally cheap single server, chosen with a plan to migrate when the app gets traction. Deploy and rollback are manual. See the [single-VPS deployment runbook](./06_hetzner_deployment.md) for the full setup and operational details; it was written for a Hetzner CX22 and was followed unchanged on Contabo.

During local development the app runs on a **local machine**. Two host-agnostic paths are in place so that migration to any future host requires minimal change:

- **Docker container** — a `Dockerfile` and `docker-compose.yml` bring up the app plus a Postgres database with a single `docker compose up`. This is the primary portability layer and is documented in detail in [Running with Docker](./05_running_with_docker.md).
- **VM / PM2** — `deploy.sh` + `ecosystem.config.js` remain as an alternative for deploying to a VPS or bare-metal server (see below).

### Local Runtime

- **Node.js 20+** runs the app.
- **PostgreSQL 17**, running locally on port `5433`, backs development. The app connects via `DATABASE_URL`; the DB driver in `server/db.ts` auto-selects the standard `node-postgres` driver for a local Postgres and the Neon serverless driver only when `DATABASE_URL` points at a serverless host.
- `npm run dev` starts the dev server (`tsx server/index.ts` with Vite HMR). It binds to `PORT` (default `5000`); locally `5001` is commonly used to dodge the macOS ControlCenter/AirPlay collision on `5000`.

### Environment Variables

There is no platform secret manager in the local phase; required variables (`DATABASE_URL`, `ALLOWED_ORIGINS`, etc.) come from a local `.env` file loaded by `server/loadEnv.ts`. Note the auth scheme uses custom session tokens and has **no `SESSION_SECRET`**. See [Prerequisites and Environment](../02_installation/01_prerequisites_and_environment.md) for the full reference.

---

## Build and Run Commands

The production run is unchanged regardless of host:

1. `npm run build` — Vite (client → `dist/public/`) then esbuild (server → `dist/index.js`).
2. `npm run ensure:trivia` — idempotent trivia seed (no-op if the table is already populated).
3. `npm start` — `NODE_ENV=production node dist/index.js`.

The Docker image runs this same sequence at build/startup; the one-shot `migrate` service applies the Drizzle schema before the app starts (see [Running with Docker](./05_running_with_docker.md)).

---

## PM2 Configuration (VM Reference)

The repository includes `ecosystem.config.js` as a reference for deploying to a VM — for example on a VPS or bare-metal server — as an alternative to the container path.

```js
// ecosystem.config.js
module.exports = {
  apps: [{
    name:             'coffeeshop',
    script:           './dist/index.js',
    instances:        'max',
    exec_mode:        'cluster',
    env:              { NODE_ENV: 'production', PORT: 5000 },
    env_file:         '.env.production',
    error_file:       './logs/err.log',
    out_file:         './logs/out.log',
    log_date_format:  'YYYY-MM-DD HH:mm:ss Z',
    merge_logs:       true,
    autorestart:      true,
    max_memory_restart: '1G',
    watch:            false,
    max_restarts:     10,
    min_uptime:       '10s',
    kill_timeout:     5000
  }]
};
```

Notable settings:
- `instances: 'max'` and `exec_mode: 'cluster'` use all available CPU cores. Authentication state lives in PostgreSQL (custom session tokens), so multiple Node instances share it transparently.
- `max_memory_restart: '1G'` — PM2 restarts a worker if it exceeds 1 GB RSS.
- `autorestart: true`, `max_restarts: 10` — automatic recovery on crash.

---

## Automated Deployment Script (deploy.sh)

`deploy.sh` automates a VM deployment sequence and documents the intended steps for manual or CI-driven deployments to a host.

Steps performed by `deploy.sh`:

1. Verify an environment file (`.env.<environment>`) exists.
2. Confirm `DATABASE_URL` is set in the environment file.
3. Assert Node.js ≥ 18.
4. `npm ci --only=production` — clean, locked dependency install.
5. `npm run check` — TypeScript type check.
6. Export environment variables from the env file and run `npm run db:push`.
7. `npm run build` — build client and server.
8. Verify `dist/index.js` and `dist/public/` exist.
9. Start (or restart) the app with PM2 using `ecosystem.config.js`.

Usage:

```bash
chmod +x deploy.sh
./deploy.sh production
```

---

## Production Environment Setup Script (setup-production-env.sh)

`setup-production-env.sh` is a helper that prints (or optionally saves) a production env file template. It is intended as a one-time setup aid, not a deployment step. It no longer generates a `SESSION_SECRET` — the custom session-token auth scheme has none.

```bash
./setup-production-env.sh
```

The script will prompt before writing `.env.production` to disk.

---

## Graceful Shutdown

The server in `server/index.ts` registers `SIGTERM` and `SIGINT` handlers that close the HTTP server cleanly and force-exit after a 10-second timeout. This is compatible with container lifecycle signals (Docker, any container host) and PM2 cluster management.
