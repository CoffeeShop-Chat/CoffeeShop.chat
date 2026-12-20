# Running with Docker (reproducible local + portable to any host)

The app and its database run as containers, so any machine with Docker can
recreate the full environment with one command. This is host-agnostic: the same
image runs locally today and lifts to any container host (ECS, a VM, a PaaS) later.

## Quick start

```bash
docker compose up --build -d      # builds the image, starts Postgres + app
curl http://localhost:5050/api/health/trivia   # should return health JSON
docker compose logs -f app        # follow app logs
docker compose down               # stop (database volume persists)
docker compose down -v            # stop AND wipe the database volume
```

## What the stack contains
- **db** — PostGIS 16 (`postgis/postgis:16-3.4`, same as production; the `postgis` extension is created on first init of a fresh volume, so after switching from the old `postgres:16-alpine` run `docker compose down -v` once; data persisted in the `pgdata` volume; host port `5434`).
- **migrate** — one-shot that runs `npm run db:push` to apply the Drizzle schema, then exits.
- **app** — the Express + built React app (host port `5050` → container `5000`).

## Configuration
Compose sets the needed env inline for local use:
`DATABASE_URL` (points at the `db` service), `NODE_ENV=production`, `PORT=5000`,
`ALLOWED_ORIGINS` (`http://localhost:5050,http://localhost:5000`: the published host origin plus the container port), and `DISABLE_HTTPS_REDIRECT=true` (no TLS terminator in front
of the local container). For a real host, supply these via the platform's env/secret
store and put TLS termination (and remove the redirect bypass) in front.

## Notes
- The container runs as the non-root `node` user (uid 1000) at runtime. The build
  steps (`apt-get`, `npm ci`, `npm run build`) run as root; `USER node` is set just
  before `CMD` so the server — and the `migrate` job (`npm run db:push`) — drops
  privileges. Both only read the world-readable app files and write to the
  `node`-owned npm cache (`/home/node/.npm`).
- The image keeps full dependencies so `migrate` can run `drizzle-kit push`. A
  slimmer production image (multi-stage, `--omit=dev`, separate migration job) is
  a planned Tier-2 refinement.
- The pinned Node 24 image includes npm 11.21.3. CI uses the same npm version.
- Host port `5434` is used for Postgres to avoid clashing with a local Postgres on `5433`.
- The app is mapped to host port `5050` (not `5000`) because macOS ControlCenter /
  AirPlay Receiver commonly occupies `5000`. Adjust the mapping freely; the
  container always listens on `5000` internally.
```
