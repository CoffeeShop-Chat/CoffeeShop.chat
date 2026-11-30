# GeoWhisper Production Hosting — Design Spec

**Date:** 2026-06-05
**Status:** Approved (design), pending implementation plan
**Author:** Engineering (with Claude)
**Decision owner:** muntasir (single founder)
**Timing:** Hosting move is **not immediate** — minor app changes come first; the move
is targeted for **~2026-06-12** (about one week out). The implementation plan below is
prepared in advance so it's ready to execute once those changes land.

---

## 1. Goal & Context

GeoWhisper (CoffeeShop.chat) has **no production host** — it currently runs on a local
machine (`docs/03_hosting/02_current_hosting.md`). Standing up a real host is the true
"step zero" that unblocks both the web launch **and** a meaningful Google Play closed
test (the Android build must point at a hosted backend, not a laptop).

This spec selects a host and defines the deployment for the **pre-launch phase only**.

### Constraints (founder-stated)
- **Budget: < $10/month** (ideally ~$5).
- **Speed is not a priority** now — latency to Bangladesh can be sub-optimal.
- **Will migrate later** once the app gets traction; this is intentionally a
  throwaway-friendly, low-lock-in setup.
- **Monetization is off for the first 6 months** (everyone gets free Pro), so
  payment/attestation features stay unconfigured and fail-closed-off.

### Success criteria
- The app is reachable over HTTPS at the production domain, 24/7, without spin-down.
- Location discovery + local feed work (PostGIS present).
- Real-time chat (WebSocket) and in-process bots/sweeps run continuously.
- Nightly off-box database backup with a tested restore.
- Total recurring cost < $10/month.

---

## 2. Decision: Hetzner CX22 (single VPS, self-hosted docker-compose)

### Why these constraints eliminate cheap PaaS free tiers
Two verified codebase facts drive the choice:

1. **The process can never sleep.** The server holds persistent WebSocket connections
   (`/ws`) and runs in-process background loops — duel-expiry sweep every 5 min
   (`server/routes.ts:1266`), presence/maintenance intervals (`server/index.ts:196`),
   plus the trivia/support/duel bots. Any platform that idles the container
   (Render Free's 15-min spin-down, serverless, Railway app-sleep) would silently
   break chat and the bots.
2. **PostgreSQL must have PostGIS.** Discovery **and** the local feed run
   `ST_DWithin(ST_Point(lng,lat)::geography, …)` (`server/storage.ts:558, 948, 1074`).
   Without PostGIS, location — the core feature — fails. Several cheap managed Postgres
   offerings (e.g. Railway's default) do not ship PostGIS.

A third fact **simplifies** hosting: avatars are **generated URLs**
(`generateAvatarFromUser`), not uploaded files — so there is **no object-storage/S3
requirement** and the entire app fits in one box.

**Conclusion:** the best sub-$10 fit is a single small VPS running the existing
`docker-compose.yml`, not a managed PaaS (which only fits if you pay extra for
managed PostGIS-Postgres, busting the budget).

### Chosen host
**Hetzner Cloud CX22** — 2 vCPU / 4 GB RAM / 40 GB NVMe / 20 TB traffic, x86_64,
~€4.5/mo incl. IPv4.

### Alternatives considered (rejected for now)
| Option | Why not (now) |
|---|---|
| Oracle Cloud Always Free (Ampere A1) | $0 and 24 GB RAM, but signup capacity errors, idle-reclaim risk (needs keep-warm cron), account-lock reports. Too much reliability risk for a real launch. Keep as a $0 fallback. |
| DigitalOcean/Vultr Bangalore (~$6) | Closest to BD (~40 ms), but cheapest tier is 1 GB RAM — tight for app+Postgres+PostGIS in one box. |
| Render / Railway / Fly.io | Free tiers spin down (kill WebSockets/bots) or lack default PostGIS; Fly managed Postgres starts ~$38/mo. |

x86_64 means the **official `postgis/postgis` image** runs with no ARM concerns, and
the existing app `Dockerfile` needs no architecture changes.

---

## 3. Topology

A single Hetzner CX22 running **Docker Compose** with four services:

```
Internet ──► Caddy (:80/:443, auto-HTTPS) ──► app (Node, :5000) ──► db (Postgres + PostGIS)
                                                          └─ migrate (one-shot, runs on deploy)
```

- **Caddy** — reverse proxy + automatic Let's Encrypt TLS (no Certbot cron to maintain).
- **app** — the existing image (`node:20-bookworm-slim`, `dist/index.js`).
- **db** — Postgres **with PostGIS**.
- **migrate** — one-shot `npm run db:push` that runs before `app` on each deploy
  (already in the compose file).

This same box is the backend the **Android closed-test** build points at — one host
unblocks both web launch and the Play 12-tester / 14-day test.

---

## 4. Required production-specific changes

These go in a **new `docker-compose.prod.yml`** so the local dev compose
(`docker-compose.yml`) stays untouched.

### 4.1 PostGIS image (critical)
The current compose `db` service uses `postgres:16-alpine`, which has **no PostGIS** —
location would fail at runtime. The prod `db` service must use the official
**`postgis/postgis:16-3.4`** image. The extension is created once via the existing
`db/migrations/enable_postgis.sql` (`CREATE EXTENSION IF NOT EXISTS postgis;`), run after
the DB is healthy and before/with the `migrate` step.

### 4.2 Restart policy + TLS posture
- Add `restart: unless-stopped` to `app` and `db`.
- **Drop `DISABLE_HTTPS_REDIRECT`** in production — Caddy terminates TLS and handles the
  HTTP→HTTPS redirect.
- Keep `TRUST_PROXY=1` / `app.set('trust proxy', 1)` (the app sits behind Caddy).
- `app` no longer publishes a host port directly; only Caddy exposes 80/443. `app`
  listens on `:5000` on the internal compose network.

### 4.3 Caddy service
Add a `caddy` service with a minimal `Caddyfile`:
```
coffeeshop.chat {
    reverse_proxy app:5000
}
```
Caddy auto-provisions and renews Let's Encrypt certs; persist its `/data` and `/config`
volumes so certs survive restarts.

---

## 5. Domain & HTTPS

- Point the **coffeeshop.chat** A record at the box's public IPv4 (and AAAA at IPv6 if used).
- Set `ALLOWED_ORIGINS` and `CANONICAL_HOST` to the real domain.
- ⚠️ **HSTS preload caveat:** the app sends an HSTS `preload` header — once HTTPS works,
  browsers refuse plain HTTP to the domain for up to a year. **Verify TLS is fully working
  before cutting DNS over.** (Already documented in `docs/03_hosting/04_future_hosting_and_migration.md`.)

---

## 6. Secrets / environment

A `.env` file on the box (`chmod 600`, **never committed**), supplied to compose.

**Required now:**
- `DATABASE_URL` — internal compose URL to the `db` service.
- `NODE_ENV=production`
- `ALLOWED_ORIGINS` — `https://coffeeshop.chat` (+ any extra origins).
- `CANONICAL_HOST=coffeeshop.chat`
- `TRUST_PROXY=1`
- `IP_HASH_SECRET` — `openssl rand -hex 32`. **Set it** so the GDPR IP-hash
  pseudonymization stays stable across restarts.

**Optional (set when the feature is enabled):**
- Email: `RESEND_API_KEY`, `FROM_EMAIL`, `APP_URL`.
- Push: `FIREBASE_*`.

**Deliberately unset** (so they fail-closed-off, matching the 6-month free-Pro plan):
- `SSLCOMMERZ_*`, `APP_ATTEST_APP_ID`, `PLAY_INTEGRITY_SA_JSON` / `ANDROID_PACKAGE_NAME`.

---

## 7. Backups (off-box; preserves current model)

- **Nightly `pg_dump` cron** of the production database.
- **`rclone` upload to the existing OneDrive** target (same off-machine destination used
  today — $0 extra), with **7–14 day retention**.
- A **documented, tested restore** (restore the latest dump into a throwaway DB and verify
  row counts / a smoke query) — backups are not real until a restore is proven.

No managed-DB backup fee; stays under budget.

---

## 8. Hardening & operations

### Hardening (standard VPS baseline)
- SSH **key-only** login (password auth disabled), root login disabled; run app as non-root.
- `ufw` firewall: allow **22, 80, 443** only.
- Optional `fail2ban` on SSH.
- Docker daemon log rotation to protect the 40 GB disk.

### Deploy / update workflow
```
git pull
docker compose -f docker-compose.prod.yml up -d --build
```
The one-shot `migrate` service runs first (db:push), then `app` (re)starts. Simple and
adequate pre-launch.

### Rollback
- Previous image remains available; `git checkout <prev-tag> && docker compose … up -d --build`.
- DNS revert is the fastest cutover rollback if needed.

---

## 9. Out of scope (deferred by YAGNI)

Explicitly **not** building now — all deferred to the post-traction migration:
- CDN, load balancer, multi-region, autoscaling.
- Managed database / read replicas.
- CI-built/registry-pushed images and automated blue-green deploys.
- Uptime monitoring/alerting (tracked separately in the roadmap).

These match the founder's stated migration trigger ("change hosting later if we get a
good response").

---

## 10. Documentation to update on implementation

Per `CLAUDE.md` (docs-as-code), the implementation must update:
- `docs/03_hosting/02_current_hosting.md` — replace "host TBD / local machine" with the
  Hetzner setup.
- `docs/03_hosting/04_future_hosting_and_migration.md` — mark Hetzner as the chosen
  pre-launch host; keep the migration guidance.
- `docs/00_overview/04_roadmap.md` — flip "production host TBD" items.
- `CLAUDE.md` — note the prod compose file + PostGIS image if commands change.

---

## 11. Open assumptions (confirmed with founder)

- Domain is **coffeeshop.chat**, used from launch (not a temporary subdomain).
- Self-managed Postgres backups via **OneDrive + rclone** are acceptable (vs. a paid
  managed DB).
