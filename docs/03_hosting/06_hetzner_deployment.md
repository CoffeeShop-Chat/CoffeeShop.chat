# Single-VPS deployment (written for a Hetzner CX22)

> **coffeeshop.chat runs on a Contabo VPS in the EU** (4 vCPU / 8 GB when this note was
> written), not on Hetzner: the cheap Hetzner lines were sold out on the day of the first
> deploy. This runbook was followed as written; only the provider's console (B1) differs.
> The file keeps its name because other documents link to it. The Privacy Policy names the
> real host.

This is the pre-launch production host for GeoWhisper. The deployment vehicle is
`docker-compose.prod.yml` (PostGIS Postgres + Caddy auto-HTTPS + the Node app), which
runs as a four-service stack on a single **Hetzner CX22** VPS. For background on how
the local and production container configurations relate, see
[Running with Docker](./05_running_with_docker.md) and
[Current Hosting](./02_current_hosting.md).

## Prerequisites

Before starting the server runbook you need:

- Control of DNS for `coffeeshop.chat` (ability to create/change `A`/`AAAA` records).
- An `rclone`-able OneDrive account for off-box backups.
- An SSH key uploaded to the Hetzner Cloud console.
- The `chore/production-hosting-hetzner` branch merged to `main` (so `docker-compose.prod.yml`, `deploy/Caddyfile`, and `deploy/backup.sh` are present on the box).

## Gotchas

Four things that have burned deployments before — read before starting:

1. **`db:push` on a populated database** — the one-shot `migrate` service runs the
   schema step non-interactively (`npm run db:push:guarded`, see B9). Never run a bare
   `npm run db:push` against the production database: interactively it may prompt to
   truncate tables (see the CLAUDE.md migration gotchas), and with `--force` it drops
   whatever the code does not declare and reports success even when a statement
   failed. On a fresh VPS this is not a concern.

2. **HSTS preload** — the app sends `Strict-Transport-Security: max-age=...; preload`.
   Once HTTPS is live, browsers refuse plain HTTP to `coffeeshop.chat` for up to a
   year. **Get working HTTPS (B6 → B7) before announcing the URL to anyone.**

3. **Caddy ACME HTTP-01 challenge** — Caddy cannot obtain a Let's Encrypt certificate
   unless ports 80 and 443 are reachable from the internet *and* DNS is resolving to
   the server IP. Complete B2 (firewall) and B6 (DNS) before the first `compose up`
   in B7, or Caddy will loop retrying the ACME challenge.

4. **A `db:push` that both drops and creates a table** — drizzle-kit asks interactively
   whether it is a rename, `--force` does not answer it, and the no-TTY `migrate` step
   fails. Joining rules hit this: `server_settings` (new) arrived while `bean_orders`
   (removed in #108) still existed. Deploy the release that drops `bean_orders` before
   the one that adds `server_settings`, or add the table by SQL first:
   `CREATE TABLE IF NOT EXISTS server_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamp NOT NULL DEFAULT now(), updated_by uuid); ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_via varchar(10);`

5. **Postgres tuning and log caps live in `docker-compose.prod.yml`** (2026-12-16).
   The `db` service starts Postgres with `shared_buffers=2GB`, `effective_cache_size=5GB`,
   `work_mem=16MB`, `maintenance_work_mem=256MB`, `max_connections=100` and `shm_size: 1g`,
   sized for a 4 vCPU / 8 GB box. **On a smaller box lower them** (about 25% of RAM for
   `shared_buffers`, 60% for `effective_cache_size`) or Postgres will not start. Every
   service's Docker log is capped at 5 × 20 MB. The app's pool (`DB_POOL_MAX`, default 30)
   must stay well under `max_connections`. The first deploy that carries these settings
   **recreates the `db` container** — a few seconds of database restart — so do it at a
   quiet time.

6. **The app must keep idle connections longer than the proxy reuses them** (2026-12-31).
   Caddy keeps its connections to the app for reuse for two minutes. Node closes an idle
   one after about five seconds unless told otherwise, and the proxy only finds out when
   it writes to it: the request it sent at that moment is lost. Caddy repeats a GET by
   itself; a POST comes back as a **502**, which the app shows as "Message not sent".
   Production saw six of these in two hours of steady play, all on POSTs. The app now
   keeps idle connections for 130 seconds (`server/httpTimeouts.ts`,
   `HTTP_KEEP_ALIVE_SECONDS`). If you put another proxy or a load balancer in front, set
   that value above the proxy's own idle time. To check: `docker logs geowhisper-caddy-1
   2>&1 | grep -c "connection reset by peer"` should not grow between deploys.

---

## Runbook

Work through the tasks in order. Each group ends with a **Verify** line; do not
proceed until the check passes.

### B1 — Provision the CX22

1. In the [Hetzner Cloud console](https://console.hetzner.cloud), create a **CX22**
   (2 vCPU / 4 GB RAM / 40 GB SSD), image **Ubuntu 24.04**, in your preferred
   datacenter (Nuremberg / Helsinki / Ashburn). Attach your SSH key during creation.
   Note the public IPv4 address.

**Verify:**

```bash
ssh root@<IP> 'echo connected && lsb_release -d'
```

Expected: prints `connected` and `Description: Ubuntu 24.04 ...`.

---

### B2 — Base hardening

1. Create a non-root sudo user, copy your SSH key, and disable root SSH + password auth:

```bash
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy/
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl restart ssh
```

2. Firewall — allow only SSH, HTTP, and HTTPS:

```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
```

**Verify:** from a *new* terminal `ssh deploy@<IP>` succeeds; `ssh root@<IP>` is
refused; `ufw status` shows only ports 22, 80, and 443.

---

### B3 — Install Docker, rclone and age

All subsequent steps run as `deploy` unless noted.

```bash
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy
apt-get install -y rclone age
```

**Verify** (re-login as `deploy` so the docker group takes effect):

```bash
docker compose version
rclone version
age --version
```

Both commands should print version strings without errors.

---

### B4 — Clone the repo

```bash
sudo mkdir -p /opt/geowhisper && sudo chown deploy:deploy /opt/geowhisper
git clone <repo-url> /opt/geowhisper
cd /opt/geowhisper && git checkout main
```

**Verify:**

```bash
ls /opt/geowhisper/docker-compose.prod.yml deploy/Caddyfile deploy/backup.sh
```

All three files must be listed.

---

### B5 — Configure production env + Caddy email

1. Create the real env file from the template and fill in secrets:

```bash
cp .env.production.example .env.production
chmod 600 .env.production
# Generate secrets:
openssl rand -hex 24   # -> POSTGRES_PASSWORD (use the SAME value inside DATABASE_URL)
openssl rand -hex 32   # -> IP_HASH_SECRET
openssl rand -hex 32   # -> ADMIN_TWO_STEP_KEY (admin second sign-in step; required)
# Edit .env.production: set POSTGRES_PASSWORD, the matching password in DATABASE_URL,
# IP_HASH_SECRET, ADMIN_TWO_STEP_KEY, ALLOWED_ORIGINS=https://coffeeshop.chat, CANONICAL_HOST=coffeeshop.chat
nano .env.production
```

2. Set the real ACME notification email in `deploy/Caddyfile` (replace the
   placeholder `admin@coffeeshop.chat` with the actual address).

**Verify:**

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production config -q
grep -c CHANGE_ME .env.production
```

First command exits 0 (no output). Second returns `0` — no unreplaced placeholders.

---

### B6 — Point DNS

1. At your DNS provider, create an `A` record: `coffeeshop.chat → <IP>`. Add an
   `AAAA` record too if you are using IPv6.
2. Create the same record for `www.coffeeshop.chat`. `deploy/Caddyfile` redirects that name to
   the main address and needs the record to get its certificate. At Cloudflare keep both records
   on "DNS only".

**Verify** (wait for propagation — usually minutes):

```bash
dig +short coffeeshop.chat
dig +short www.coffeeshop.chat
```

Both must return `<IP>` before continuing. Caddy cannot complete the ACME HTTP-01 challenge
until DNS resolves here.

---

### B7 — First deploy

1. Build and start the full stack:

```bash
cd /opt/geowhisper
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

2. Watch `migrate` and `app` come up:

```bash
docker compose -f docker-compose.prod.yml logs -f migrate app
```

Wait until `migrate` exits 0 and `app` logs `serving` (or equivalent startup
message).

**Verify TLS and app:**

```bash
curl -sSI https://coffeeshop.chat/api/health
curl -sS  https://coffeeshop.chat/api/health
```

First command must return `HTTP/2 200` with a valid certificate (no `-k` flag).
Second command must return health JSON.

Also open `https://coffeeshop.chat` in a browser — the lock icon must be valid.

**Verify WebSocket + PostGIS:** register a profile with a location, confirm
nearby-user discovery returns results (exercises the PostGIS `ST_DWithin` path),
and confirm a chat message delivers in real time (WebSocket through Caddy).

> **Android App Links (assetlinks.json):** `GET /.well-known/assetlinks.json` is
> served **by the Node app** (`server/wellKnown.ts`), not a static file — `deploy/Caddyfile`
> is a bare `reverse_proxy app:5000` with no `file_server`/`root`, so every path (this one
> included) reaches Node and nothing shadows it. Verify with
> `curl -sS https://coffeeshop.chat/.well-known/assetlinks.json` (must be JSON `200` naming
> package `com.coffeeshopmobile`). Default publishes the debug-signing fingerprint; when the
> founder-held **upload keystore** is created, **APPEND** its SHA-256 fingerprint (and any
> Play App Signing re-signing fingerprint) to `ANDROID_CERT_SHA256_FINGERPRINTS` in
> `.env.production` — comma-separated, do **not** replace the debug one while debug installs
> exist — then restart `app` and re-verify Android link opening.

> **PostGIS auto-init note:** PostGIS is enabled automatically by the `postgis/postgis`
> image on a fresh database init — no manual `CREATE EXTENSION` is needed. (Only an
> imported dump into a plain Postgres would require running
> `db/migrations/enable_postgis.sql` first.)

> **If `migrate` or `app` fails on first boot** (fixed in-repo 2026-07-09, but know the shape):
> the bundled prod stack had three deploy-only bugs — `db:push` needs `--force` in the no-TTY
> migrate service (now in the compose command), the app needs `/app/logs` created + chowned to
> `node` (now in the Dockerfile), and esbuild's single-file bundle made migration CLI-guards
> self-`process.exit()` at startup (now gated by `GEOWHISPER_EMBEDDED`). See the "Production
> Docker deploy" gotcha in `CLAUDE.md` for the full diagnosis. Debug tips: `app` exiting **0**
> with no error = the bundling trap; a post-fix fatal error hides in `/app/logs/app.log`
> (`docker cp geowhisper-app-1:/app/logs/app.log -`), not stdout.

---

### B8 — Schedule backups + prove restore

1. Configure rclone for OneDrive (interactive; name the remote `onedrive`):

```bash
rclone config
```

2. Create the backup key pair — **on your own machine, not on the server**:

```bash
age-keygen -o coffeeshop-backup-key.txt     # prints "Public key: age1…"
```

   Put the public key in `/opt/geowhisper/.env.production` as `BACKUP_AGE_RECIPIENT=age1…`.
   Keep `coffeeshop-backup-key.txt` somewhere that outlives your laptop (a password manager).
   It never goes on the server: dumps hold personal data, and a copy of the key next to them
   would undo the encryption. **Lose the key and every backup is unreadable** — there is no
   recovery. With `BACKUP_AGE_RECIPIENT` unset the script refuses to run rather than write a
   readable dump; `BACKUP_ALLOW_PLAINTEXT=yes` is the explicit opt-out.

3. Dry-run the backup script:

```bash
APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup.sh
```

Expected output ends with `backup complete: … (<N> bytes, encrypted)`. Confirm the
`.sql.gz.age` file appears in OneDrive:

```bash
rclone ls onedrive:geowhisper-backups
```

   After the upload the script **reads the copy back** from the remote and compares it byte
   for byte with the file it wrote: an upload is not a backup until it can be fetched again.
   If the copy is missing or different the run ends with
   `ERROR: … the copy read back from … is missing or different` (exit code 1) and nothing is
   pruned, on the server or on the remote.

   Then the script prunes copies older than `RETENTION_DAYS` (14) on the server
   and on the remote. It touches only its own files (`geowhisper-*.sql.gz*`), so anything
   else kept in the remote folder stays. If the remote prune fails the run ends with
   `ERROR: … pruning old copies on … FAILED` and exit code 2: the new backup is safe, but
   old copies are still on the remote, past the 30 days the Privacy Policy gives for
   backups if it keeps failing. Look for that line in `backups/backup.log`.

   **A pruned copy is not gone on every remote.** On a personal OneDrive account a deleted
   file goes to the recycle bin and stays there for 30 days; rclone cannot delete for good
   there (`--onedrive-hard-delete` works on work and school accounts only). A backup is then
   still readable by whoever holds the key for up to `RETENTION_DAYS` + 30 days. If your
   Privacy Policy promises a shorter time, as coffeeshop.chat's does (30 days), either empty
   the remote's recycle bin by hand at least every two weeks (14 + 14 days), or use a remote
   that deletes for good. Found on 2026-12-29; until then nobody had looked in the bin.

   `backups/` sits inside the checkout but is listed in `.dockerignore`, so the dumps never
   enter an image (until 2026-12-26 the list did not name it, so nothing kept the dumps out
   of a build or of the rollback images made from it). To confirm after a build: `docker run --rm geowhisper-app ls /app/backups`
   must fail with "No such file or directory". Since 2026-12-29 the list also names settings files,
   keys (among them the Firebase key file names this project uses), certificates and dumps **in any folder**
   (`**/.env.*`, `**/*.pem`, `**/*.sql.gz`, …): a pattern
   without a slash matches the top folder only, so a copy one level down used to be taken into the image.

4. Add a nightly cron (as `deploy`):

```bash
crontab -e
```

Add the line:

```
15 2 * * * APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup.sh >> /opt/geowhisper/backups/backup.log 2>&1
45 2 * * * APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup-check.sh >> /opt/geowhisper/backups/backup.log 2>&1
```

   The second line is the alarm. After every **complete** run (dump, upload, read-back,
   prune) `backup.sh` writes the time to `backups/.last-success`; after a **failed** run it
   writes the time to `backups/.last-failure`. Half an hour later `backup-check.sh` sends one
   email when the last run failed, when no run completed in the last 24 hours
   (`BACKUP_MAX_AGE_HOURS`; the job never started), or when no complete run is recorded at
   all. It does that every night until a backup completes again. Before this check (added
   2026-12-29) a failed night left only a line in `backup.log`.

   Keep the check **less than an hour after the backup**. The 24 hours are measured when the
   check runs: after a night on which the backup never started, the note of the night before
   is then a little over 24 hours old. (The first version allowed 26 hours and did not look
   at failed runs, so one failed night would have gone unreported.)

   The email goes through the mail service the app already uses (`RESEND_API_KEY`,
   `FROM_EMAIL`) to `BACKUP_ALERT_EMAIL`, or to `MODERATION_ALERT_EMAIL` when that is unset;
   several addresses are separated by commas. It carries no personal data. See that it
   arrives:

```bash
APP_DIR=/opt/geowhisper /opt/geowhisper/deploy/backup-check.sh --test
```

   Exit codes: `0` fine (or test sent), `1` alert sent, `3` alert needed but a mail setting is
   missing, `4` alert needed but the email could not be sent. What the check cannot see: a
   server that is down (the uptime monitor covers that) and a mail service that is down.

5. **Prove restore** — a backup is not real until restore is proven. Run this **from the
   machine that holds the private key**: the dump is decrypted there and streamed back, so
   the key never touches the server. It loads the latest dump into a scratch database,
   counts the users, then drops it:

```bash
HOST=deploy@<IP>
DC="cd /opt/geowhisper && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db"
LATEST=$(ssh $HOST 'ls -t /opt/geowhisper/backups/geowhisper-*.sql.gz.age | head -1')

ssh $HOST "$DC psql -U geowhisper -d postgres -c 'CREATE DATABASE gw_restore_test;'"
ssh $HOST "cat $LATEST" | age -d -i coffeeshop-backup-key.txt | gunzip \
  | ssh $HOST "$DC psql -U geowhisper -d gw_restore_test >/dev/null"
ssh $HOST "$DC psql -U geowhisper -d gw_restore_test -c 'SELECT count(*) FROM users;'"
ssh $HOST "$DC psql -U geowhisper -d postgres -c 'DROP DATABASE gw_restore_test;'"
```

**Verify:** restore loads without error and the `users` count looks sane. A real restore
is the same pipeline aimed at the live database, with the app stopped first.

The steps above read the copy on the server's own disk. If the server is lost, the copy on
the remote is all there is. Prove at least once that a file **downloaded from the remote**
(from its website, without the server) restores on another machine. That machine needs the
private key, `age`, and a local PostgreSQL with PostGIS; a newer PostgreSQL than the
server's is fine. The dump names the server's database role (`POSTGRES_USER`, here
`geowhisper`) in its ownership lines, so create that role first:

```bash
psql -d postgres -c 'CREATE ROLE geowhisper NOLOGIN'
createdb gw_restore_drill
age -d -i coffeeshop-backup-key.txt ~/Downloads/geowhisper-YYYYMMDD-HHMMSS.sql.gz.age | gunzip \
  | psql -X -v ON_ERROR_STOP=1 -d gw_restore_drill >/dev/null
psql -d gw_restore_drill -c 'SELECT count(*) FROM users;'
dropdb gw_restore_drill
psql -d postgres -c 'DROP ROLE geowhisper'
```

Without the role the data still loads, but every ownership line fails (83 of them on
2026-12-29) and `ON_ERROR_STOP` stops at the first. Compare the downloaded file's checksum
with the server's copy while the server still exists (`sha256sum backups/<file>`), and the
number of tables and a few row counts with production. Then delete the downloaded file: it
holds everyone's data, readable by whoever holds the key.

This drill was run on 2026-12-29 with that day's backup (3.7 MB, 11.9 MB of SQL): the
checksums matched, the load took one second with no error, and the 77 tables and the row
counts matched production. With one backup a night, up to 24 hours of data can be lost.

---

### B9 — Update and rollback procedure

**Updating** (future deploys):

Production deploys **only `main` of the public repo** (`origin` on the box is
`https://github.com/CoffeeShop-Chat/CoffeeShop.chat.git`, read-only over HTTPS). Never
deploy a branch or a merge made on the server: between 20 and 22 December 2026
production ran merges that existed only on the box, so neither repo matched the code
serving users (fixed by public PR #35).

Build and migrate first, while the old app keeps serving, and switch only when both
succeed. A plain `up -d --build` stops the old app before the new `migrate` has passed,
so a failed migration means downtime (2026-12-22: about 6 minutes, until the previous
image was restored).

```bash
cd /opt/geowhisper
APP_DIR=/opt/geowhisper ./deploy/backup.sh          # encrypted backup first
git fetch origin && git checkout main && git merge --ff-only origin/main
docker tag geowhisper-app geowhisper-app:rollback-$(date +%Y%m%d-%H%M)   # current image
C="docker compose -f docker-compose.prod.yml --env-file .env.production"
$C build app migrate                                 # old app still serving
$C up --no-deps --no-build migrate                   # must exit 0 before going on
$C up -d --no-deps --no-build app                    # the switch: a few seconds
curl -s -o /dev/null -w '%{http_code}\n' https://coffeeshop.chat/api/health   # 200
./deploy/prune-docker.sh                             # last: free what the deploy left behind
```

`deploy/prune-docker.sh` keeps the three newest `rollback-<stamp>` images and removes the
older ones, and clears build cache unused for 24 hours (`KEEP_ROLLBACKS`,
`BUILD_CACHE_KEEP_HOURS`; `DRY_RUN=1` only lists). It touches nothing else: not the running
containers, the current image, the database volume or the backups. Run it only after the
health check answers 200, so the image you may need to roll back to is among the three kept.
Without it the disk fills: each deploy leaves a 2.8 GB image and several GB of build cache,
and on 2026-12-26, after 15 deploys in four days, the 72 GB disk was 78% full (42 GB cache,
14 old images). When the disk is full the build fails first, then Postgres stops accepting
writes. Check with `df -h /` and `docker system df`.

**A change to `deploy/Caddyfile` is not applied by the steps above**: they switch only the
app. `caddy reload` inside the container does not help either. The file is mounted by
itself, and git replaces it with a new file on checkout, so the running container still
holds the old one (checked 2026-12-31: host says "new", container says "old", until the
container is restarted). After the checkout holds the new file, restart the proxy:

```bash
$C restart caddy                                   # every open connection drops for a few seconds
```

or recreate it, which does the same and also throws away the proxy's old log with the old
container:

```bash
$C up -d --no-deps --force-recreate caddy
```

Recreate when the old log must go, as on the day the token filter was added (see
`docs/08_security/01_security_baseline.md` §7). Either way, check afterwards that the site
answers and that the container holds the new file: `docker exec geowhisper-caddy-1 grep -c
"replace token REDACTED" /etc/caddy/Caddyfile` prints `1` (it printed `0` before the filter).

**HTTP/3 is switched off** in `deploy/Caddyfile` (`servers { protocols h1 h2 }`). It runs over
UDP port 443, which `docker-compose.prod.yml` does not publish, but Caddy offers it to every
visitor by default. An iPhone's log of 2027-01-01 shows the phone trying it first on mobile
data and losing about a second before it used TCP. The `Alt-Svc: clear` header withdraws
the offer from devices that remember it (30 days). To use HTTP/3 instead, publish
`443:443/udp`, open it in the firewall and remove both lines. Check: `curl -sI
https://<your domain>/api/health | grep -i alt-svc` prints `alt-svc: clear`.

**The schema step is guarded** (`npm run db:push:guarded` → `scripts/guardedDbPush.ts`,
`server/schemaGuard.ts`). A bare `drizzle-kit push --force` has two traps, both reproduced
on 2026-12-26: it drops every table and column the code does not declare, and it exits 0
even when the database refuses a statement, with the statements before the failed one left
applied. Until 2026-12-26 every run also dropped and re-added a few unique rules, foreign
keys and indexes, so a failure in between could leave them missing without a sign; the
schema no longer declares anything that causes it (`shared/schema.ts`, note on
`LONG_FOREIGN_KEY_NAMES`). `migrate` therefore:

- **stops before changing anything** when the database has a table or column this code
  does not declare, and prints their names. That is how older code looks to a newer
  database.
- **fails after the push** when drizzle-kit printed a database error, or when a table,
  column, index, unique rule or foreign key the code declares is missing.
- **fails when drizzle-kit could not ask a question.** `--force` does not answer every
  question: when it adds a unique rule to a table that has rows it asks whether to
  truncate the table, and with no terminal it gives up with exit 0 and nothing applied.
  The step prints the question. The cause is in the schema, usually a multi-column
  `unique()` not declared in the table's column order (see the migrations doc); fix it
  there. Never answer that question by hand on production.

Exit code 0 from `migrate` means the database holds everything the code declares. When it
fails the app has not been switched, but the schema may be partly changed: read
`docker logs geowhisper-migrate-1`, fix the cause and run the step again before going on.
A long build over SSH can drop the connection; the build carries on, so reconnect and check
`tail /tmp/<log>` instead of starting a second build.

A release that removes a table or column on purpose needs one run that names what may go
(the refusal prints the exact line), after the backup:

```bash
ALLOW_SCHEMA_DROPS=old_table,users.old_column $C up --no-deps --no-build migrate
```

Give it on the command line, for that run only. Never save it in `.env.production`: there
it would allow the same drops on every later deploy. To see what a push of the built code
would drop or create, without changing anything:

```bash
$C run --rm --no-deps migrate npm run db:check
```

`db:push` in the `migrate` step drops the two geography GiST indexes
(`posts_location_geog_gist_idx`, `users_location_geog_gist_idx`) because drizzle-kit does
not know them; the app recreates them at boot (`server/migrations/addGeographyIndexes.ts`).
On today's data that takes milliseconds. On a very large `posts` table the rebuild briefly
blocks writes to it during startup.

**Rolling back** means switching the app back to the image tagged before the deploy. No
rebuild, and the database stays as it is:

```bash
docker tag geowhisper-app:rollback-<stamp> geowhisper-app
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --no-deps --no-build app
```

**Never roll back by rebuilding an older commit** (`git checkout <older>` and
`up -d --build`). That runs the schema step from the older code, and a bare push deleted
every table added since, with its rows (reproduced on 2026-12-26). The guard now refuses
it, but the rule stands: never run `migrate` from code older than the database.

The older image then runs against the newer schema. That is safe when the release being
undone only added things (tables, nullable columns, indexes). So keep releases additive:
stop using a column in one release and drop it in a later one, once there is no wish to go
back. If a release removed or renamed something the previous image needs, do not go back to
that image: fix forward. If data must come from the pre-deploy backup, restore it into a
separate database (B8, step 5) and carry across what was written since; never restore over
the only current copy.

The fastest cutover rollback when the app is unreachable is reverting the DNS `A`
record to the previous host's IP. No code change needed for a pure DNS rollback.
