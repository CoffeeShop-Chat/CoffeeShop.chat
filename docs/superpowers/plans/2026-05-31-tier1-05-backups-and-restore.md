# Tier 1 · Plan 5 — Local Postgres Backups + Tested Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the local Postgres an automated, off-machine backup with a *tested* restore, so a disk failure no longer means losing all user data — closing the framework's named red flag ("backups exist but no one has tested a restore").

**Architecture:** A `backup-db.sh` script runs `pg_dump` (custom format) into the OneDrive-synced folder (off-machine) with rotation, scheduled daily by a launchd agent. A `restore-db.sh` script restores any dump into a target DB, guarded so it cannot clobber the live `geowhisper` DB. A one-time restore drill proves a backup is restorable by restoring into a scratch DB and verifying row counts. RTO/RPO are documented; the stale Neon backup doc is rewritten.

**Tech Stack:** PostgreSQL 17 client tools, bash, macOS launchd.

**Verified environment facts (critical):**
- Live DB: `DATABASE_URL=postgresql://user@localhost:5433/geowhisper` (in repo `.env`), **PostgreSQL 17.10**, local trust auth (no password). 31 public tables.
- **PATH `pg_dump` is 16.13 and will FAIL against the v17 server** ("server version mismatch"). The pg17 tools are at `/opt/homebrew/opt/postgresql@17/bin/{pg_dump,pg_restore,psql}`. Scripts MUST use these.
- Off-machine backup dir (exists, writable): `/path/to/backups` (OneDrive-synced → genuinely off the machine).
- Postgres is started by an existing LaunchAgent (`~/Library/LaunchAgents/com.geowhisper.postgresql17.plist`), so adding a backup LaunchAgent fits the existing pattern.
- Repo path: `/path/to/GeoWhisper`.

**Scope guard:** Backup/restore tooling + schedule + docs only. No app code changes. The restore drill MUST use a scratch DB (`geowhisper_restore_check`), never the live `geowhisper`. Dumps contain personal data — they go only to the user's private OneDrive folder (encryption-at-rest of dumps is a Tier-2 note).

---

## File Structure

- Create `scripts/backup-db.sh` — pg_dump → OneDrive, rotate.
- Create `scripts/restore-db.sh` — guarded restore + verify.
- Create `scripts/launchd/com.geowhisper.backup.plist` — daily schedule (repo template).
- Rewrite `docs/04_database/04_backup_restore.md` — local pg_dump procedure, RTO/RPO, off-machine, PII note.
- Modify `technical-due-diligence-audit_2026-05-30.md` — §8 note.

---

### Task 1: Write the backup and restore scripts

**Files:**
- Create: `scripts/backup-db.sh`
- Create: `scripts/restore-db.sh`

- [ ] **Step 1: Create `scripts/backup-db.sh`**

```bash
#!/usr/bin/env bash
set -euo pipefail
# Logical backup of the local Postgres DB to an off-machine (OneDrive) folder, with rotation.
# Uses the PostgreSQL 17 client (the server is v17; the PATH pg_dump is v16 and would fail).

REPO="/path/to/GeoWhisper"
BACKUP_DIR="${BACKUP_DIR:-/path/to/backups}"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
RETENTION="${RETENTION:-14}"   # keep the newest N dumps

cd "$REPO"
[ -f .env ] || { echo "ERROR: $REPO/.env not found" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a
: "${DATABASE_URL:?DATABASE_URL not set in .env}"

PG_DUMP="$PG_BIN/pg_dump"
[ -x "$PG_DUMP" ] || { echo "ERROR: $PG_DUMP not found. Install postgresql@17 client." >&2; exit 1; }

mkdir -p "$BACKUP_DIR"
TS="$(date +%Y%m%d_%H%M%S)"
OUT="$BACKUP_DIR/geowhisper_${TS}.dump"

echo "[$(date)] backing up to $OUT"
"$PG_DUMP" --format=custom --no-owner --no-privileges --file="$OUT" "$DATABASE_URL"
echo "[$(date)] backup OK: $OUT ($(du -h "$OUT" | cut -f1))"

# Rotation: delete all but the newest $RETENTION dumps.
ls -1t "$BACKUP_DIR"/geowhisper_*.dump 2>/dev/null | tail -n +$((RETENTION + 1)) | while read -r old; do
  echo "[$(date)] rotating out $old"
  rm -f "$old"
done
```

- [ ] **Step 2: Create `scripts/restore-db.sh`**

```bash
#!/usr/bin/env bash
set -euo pipefail
# Restore a dump into a TARGET database, then verify. Guarded against the live DB.
# Usage: scripts/restore-db.sh <dumpfile|latest> <targetdb>
#   ALLOW_LIVE_RESTORE=yes  required to target the live 'geowhisper' DB.

REPO="/path/to/GeoWhisper"
BACKUP_DIR="${BACKUP_DIR:-/path/to/backups}"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"

DUMP="${1:?usage: restore-db.sh <dumpfile|latest> <targetdb>}"
TARGET="${2:?target database name required}"

cd "$REPO"
# shellcheck disable=SC1091
set -a; . ./.env; set +a
: "${DATABASE_URL:?DATABASE_URL not set in .env}"

if [ "$DUMP" = "latest" ]; then
  DUMP="$(ls -1t "$BACKUP_DIR"/geowhisper_*.dump 2>/dev/null | head -1 || true)"
  [ -n "$DUMP" ] || { echo "ERROR: no dumps found in $BACKUP_DIR" >&2; exit 1; }
fi
[ -f "$DUMP" ] || { echo "ERROR: dump not found: $DUMP" >&2; exit 1; }

if [ "$TARGET" = "geowhisper" ] && [ "${ALLOW_LIVE_RESTORE:-}" != "yes" ]; then
  echo "REFUSING to restore into the live DB 'geowhisper'. Set ALLOW_LIVE_RESTORE=yes to override." >&2
  exit 1
fi

SERVER="${DATABASE_URL%/*}"        # e.g. postgresql://user@localhost:5433
PSQL="$PG_BIN/psql"
PG_RESTORE="$PG_BIN/pg_restore"

echo "Restoring $DUMP -> database '$TARGET'"
"$PSQL" "$SERVER/postgres" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$TARGET\";"
"$PSQL" "$SERVER/postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$TARGET\";"
# pg_restore may emit non-fatal warnings; row-count verification below is the real check.
"$PG_RESTORE" --no-owner --no-privileges -d "$SERVER/$TARGET" "$DUMP" || echo "(pg_restore reported warnings; verifying...)"

echo "Verification (restored DB '$TARGET'):"
"$PSQL" "$SERVER/$TARGET" -tAc \
  "select 'tables=' || count(*) from pg_tables where schemaname='public';"
"$PSQL" "$SERVER/$TARGET" -tAc \
  "select 'users=' || (select count(*) from users) || ' messages=' || (select count(*) from messages);"
echo "Restore complete."
```

- [ ] **Step 3: Make them executable and syntax-check**

Run:
```bash
cd /path/to/GeoWhisper
chmod +x scripts/backup-db.sh scripts/restore-db.sh
bash -n scripts/backup-db.sh && bash -n scripts/restore-db.sh && echo SYNTAX_OK
```
Expected: `SYNTAX_OK`.

- [ ] **Step 4: Commit**

```bash
git add scripts/backup-db.sh scripts/restore-db.sh
git commit -m "feat(ops): add pg17 backup + guarded restore scripts (off-machine OneDrive)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Run the restore drill (the tested-restore evidence)

**Files:** none (verification run).

- [ ] **Step 1: Take a real backup**

Run: `bash scripts/backup-db.sh`
Expected: `backup OK: .../geowhisper_<ts>.dump` with a non-zero size. Confirm the file exists in the OneDrive backups folder.

- [ ] **Step 2: Record the live row counts (the comparison baseline)**

Run:
```bash
/opt/homebrew/opt/postgresql@17/bin/psql "postgresql://user@localhost:5433/geowhisper" -tAc \
  "select 'users=' || (select count(*) from users) || ' messages=' || (select count(*) from messages) || ' tables=' || (select count(*) from pg_tables where schemaname='public');"
```
Record the output (e.g. `users=22 messages=10 tables=31`).

- [ ] **Step 3: Restore the latest backup into a scratch DB and verify**

Run: `bash scripts/restore-db.sh latest geowhisper_restore_check`
Expected: the verification lines print `tables=31` and the SAME `users=`/`messages=` counts as Step 2. If they match, the backup is provably restorable.

- [ ] **Step 4: Drop the scratch DB**

Run:
```bash
/opt/homebrew/opt/postgresql@17/bin/psql "postgresql://user@localhost:5433/postgres" -c \
  "DROP DATABASE IF EXISTS geowhisper_restore_check;"
```
Expected: `DROP DATABASE`. (No commit — this task is the verification that the scripts work end-to-end. Capture the Step 1–3 output as the tested-restore evidence.)

---

### Task 3: Schedule the daily backup (launchd)

**Files:**
- Create: `scripts/launchd/com.geowhisper.backup.plist`

- [ ] **Step 1: Create the launchd plist (repo template)**

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.geowhisper.backup</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>/path/to/GeoWhisper/scripts/backup-db.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>3</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>/path/to/backups/backup.log</string>
  <key>StandardErrorPath</key>
  <string>/path/to/backups/backup.log</string>
</dict>
</plist>
```

- [ ] **Step 2: Install and load it**

Run:
```bash
cp scripts/launchd/com.geowhisper.backup.plist ~/Library/LaunchAgents/com.geowhisper.backup.plist
launchctl bootout "gui/$(id -u)/com.geowhisper.backup" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.geowhisper.backup.plist
launchctl print "gui/$(id -u)/com.geowhisper.backup" >/dev/null 2>&1 && echo "AGENT_LOADED" || launchctl list | grep geowhisper.backup
```
Expected: `AGENT_LOADED` (or a `com.geowhisper.backup` line from `launchctl list`). If `bootstrap` reports the legacy path is needed on this macOS version, fall back to `launchctl load -w ~/Library/LaunchAgents/com.geowhisper.backup.plist`. Note: scheduled at 03:00 daily; to unload later: `launchctl bootout "gui/$(id -u)/com.geowhisper.backup"`.

- [ ] **Step 3: Sanity-trigger the job once (optional but confirms launchd can run it)**

Run:
```bash
launchctl kickstart -k "gui/$(id -u)/com.geowhisper.backup" 2>/dev/null || true
sleep 5
tail -3 "/path/to/backups/backup.log" 2>/dev/null || echo "(log not yet written)"
```
Expected: a recent "backup OK" line in the log (confirms launchd runs the script with a working environment). If the log shows a DATABASE_URL/.env error, the script's `cd "$REPO"` + `.env` sourcing is the fix point — confirm the REPO path in the script.

- [ ] **Step 4: Commit the plist template**

```bash
git add scripts/launchd/com.geowhisper.backup.plist
git commit -m "feat(ops): daily backup launchd agent (03:00) writing to OneDrive

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Rewrite the backup doc + record RTO/RPO

**Files:**
- Rewrite: `docs/04_database/04_backup_restore.md`
- Modify: `technical-due-diligence-audit_2026-05-30.md`

- [ ] **Step 1: Replace `docs/04_database/04_backup_restore.md` entirely**

Replace its full contents with:
```markdown
# Database Backup & Restore

The app runs on a **local PostgreSQL 17** instance (`localhost:5433`, database `geowhisper`).
Backups are logical (`pg_dump` custom format) and stored **off-machine** in a OneDrive-synced
folder so a disk failure does not lose data.

## Scripts
- `scripts/backup-db.sh` — dumps the DB to the OneDrive backups folder and rotates (keeps the
  newest 14). Uses the PostgreSQL 17 client at `/opt/homebrew/opt/postgresql@17/bin` (the PATH
  `pg_dump` is v16 and cannot dump a v17 server). Override `BACKUP_DIR`, `PG_BIN`, `RETENTION` via env.
- `scripts/restore-db.sh <dumpfile|latest> <targetdb>` — restores a dump into a target database
  and prints row-count verification. It REFUSES to target the live `geowhisper` DB unless
  `ALLOW_LIVE_RESTORE=yes`.

## Schedule
A launchd agent (`scripts/launchd/com.geowhisper.backup.plist`, installed to
`~/Library/LaunchAgents/`) runs `backup-db.sh` daily at 03:00, logging to
`<backups>/backup.log`. Unload with `launchctl bootout "gui/$(id -u)/com.geowhisper.backup"`.

## Off-machine location
`/path/to/backups`
(OneDrive-synced). Dumps contain personal data (locations, messages) — keep this folder private.
Encrypting dumps at rest is a planned hardening (Tier 2).

## Restore drill (do this periodically — a backup you haven't restored isn't a backup)
```bash
bash scripts/restore-db.sh latest geowhisper_restore_check
# verify the printed users/messages/tables counts look right, then drop the scratch DB:
/opt/homebrew/opt/postgresql@17/bin/psql \
  "postgresql://user@localhost:5433/postgres" \
  -c "DROP DATABASE IF EXISTS geowhisper_restore_check;"
```
Last verified: 2026-05-31 (restore into a scratch DB matched live row counts).

## Recovery objectives
- **RPO ≈ 24 h** — daily backups, so up to a day of data could be lost. Lower it by adding more
  frequent runs (e.g. an additional midday `StartCalendarInterval`) or, in production, WAL archiving.
- **RTO ≈ minutes** — restoring this dataset takes minutes:
  `ALLOW_LIVE_RESTORE=yes bash scripts/restore-db.sh latest geowhisper` (after stopping the app).

## Production note
When a production host is chosen, prefer the provider's managed backups / PITR (continuous WAL)
for a near-zero RPO, keeping these scripts as the portable fallback.
```

- [ ] **Step 2: Append the §8 audit note**

In the "### 8. Database & Data Governance" section of `technical-due-diligence-audit_2026-05-30.md`, append:
```
> 2026-05-31 (Tier 1 · Plan 5): Local Postgres backups implemented — scripts/backup-db.sh
> (pg17 pg_dump, custom format → off-machine OneDrive folder, 14-day rotation) on a daily 03:00
> launchd agent; scripts/restore-db.sh is guarded against the live DB. RESTORE TESTED: a real
> backup was restored into a scratch DB and row counts matched live (the framework's "restore
> never tested" red flag is now closed). RTO ~minutes, RPO ~24h. Neon-specific backup doc
> rewritten for the local setup. Database holds at 3 (now with a verified restore).
```

- [ ] **Step 3: Commit**

```bash
git add docs/04_database/04_backup_restore.md technical-due-diligence-audit_2026-05-30.md
git commit -m "docs: rewrite backup/restore for local pg17; record tested-restore + RTO/RPO

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (performed against the spec)

- **Spec coverage:** Implements spec §6 workstream **W4** in full — automated `pg_dump` + off-machine copy (OneDrive), a **tested** restore (drill into a scratch DB with row-count verification), documented RTO/RPO, and retirement of the Neon-specific doc. The off-machine destination is the user-supplied OneDrive path.
- **Placeholder scan:** All scripts, the plist, and the doc are complete and literal. The launchd fallback note (legacy `load -w`) is a bounded contingency, not a placeholder.
- **Consistency:** All scripts use the pg17 client path (matching the v17 server — the verified version-mismatch fix); `BACKUP_DIR`, `PG_BIN`, and the live `DATABASE_URL` are consistent across `backup-db.sh`, `restore-db.sh`, the plist, and the doc. The restore guard (`geowhisper` requires `ALLOW_LIVE_RESTORE=yes`) and the drill's scratch DB (`geowhisper_restore_check`) prevent clobbering live data.
- **Scope:** No app code touched. The drill is verification-only (Task 2 has no commit). Loading the launchd agent is a reversible system change (`bootout` documented), fulfilling the user's explicit request to set up backups to that folder.
