# Hosting Overview

## Current Deployment Model

GeoWhisper (branded as **Coffeeshop**) currently runs on a **local machine** during this phase of development — the app via `npm run dev` and a local **PostgreSQL 17** instance. The project is **no longer hosted on Replit** (the `.replit` config and the `@replit/*` Vite plugins have been removed). The **production host is a single VPS at Contabo, in the EU** (set up with the [single-VPS runbook](./06_hetzner_deployment.md), which was written for a Hetzner CX22 and works unchanged) — it runs the app + PostGIS via `docker-compose.prod.yml` with Caddy handling TLS automatically. The plan is to migrate to a larger/managed host once there is meaningful traction.

The deployment is a monolithic Node.js application that handles both the HTTP API and client-asset delivery from a single process. To keep the runtime reproducible and portable to any future host, the repo now ships a **container** (`Dockerfile` + `docker-compose.yml`) that brings up the app plus its database with one command — see [Running with Docker](./05_running_with_docker.md). A VM/PM2 path (`deploy.sh` + `ecosystem.config.js`) remains available as an alternative.

## Architecture at a Glance

```
Internet  (or localhost during local-machine phase)
   │
   │  HTTPS (443) — TLS terminated by the future host / reverse proxy
   ▼
Node.js process  (port 5000, container-internal; host port varies)
   ├── Express HTTP server
   │     ├── /api/**  — REST API routes
   │     ├── /ws      — WebSocket upgrade
   │     └── /**      — serves dist/public/ (built React SPA)
   └── In-process bots (TriviaBot, SupportBot)
         │
         ▼
  PostgreSQL
  (local Postgres now; driver auto-switches to the Neon serverless
   driver when DATABASE_URL points at a serverless host — see server/db.ts)
```

## Where Each Piece Runs

| Component | Location | Notes |
|---|---|---|
| Node.js application | Contabo VPS (EU); Docker container as the migration vehicle | Listens on `0.0.0.0:5000` inside the process/container |
| React SPA | Served from `dist/public/` by the same Node.js process | Static files with long-lived cache headers for hashed assets |
| REST API | Same Node.js process, path prefix `/api` | CORS applied only to `/api` routes |
| WebSocket server | Same Node.js process, path `/ws` | Used for real-time chat |
| TriviaBot / SupportBot | In-process goroutines (async tasks) | Initialised after the HTTP server is listening |
| PostgreSQL database | Local Postgres now; any provider via `DATABASE_URL` | Driver auto-switches Neon vs node-postgres by connection string (`server/db.ts`) |

## Port Mapping

The app listens on port `5000` inside the process (override with `PORT`). There is no platform proxy in the current local-machine phase; the local dev server is typically reached on `5001` to avoid the macOS ControlCenter/AirPlay collision on `5000`, and the Docker stack maps the container's `5000` to a host port (see [Running with Docker](./05_running_with_docker.md)). TLS termination and external port mapping are the responsibility of whatever production host is eventually chosen; the app itself does not manage SSL certificates.

## Key Design Decisions

- **Single-process, single-port**: The same Express server handles the API, WebSockets, and static file delivery. There is no separate web server (e.g. Nginx) bundled with the application; a reverse proxy / TLS terminator is added by the host as needed.
- **Stateless application layer**: Authentication state lives in PostgreSQL (custom session tokens, validated per request). The application can be restarted or scaled without losing sessions.
- **No local disk persistence**: All durable data lives in the PostgreSQL database. The application's filesystem (`dist/`) is read-only after build and is rebuilt on each deployment / image build.

## Related Pages

- [Current Hosting](./02_current_hosting.md) — Local-machine phase, Docker container, PM2 reference, deployment scripts.
- [Running with Docker](./05_running_with_docker.md) — The reproducible container stack (app + Postgres).
- [Domains, SSL, and Networking](./03_domains_ssl_and_networking.md) — Custom domain, CORS whitelist, HTTPS redirect.
- [Future Hosting and Migration](./04_future_hosting_and_migration.md) — Choosing and migrating to a production host.
- [Build and Release Process](../02_installation/03_build_and_release_process.md) — How the deployment artifact is produced.
