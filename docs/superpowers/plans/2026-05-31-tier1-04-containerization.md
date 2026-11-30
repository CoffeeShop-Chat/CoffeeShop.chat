# Tier 1 · Plan 4 — Containerization + Replit Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the environment reproducible via a host-agnostic container (`docker compose up` boots app + Postgres on any machine), and remove the now-dead Replit coupling (`.replit`, `@replit/*` Vite plugins, the stale `SESSION_SECRET` in `setup-production-env.sh`).

**Architecture:** A single Docker image (full deps + built `dist/`) is used by two compose services: a `migrate` one-shot that runs `drizzle-kit push`, and the long-running `app`. A `db` service runs Postgres 16. The app waits for the DB to be healthy and migrations to complete. Local container runs with `DISABLE_HTTPS_REDIRECT=true` (no TLS terminator in front). Nothing forces a production host choice — the same image lifts to any host later.

**Tech Stack:** Docker (v29) + Compose v2, `node:20-bookworm-slim`, Postgres 16, Drizzle.

**Verified context:**
- Docker daemon is running locally (`docker info` OK). Local Postgres is on `5433` (managed by a LaunchAgent) — the compose DB uses host port `5434` to avoid a clash. Local dev server uses port `5001`; the container app uses host port `5000`.
- Build: `npm run build` → Vite client to `dist/public`, esbuild server (ESM, `--packages=external`) to `dist/index.js`. Runtime: `node dist/index.js`, serving the SPA from `process.cwd()/dist/public` and listening on `PORT` (default 5000).
- Because esbuild externalizes packages, **runtime needs `node_modules`**. `drizzle-kit` is a devDependency, so the image keeps full deps (so `migrate` can run `db:push`). Image-size optimization is a Tier-2 concern.
- In `NODE_ENV=production` the app enables an HTTPS-redirect middleware unless `DISABLE_HTTPS_REDIRECT=true` — the compose `app` sets it so the local plain-HTTP health check works.
- `vite.config.ts` imports `@replit/vite-plugin-runtime-error-modal` (line 4, used line 9) and conditionally `@replit/vite-plugin-cartographer` (lines 20-27, only when `REPL_ID` is set — never, off Replit). Both are devDependencies. The `html-transform` GA4 plugin and all aliases must be preserved.
- No app process currently runs from `deploy.sh`/PM2; Postgres is independent. So removing Replit config is safe. `deploy.sh` is a generic VM/PM2 path (not Replit-specific) — **keep it** as an alternative deploy option.
- Schema uses `gen_random_uuid()` (core in PG16) and plain `real` lat/long — **no PostGIS/extension needed**; `drizzle.config.ts` `extensionsFilters: ["postgis"]` only filters diffs and does not require the extension. Plain `postgres:16-alpine` works.

**Scope guard:** No app/business-logic changes. Do NOT delete `deploy.sh`. Do NOT remove the `replitAuthId` schema column or the Replit origin entries in `runtimeOrigins` (out of scope — harmless, and the column is a DB migration). Keep `npm run build` and `npm test` green.

---

## File Structure

- Modify `vite.config.ts` — remove the two `@replit/*` plugins.
- Modify `package.json` / `package-lock.json` — drop the two `@replit/*` devDeps.
- Delete `.replit`.
- Modify `setup-production-env.sh` — drop the unused `SESSION_SECRET`; fix the env template; remove the vanity status line.
- Modify `ecosystem.config.js` — remove the stale Replit-Autoscale comment.
- Create `Dockerfile`, `.dockerignore`, `docker-compose.yml`.
- Create `docs/03_hosting/05_running_with_docker.md`.
- Modify `technical-due-diligence-audit_2026-05-30.md` — §7 Infrastructure note.

---

### Task 1: Remove the `@replit/*` Vite plugins

**Files:**
- Modify: `vite.config.ts`
- Modify: `package.json`, `package-lock.json`

- [ ] **Step 1: Edit `vite.config.ts`**

Make exactly these changes:
- Delete line 4: `import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";`
- Delete the `runtimeErrorOverlay(),` entry (line 9).
- Delete the cartographer spread block (lines 20-27), i.e. the entire:
```ts
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer(),
          ),
        ]
      : []),
```
Leave `react()`, the `html-transform` GA4 plugin, `resolve.alias`, `root`, `build`, and `server` untouched. The `plugins` array should end up as `[react(), { html-transform... }]`.

- [ ] **Step 2: Uninstall the dependencies**

Run:
```bash
cd /path/to/GeoWhisper
npm uninstall @replit/vite-plugin-runtime-error-modal @replit/vite-plugin-cartographer
```
Expected: both removed from `package.json` devDependencies.

- [ ] **Step 3: Verify build + typecheck + tests still pass**

Run:
```bash
npm run check && echo CHECK_OK
npm run build && echo BUILD_OK
npm test 2>&1 | tail -4
```
Expected: `CHECK_OK`, `BUILD_OK`, and `15 passed` (0 skipped). If the build errors referencing a removed plugin, re-check the `plugins` array edits.

- [ ] **Step 4: Commit**

```bash
git add vite.config.ts package.json package-lock.json
git commit -m "chore(build): drop @replit/* Vite plugins (dead off Replit)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Delete `.replit` and de-stale the deploy scripts

**Files:**
- Delete: `.replit`
- Modify: `setup-production-env.sh`
- Modify: `ecosystem.config.js`

- [ ] **Step 1: Delete the Replit config**

Run: `git rm .replit`
Expected: `.replit` staged for deletion.

- [ ] **Step 2: Remove the unused `SESSION_SECRET` from `setup-production-env.sh`**

Read the full file first. Then:
- Remove the "Step 1: Generating secure SESSION_SECRET" block (the `SESSION_SECRET=$(node -e ...)` generation and its echo lines).
- In the env template heredoc, delete the two lines:
```
# Security - Session Secret (REQUIRED - DO NOT SHARE!)
SESSION_SECRET=$SESSION_SECRET
```
- Replace the header line `echo "Security Status: A- (92/100) - Production Ready!"` with `echo "Production Environment Setup"`.
- Add a short comment near the top noting: `# NOTE: This app uses custom session-token auth (httpOnly cookie). There is NO SESSION_SECRET.`
Leave the rest of the script (DATABASE_URL, NODE_ENV, ALLOWED_ORIGINS, TRUST_PROXY, PORT, GA4 template lines, and any save-to-file logic) intact.

- [ ] **Step 3: De-stale the `ecosystem.config.js` comment**

Replace the top comment block:
```js
// NOTE: This PM2 configuration is NOT used for Replit Autoscale deployments.
// Replit Autoscale runs the app directly using: node dist/index.js
// This file is kept for reference or alternative deployment methods only.
```
with:
```js
// PM2 process config for a VM/bare-metal deployment (an alternative to the
// Docker setup in docker-compose.yml). Used by deploy.sh.
```

- [ ] **Step 4: Verify the scripts are still valid shell/JS**

Run:
```bash
bash -n setup-production-env.sh && echo SETUP_SYNTAX_OK
node -e "require('./ecosystem.config.js'); console.log('ECOSYSTEM_OK')"
```
Expected: `SETUP_SYNTAX_OK` and `ECOSYSTEM_OK`.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: remove .replit; drop unused SESSION_SECRET from setup script

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Add the container (Dockerfile + compose + docs) and VERIFY it boots

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `docker-compose.yml`
- Create: `docs/03_hosting/05_running_with_docker.md`

- [ ] **Step 1: Create `.dockerignore`**

```
node_modules
.git
dist
mobile
logs
*.log
.env
.env.*
.remember
docs/superpowers
coverage
```

- [ ] **Step 2: Create `Dockerfile`**

```dockerfile
# Single-stage image: full deps + built dist/. Used by both the `app` and the
# one-shot `migrate` compose services (migrate needs the dev-dep drizzle-kit).
# Image-size optimization (slim runtime, omit dev) is a Tier-2 refinement.
FROM node:20-bookworm-slim

WORKDIR /app

# Build tools so native modules (e.g. bcrypt) compile if no prebuilt binary exists.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 5000
CMD ["node", "dist/index.js"]
```

- [ ] **Step 3: Create `docker-compose.yml`**

```yaml
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: geowhisper
      POSTGRES_PASSWORD: geowhisper
      POSTGRES_DB: geowhisper
    volumes:
      - pgdata:/var/lib/postgresql/data
    ports:
      - "5434:5432" # avoids the host's local Postgres on 5433
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U geowhisper -d geowhisper"]
      interval: 5s
      timeout: 5s
      retries: 12

  migrate:
    build: .
    command: ["npm", "run", "db:push"]
    environment:
      DATABASE_URL: postgresql://geowhisper:geowhisper@db:5432/geowhisper
      NODE_ENV: production
    depends_on:
      db:
        condition: service_healthy

  app:
    build: .
    environment:
      DATABASE_URL: postgresql://geowhisper:geowhisper@db:5432/geowhisper
      NODE_ENV: production
      PORT: "5000"
      ALLOWED_ORIGINS: http://localhost:5000
      # No TLS terminator in front of the local container, so disable the
      # production HTTPS redirect (legitimate use of this flag).
      DISABLE_HTTPS_REDIRECT: "true"
    ports:
      - "5000:5000"
    depends_on:
      db:
        condition: service_healthy
      migrate:
        condition: service_completed_successfully

volumes:
  pgdata:
```

- [ ] **Step 4: Build and run the stack, then verify it boots**

Run:
```bash
docker compose up --build -d
# wait for the app to come up (migrate runs first, then app)
sleep 25
docker compose ps
curl -fsS http://localhost:5000/api/health/trivia && echo " CONTAINER_HEALTH_OK"
```
Expected: `migrate` shows exited(0); `app` and `db` running; health JSON + `CONTAINER_HEALTH_OK`.
Troubleshooting:
- If `curl` gets a 301, `DISABLE_HTTPS_REDIRECT` isn't taking effect — check the `app` env.
- If `migrate` hangs, `drizzle-kit push` may be prompting; check `docker compose logs migrate`. On a fresh DB it should apply additively without prompts; if it prompts, change the migrate command to `sh -c "echo y | npm run db:push"`.
- If the build fails on a native module, confirm the `apt-get install python3 make g++` layer ran.
Give it more time if needed (`sleep 40`) — the first build compiles the client.

- [ ] **Step 5: Tear the stack down**

Run: `docker compose down`
Expected: containers stopped and removed (the `pgdata` volume persists).

- [ ] **Step 6: Write `docs/03_hosting/05_running_with_docker.md`**

```markdown
# Running with Docker (reproducible local + portable to any host)

The app and its database run as containers, so any machine with Docker can
recreate the full environment with one command. This is host-agnostic: the same
image runs locally today and lifts to any container host (ECS, a VM, a PaaS) later.

## Quick start

```bash
docker compose up --build -d      # builds the image, starts Postgres + app
curl http://localhost:5000/api/health/trivia   # should return health JSON
docker compose logs -f app        # follow app logs
docker compose down               # stop (database volume persists)
docker compose down -v            # stop AND wipe the database volume
```

## What the stack contains
- **db** — Postgres 16 (data persisted in the `pgdata` volume; host port `5434`).
- **migrate** — one-shot that runs `npm run db:push` to apply the Drizzle schema, then exits.
- **app** — the Express + built React app on host port `5000`.

## Configuration
Compose sets the needed env inline for local use:
`DATABASE_URL` (points at the `db` service), `NODE_ENV=production`, `PORT=5000`,
`ALLOWED_ORIGINS`, and `DISABLE_HTTPS_REDIRECT=true` (no TLS terminator in front
of the local container). For a real host, supply these via the platform's env/secret
store and put TLS termination (and remove the redirect bypass) in front.

## Notes
- The image keeps full dependencies so `migrate` can run `drizzle-kit push`. A
  slimmer production image (multi-stage, `--omit=dev`, separate migration job) is
  a planned Tier-2 refinement.
- Host port `5434` is used for Postgres to avoid clashing with a local Postgres on `5433`.
```

- [ ] **Step 7: Commit**

```bash
git add Dockerfile .dockerignore docker-compose.yml docs/03_hosting/05_running_with_docker.md
git commit -m "feat(infra): add Dockerfile + docker-compose (app+Postgres), verified boots

Host-agnostic reproducible environment; verified locally via docker compose up
+ /api/health. Migration runs as a one-shot service before the app.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Record the Infrastructure outcome

**Files:**
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Append the §7 note**

In the "### 7. Infrastructure & Hosting" section, append:
```
> 2026-05-31 (Tier 1 · Plan 4): Added Dockerfile + docker-compose (app + Postgres);
> environment is now reproducible via `docker compose up` (verified locally — app+DB
> boot, /api/health responds). Removed Replit coupling: deleted .replit, removed the
> @replit/* Vite plugins, dropped the unused SESSION_SECRET from setup-production-env.sh
> (custom token auth has no session secret). Infrastructure now ~3 (reproducible
> container); production host still TBD, and CSP/HTTPS-redirect hardening remains on the
> pre-launch checklist.
```

- [ ] **Step 2: Commit**

```bash
git add technical-due-diligence-audit_2026-05-30.md
git commit -m "docs: record Tier 1 containerization outcome (Infra ~3)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W3** — Dockerfile + docker-compose for reproducibility, `.dockerignore`, recreate-env docs, and deletion of vestigial Replit configs. The investigation refined "delete Replit-specific lines in deploy.sh/setup-production-env.sh" to: delete `.replit`, remove the `@replit/*` Vite plugins (the real Replit code coupling), drop the unused `SESSION_SECRET` from `setup-production-env.sh`, and de-stale the PM2 comment — while **keeping** `deploy.sh` (a legitimate non-Replit VM path) since no current process depends on it and Docker is additive, not a replacement.
- **Placeholder scan:** All file contents are complete and literal. Troubleshooting notes (Step 4) are bounded diagnostics, not placeholders.
- **Consistency:** `DATABASE_URL` is identical across `migrate` and `app`; the image (`build: .`) is shared; ports (`5000` app, `5434` db) are internally consistent and chosen to avoid the known local clashes (`5001` dev, `5433` local pg). `DISABLE_HTTPS_REDIRECT=true` is set precisely because the app runs `NODE_ENV=production` in-container.
- **Scope:** `deploy.sh`, `replitAuthId`, and the `runtimeOrigins` Replit entries are deliberately untouched. Build/tests stay green (Task 1 Step 3). The only verification that needs Docker is Task 3 — Docker is confirmed running.
