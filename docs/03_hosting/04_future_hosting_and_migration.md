# Future Hosting and Migration

> **Pre-launch host: Hetzner CX22 VPS** (see [Hetzner Deployment Runbook](./06_hetzner_deployment.md)). The app is no longer on Replit; it now runs on a single Hetzner CX22 VPS via `docker-compose.prod.yml` (Caddy TLS + PostGIS). This is an intentionally cheap (<$10/mo) pre-launch choice. This page documents how to migrate to a larger host when the app gets traction — a reproducible Docker container already exists as the portability layer, so migration is largely a matter of pointing that container at a new host.

---

## Motivation

The pre-launch host (Hetzner CX22) was chosen for cost and simplicity. When the app gains traction, a migration will be driven by:

- Cost predictability at scale.
- Full control over the runtime environment, CPU, and memory limits.
- Geographic placement (latency for the user base).
- Compliance or data-residency requirements.

---

## Migration Vehicle: the Docker Container

The repo ships a `Dockerfile` and `docker-compose.yml` (app + Postgres + a one-shot `migrate` job) — see [Running with Docker](./05_running_with_docker.md). Because the same image runs locally today and on any container host later, the container is the recommended migration vehicle: pick a host, supply the env/secrets via the host's mechanism, put TLS termination in front, and run the image. The VM/PM2 path below remains a fully supported alternative.

---

## Target Platform Options

The application has no platform-specific code. (Historical Replit env-var auto-injection — `REPL_ID`, `REPL_SLUG`, `REPL_OWNER` — and the Cartographer dev plugin have been removed.) Any standard Node.js host, or any container host, is viable.

| Option | Notes |
|---|---|
| Container platform (e.g. Railway, Render, Fly.io, ECS) | Drop-in for the existing image; set env vars in the platform dashboard. See [Running with Docker](./05_running_with_docker.md). |
| VPS / bare metal (e.g. DigitalOcean, Hetzner) | Full control; either run the container or use PM2 (`ecosystem.config.js`) + Nginx reverse proxy. `deploy.sh` automates the non-container deployment sequence. |
| Kubernetes | Suitable for multi-region or high-availability requirements; adds operational complexity. |

---

## Environment Parity Checklist

When migrating, ensure the new environment replicates these runtime conditions:

- [ ] Node.js 24.x installed.
- [ ] All required environment variables set: `DATABASE_URL`, `NODE_ENV=production`, `ALLOWED_ORIGINS`. (No proxy setting exists: the app trusts exactly one proxy in front of it, see `03_domains_ssl_and_networking.md`.) (There is no `SESSION_SECRET` — auth uses custom session tokens.)
- [ ] `ALLOWED_ORIGINS` updated to include the new domain(s).
- [ ] `DISABLE_HTTPS_REDIRECT` evaluated — if the new reverse proxy already redirects HTTP to HTTPS, set this to `true` to avoid a double redirect.
- [ ] The `app.set('trust proxy', 1)` configuration in `server/index.ts` remains appropriate. If the new platform uses a different proxy depth, adjust the value accordingly.

---

## PostgreSQL Provider

The app currently uses a local PostgreSQL 17 instance. `server/db.ts` auto-selects the driver by `DATABASE_URL`: standard `node-postgres` for a conventional Postgres, or the `@neondatabase/serverless` driver when the URL points at a serverless host (e.g. `neon.tech`). When migrating to a different PostgreSQL provider (e.g. Neon, Supabase, RDS, self-hosted), the `DATABASE_URL` string is the only change required for the basic connection. Verify:

- The new provider supports the PostgreSQL feature set used by Drizzle ORM schemas (standard PostgreSQL 14+).
- Connection pooling is configured appropriately for the expected concurrent connection count.
- PostGIS extension is enabled if geospatial queries are in use (see `db/migrations/enable_postgis.sql`; the `postgis/postgis` Docker image handles this automatically on a fresh init — see the [Hetzner Deployment Runbook](./06_hetzner_deployment.md) B7 note).

---

## Build Artifact Portability

The build output (`dist/index.js` + `dist/public/`) is self-contained aside from `node_modules`. A migration can:

1. Build on the new host: `npm ci && npm run build && npm run ensure:trivia`.
2. Or build in CI and copy artifacts to the host (verify `node_modules` or use `--packages=external` awareness that `node_modules` must be present at runtime).

---

## Domain and SSL

When `coffeeshop.chat` is pointed at the chosen production host:

1. Update DNS records to point to the host's IP or load-balancer hostname.
2. Provision a TLS certificate. Let's Encrypt (via Certbot) is the standard approach for Nginx-based deployments; most PaaS providers handle this automatically.
3. Update `ALLOWED_ORIGINS` if the domain changes.
4. Allow DNS propagation time (typically up to 48 hours but usually much faster).

The HSTS preload header (`preload: true`) means browsers will refuse HTTP connections to `coffeeshop.chat` for up to a year after first visit. Ensure HTTPS is working on the new host before cutting over DNS.

---

## Rollback Plan

Keep the previous deployment live and reachable until the new host is verified stable. DNS failover (by reverting the DNS record) is the fastest rollback path if issues arise post-migration.
