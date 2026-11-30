# Hetzner CX22 Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deploy GeoWhisper to a single Hetzner CX22 VPS via Docker Compose (PostGIS Postgres, Caddy auto-HTTPS, off-box `pg_dump`+`rclone` backups) for the pre-launch phase, under $10/month.

**Architecture:** One VPS runs a four-service compose stack — `caddy` (TLS reverse proxy) → `app` (Node) → `db` (Postgres+PostGIS), plus a one-shot `migrate`. The app holds WebSockets and in-process bots, so nothing may spin down; PostGIS is mandatory for `ST_DWithin` location queries. Avatars are generated URLs, so no object storage is needed and the whole app fits in one box.

**Tech Stack:** Docker Compose, `postgis/postgis:16-3.4`, Caddy 2, existing `node:20-bookworm-slim` app image, `rclone` (OneDrive), Ubuntu 24.04 + `ufw`.

**Source spec:** `docs/superpowers/specs/2026-06-05-hosting-plan-design.md`

**Timing:** Repo artifacts (Phase A) can be built and committed **now**. The server runbook (Phase B) executes on the box **~2026-06-12**, after the founder's minor app changes land. Phase A is fully testable locally without the box existing.

---

## File Structure

**Phase A — repo artifacts (committed to git):**
- Create: `docker-compose.prod.yml` — production stack (root, beside `docker-compose.yml`)
- Create: `deploy/Caddyfile` — Caddy reverse-proxy + auto-TLS config
- Create: `deploy/backup.sh` — nightly `pg_dump` → gzip → `rclone` to OneDrive
- Modify: `.env.production.example` — add compose-internal DB vars + `IP_HASH_SECRET`
- Create: `docs/03_hosting/06_hetzner_deployment.md` — server provisioning runbook
- Modify: `docs/03_hosting/02_current_hosting.md`, `docs/03_hosting/04_future_hosting_and_migration.md`, `docs/00_overview/04_roadmap.md`, `CLAUDE.md` — reflect the chosen host

**Phase B — executed on the VPS (no repo changes):** provision → harden → DNS → clone → env → deploy → verify TLS → backups cron → cutover.

---

## Phase A — Repo artifacts (do now)

### Task 1: Production env template

**Files:**
- Modify: `.env.production.example`

The existing template assumes an external managed `DATABASE_URL`. For the single-box compose, the DB is the internal `db` service, and compose needs `POSTGRES_*` for interpolation. Also add `IP_HASH_SECRET` (currently missing — without it, GDPR IP-hash pseudonymization is unstable across restarts).

- [ ] **Step 1: Append the compose/Hetzner block to `.env.production.example`**

Add this block at the end of the file:

```bash
# ==========================================
# SINGLE-VPS (Hetzner CX22) DOCKER-COMPOSE DEPLOY
# Used by docker-compose.prod.yml. Run compose with:
#   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
# ==========================================

# Postgres container credentials (compose interpolates these into the db service)
POSTGRES_USER=geowhisper
POSTGRES_PASSWORD=CHANGE_ME_use_openssl_rand_hex_24
POSTGRES_DB=geowhisper

# DATABASE_URL points at the internal compose `db` service (NOT an external host).
# Keep user/password/db in sync with POSTGRES_* above.
DATABASE_URL=postgresql://geowhisper:CHANGE_ME_use_openssl_rand_hex_24@db:5432/geowhisper

# REQUIRED: stable pepper for GDPR IP-hash pseudonymization (survives restarts).
# Generate once: openssl rand -hex 32
IP_HASH_SECRET=CHANGE_ME_openssl_rand_hex_32

# NOTE: Do NOT set DISABLE_HTTPS_REDIRECT here. Caddy terminates TLS and sets
# X-Forwarded-Proto=https; with TRUST_PROXY=1 the app sees the request as secure,
# so the in-app HTTPS redirect is a no-op (no loop). Leaving it enforced is correct.

# DELIBERATELY UNSET during the 6-month free-Pro phase (features fail-closed-off):
#   SSLCOMMERZ_STORE_ID / SSLCOMMERZ_STORE_PASSWORD  (Bean purchase)
#   APP_ATTEST_APP_ID                                 (iOS attestation)
#   PLAY_INTEGRITY_SA_JSON / ANDROID_PACKAGE_NAME     (Android attestation)
```

- [ ] **Step 2: Verify the keys are present**

Run: `grep -E '^(POSTGRES_USER|POSTGRES_DB|IP_HASH_SECRET|DATABASE_URL)=' .env.production.example`
Expected: all four lines printed.

- [ ] **Step 3: Commit**

```bash
git add .env.production.example
git commit -m "chore(hosting): add single-VPS compose env template (POSTGRES_*, IP_HASH_SECRET)"
```

---

### Task 2: Production compose stack + Caddy config

**Files:**
- Create: `docker-compose.prod.yml`
- Create: `deploy/Caddyfile`

- [ ] **Step 1: Create `deploy/Caddyfile`**

```caddyfile
# Caddy v2 — automatic Let's Encrypt TLS + reverse proxy to the app container.
# WebSocket upgrades (/ws) are proxied transparently by reverse_proxy.
{
	# ACME expiry/issuance notices. Replace with your real email before deploy.
	email admin@coffeeshop.chat
}

coffeeshop.chat {
	encode zstd gzip
	reverse_proxy app:5000
}
```

- [ ] **Step 2: Create `docker-compose.prod.yml`**

```yaml
# Production stack for a single VPS (Hetzner CX22). Run with:
#   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
#
# Differences from docker-compose.yml (local dev):
#   - db uses the PostGIS image (location queries need ST_DWithin/geography)
#   - Caddy terminates TLS in front of the app (auto Let's Encrypt)
#   - restart: unless-stopped on long-lived services
#   - only Caddy publishes host ports (80/443); app/db stay on the internal network
services:
  db:
    image: postgis/postgis:16-3.4
    restart: unless-stopped
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 5s
      timeout: 5s
      retries: 12

  migrate:
    build: .
    command: ["sh", "-c", "npm run db:push && npm run ensure:trivia"]
    env_file: .env.production
    depends_on:
      db:
        condition: service_healthy

  app:
    build: .
    restart: unless-stopped
    env_file: .env.production
    expose:
      - "5000"
    depends_on:
      db:
        condition: service_healthy
      migrate:
        condition: service_completed_successfully

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./deploy/Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - app

volumes:
  pgdata:
  caddy_data:
  caddy_config:
```

> **PostGIS note:** the `postgis/postgis` image auto-runs `CREATE EXTENSION postgis` in `POSTGRES_DB` on first init, so a fresh box needs no manual extension step. If you ever import an existing dump into a plain Postgres, run `db/migrations/enable_postgis.sql` first.

- [ ] **Step 3: Verify the compose file parses with the example env**

Run: `docker compose -f docker-compose.prod.yml --env-file .env.production.example config -q`
Expected: exit 0, no output (structurally valid; interpolation resolves).

- [ ] **Step 4: Verify PostGIS actually loads (local smoke, db service only)**

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production.example up -d db
sleep 8
docker compose -f docker-compose.prod.yml --env-file .env.production.example exec -T db \
  psql -U geowhisper -d geowhisper -c "CREATE EXTENSION IF NOT EXISTS postgis; SELECT postgis_version();"
docker compose -f docker-compose.prod.yml --env-file .env.production.example down
```
Expected: a `postgis_version()` row like `3.4 USE_GEOS=1 ...`. (Uses the placeholder password from the example — fine for a throwaway local check.)

- [ ] **Step 5: Commit**

```bash
git add docker-compose.prod.yml deploy/Caddyfile
git commit -m "feat(hosting): production docker-compose (PostGIS + Caddy auto-HTTPS)"
```

---

### Task 3: Off-box backup script

**Files:**
- Create: `deploy/backup.sh`

- [ ] **Step 1: Create `deploy/backup.sh`**

```bash
#!/usr/bin/env bash
# Nightly off-box Postgres backup for GeoWhisper.
#   pg_dump (from the compose db container) -> gzip -> rclone to OneDrive.
# Schedule via cron (see docs/03_hosting/06_hetzner_deployment.md). Restore test
# is documented in the same runbook — a backup is not real until restore is proven.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/geowhisper}"
COMPOSE_FILE="$APP_DIR/docker-compose.prod.yml"
ENV_FILE="$APP_DIR/.env.production"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
RCLONE_REMOTE="${RCLONE_REMOTE:-onedrive:geowhisper-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

# Pull POSTGRES_USER / POSTGRES_DB from the env file (no secrets echoed).
# shellcheck disable=SC1090
source <(grep -E '^POSTGRES_(USER|DB)=' "$ENV_FILE")

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/geowhisper-$STAMP.sql.gz"

docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T db \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" | gzip > "$OUT"

# Fail loudly if the dump is suspiciously small (< 1 KB usually means an error).
if [ "$(stat -c%s "$OUT")" -lt 1024 ]; then
  echo "ERROR: backup $OUT is < 1KB — aborting (no upload, no prune)." >&2
  exit 1
fi

rclone copy "$OUT" "$RCLONE_REMOTE"

# Prune local + remote copies older than retention.
find "$BACKUP_DIR" -name 'geowhisper-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
rclone delete --min-age "${RETENTION_DAYS}d" "$RCLONE_REMOTE" || true

echo "backup complete: $OUT ($(stat -c%s "$OUT") bytes)"
```

- [ ] **Step 2: Make it executable + syntax-check**

Run: `chmod +x deploy/backup.sh && bash -n deploy/backup.sh && echo OK`
Expected: `OK` (no syntax errors).

- [ ] **Step 3: Prove the dump+restore round-trips against the local dev DB**

This validates the `pg_dump | gzip` core against the running local dev stack (`docker-compose.yml`, service `db`, user/db `geowhisper`):

```bash
docker compose up -d db && sleep 8
docker compose exec -T db pg_dump -U geowhisper -d geowhisper | gzip > /tmp/gw-test.sql.gz
test "$(stat -c%s /tmp/gw-test.sql.gz)" -gt 1024 && echo "DUMP OK"
# Restore into a scratch DB to prove the dump is loadable:
docker compose exec -T db psql -U geowhisper -d postgres -c "DROP DATABASE IF EXISTS gw_restore_test; CREATE DATABASE gw_restore_test;"
gunzip -c /tmp/gw-test.sql.gz | docker compose exec -T db psql -U geowhisper -d gw_restore_test >/dev/null
docker compose exec -T db psql -U geowhisper -d gw_restore_test -c "\dt" | head
docker compose exec -T db psql -U geowhisper -d postgres -c "DROP DATABASE gw_restore_test;"
```
Expected: `DUMP OK`, and `\dt` lists the app tables in the restored scratch DB.

- [ ] **Step 4: Commit**

```bash
git add deploy/backup.sh
git commit -m "feat(hosting): off-box pg_dump + rclone backup script"
```

---

### Task 4: Server provisioning runbook doc

**Files:**
- Create: `docs/03_hosting/06_hetzner_deployment.md`

- [ ] **Step 1: Write the runbook**

Create `docs/03_hosting/06_hetzner_deployment.md` containing the full Phase B procedure below (provision → harden → DNS → clone → env → deploy → verify → backups → cutover → rollback), plus the restore-test procedure from Task 3. Keep prose surgical and match the KB style. Cross-link from this doc back to `02_current_hosting.md` and `05_running_with_docker.md`.

The doc body is the **Phase B** section of this plan, written as numbered operator steps with the exact commands and the expected output for each.

- [ ] **Step 2: Verify it's listed in the hosting index**

Add the new page to the hosting section of `docs/main.md`:
```
- [06 Hetzner Deployment](./03_hosting/06_hetzner_deployment.md)
```
Run: `grep -n "06_hetzner_deployment" docs/main.md`
Expected: one match.

- [ ] **Step 3: Commit**

```bash
git add docs/03_hosting/06_hetzner_deployment.md docs/main.md
git commit -m "docs(hosting): Hetzner CX22 provisioning + deploy runbook"
```

---

### Task 5: Reflect the chosen host across the KB

**Files:**
- Modify: `docs/03_hosting/02_current_hosting.md`
- Modify: `docs/03_hosting/04_future_hosting_and_migration.md`
- Modify: `docs/00_overview/04_roadmap.md`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update `02_current_hosting.md`**

Replace the "Platform: Local Machine (production host TBD)" framing with: pre-launch production runs on a **Hetzner CX22** via `docker-compose.prod.yml` (Caddy TLS, PostGIS), link to `06_hetzner_deployment.md`. Keep the local-dev runtime notes.

- [ ] **Step 2: Update `04_future_hosting_and_migration.md`**

Change "Status: Host not yet chosen" → Hetzner CX22 selected for pre-launch; keep the migration-vehicle (container) guidance and the "migrate on traction" trigger.

- [ ] **Step 3: Update the roadmap**

In `docs/00_overview/04_roadmap.md`, flip the relevant rows: "Off-Replit hosting" note and any "production host is TBD" / "Automated production deploy" notes now point to the Hetzner pre-launch host (deploy automation still Planned).

- [ ] **Step 4: Update `CLAUDE.md` Development Commands**

Add a one-line note under the containerized section:
```
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build   # Production single-VPS stack (Hetzner; Caddy TLS + PostGIS). See docs/03_hosting/06_hetzner_deployment.md
```

- [ ] **Step 5: Verify no stale "host TBD" claims remain in hosting docs**

Run: `grep -rni "host.*tbd\|not yet chosen\|production host has been chosen" docs/03_hosting/ docs/00_overview/04_roadmap.md`
Expected: no matches (or only historical/migration context you intentionally kept).

- [ ] **Step 6: Commit**

```bash
git add docs/03_hosting/02_current_hosting.md docs/03_hosting/04_future_hosting_and_migration.md docs/00_overview/04_roadmap.md CLAUDE.md
git commit -m "docs(hosting): record Hetzner CX22 as the pre-launch production host"
```

---

## Phase B — Server runbook (execute on the box ~2026-06-12)

> These steps run **on the VPS**, not in the repo. They are also mirrored into
> `docs/03_hosting/06_hetzner_deployment.md` (Task 4). Do them in order on move day.
> Prereqs: the Phase A branch is merged; you control DNS for `coffeeshop.chat`;
> you have an `rclone`-able OneDrive account.

### Task B1: Provision the CX22
- [ ] In the Hetzner Cloud console, create a **CX22** (2 vCPU / 4 GB / 40 GB), image **Ubuntu 24.04**, in a location you prefer (Nuremberg/Helsinki/Ashburn), with your **SSH key** added. Note the public IPv4.
- [ ] Verify: `ssh root@<IP> 'echo connected && lsb_release -d'` → prints `connected` and Ubuntu 24.04.

### Task B2: Base hardening
- [ ] Create a non-root sudo user, copy your SSH key to it, disable root SSH + password auth:
```bash
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy/
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl restart ssh
```
- [ ] Firewall — allow only SSH/HTTP/HTTPS:
```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
```
- [ ] Verify: from a new terminal `ssh deploy@<IP>` works; `ssh root@<IP>` is refused; `ufw status` shows 22/80/443 only.

### Task B3: Install Docker + rclone
- [ ] Install Docker Engine + compose plugin (official convenience script) and add `deploy` to the docker group:
```bash
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy
apt-get install -y rclone
```
- [ ] Verify (as `deploy`, re-login for group): `docker compose version` and `rclone version` both print versions.

### Task B4: Clone the repo
- [ ] As `deploy`:
```bash
sudo mkdir -p /opt/geowhisper && sudo chown deploy:deploy /opt/geowhisper
git clone <repo-url> /opt/geowhisper
cd /opt/geowhisper && git checkout main
```
- [ ] Verify: `ls /opt/geowhisper/docker-compose.prod.yml deploy/Caddyfile deploy/backup.sh` lists all three.

### Task B5: Configure production env + Caddy email
- [ ] Create the real env file from the template and fill secrets:
```bash
cp .env.production.example .env.production
chmod 600 .env.production
# Generate secrets:
openssl rand -hex 24   # -> POSTGRES_PASSWORD (use the SAME value inside DATABASE_URL)
openssl rand -hex 32   # -> IP_HASH_SECRET
# Edit .env.production: set POSTGRES_PASSWORD, the matching password in DATABASE_URL,
# IP_HASH_SECRET, ALLOWED_ORIGINS=https://coffeeshop.chat, CANONICAL_HOST=coffeeshop.chat
nano .env.production
```
- [ ] Set the real ACME email in `deploy/Caddyfile` (replace `admin@coffeeshop.chat`).
- [ ] Verify: `docker compose -f docker-compose.prod.yml --env-file .env.production config -q` exits 0; `grep -c CHANGE_ME .env.production` returns `0`.

### Task B6: Point DNS
- [ ] Create an `A` record `coffeeshop.chat → <IP>` (and `AAAA` if using IPv6) at your DNS provider.
- [ ] Verify: `dig +short coffeeshop.chat` returns `<IP>` (wait for propagation; usually minutes). **Do this before first compose-up so Caddy can complete the ACME HTTP-01 challenge.**

### Task B7: First deploy
- [ ] Build + start the stack:
```bash
cd /opt/geowhisper
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```
- [ ] Watch migrate + app come up: `docker compose -f docker-compose.prod.yml logs -f migrate app` until migrate exits 0 and app logs "serving".
- [ ] Verify TLS + app:
  - `curl -sSI https://coffeeshop.chat/api/health` → `HTTP/2 200` with a valid cert (no `-k`).
  - `curl -sS https://coffeeshop.chat/api/health` → health JSON.
  - Open the site in a browser → loads over HTTPS; lock icon valid.
- [ ] Verify WebSocket + PostGIS by exercising the app: register a profile with a location, confirm nearby-user discovery returns results (PostGIS path) and a chat message delivers in real time (WebSocket through Caddy).

### Task B8: Schedule backups + prove restore
- [ ] Configure rclone OneDrive remote named `onedrive`: `rclone config` (interactive; create remote, name it `onedrive`).
- [ ] Dry-run the backup: `APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup.sh` → prints `backup complete: …`; confirm the file appears in OneDrive (`rclone ls onedrive:geowhisper-backups`).
- [ ] Add a nightly cron (as `deploy`): `crontab -e` →
```
15 2 * * * APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup.sh >> /opt/geowhisper/backups/backup.log 2>&1
```
- [ ] **Prove restore:** pull the latest dump and load it into a scratch DB, then drop it:
```bash
cd /opt/geowhisper
LATEST=$(ls -t backups/geowhisper-*.sql.gz | head -1)
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db \
  psql -U geowhisper -d postgres -c "CREATE DATABASE gw_restore_test;"
gunzip -c "$LATEST" | docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db \
  psql -U geowhisper -d gw_restore_test >/dev/null
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db \
  psql -U geowhisper -d gw_restore_test -c "SELECT count(*) FROM users;"
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db \
  psql -U geowhisper -d postgres -c "DROP DATABASE gw_restore_test;"
```
- [ ] Verify: the restore loads without error and the `users` count is sane.

### Task B9: Update + rollback procedure (document & smoke-test once)
- [ ] Update flow (for future deploys): `cd /opt/geowhisper && git pull && docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build` (migrate runs first, then app restarts). Smoke-test once now to confirm it's clean.
- [ ] Rollback: `git checkout <previous-commit> && docker compose … up -d --build`; fastest cutover rollback is reverting the DNS `A` record. (No code change — just confirm both paths are written into the runbook doc.)

---

## Notes for the executor

- **Do not** run `npm run db:push` interactively against a populated prod DB if it ever prompts to truncate (the CLAUDE.md migration gotchas) — the one-shot `migrate` service runs it non-interactively on a fresh DB, which is the expected pre-launch path.
- **HSTS preload:** the app sends `Strict-Transport-Security` with `preload`. Once HTTPS is live, browsers refuse plain HTTP to `coffeeshop.chat` for up to a year — so **B6/B7 ordering matters**: DNS + working TLS before announcing the URL.
- **Caddy ACME** needs ports 80 and 443 reachable from the internet (B2 opens them) and DNS resolving (B6) before B7.
```
