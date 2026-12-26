# Database Backup & Restore

The app runs on a **local PostgreSQL 17** instance (`localhost:5433`, database `geowhisper`).
Backups are logical (`pg_dump` custom format) and stored in a backup folder — point it at an
**off-machine** location (e.g. a cloud-synced folder) so a disk failure does not lose data.

## Scripts
- `scripts/backup-db.sh` — dumps the DB to the backups folder and rotates (keeps the
  newest 14). Uses the PostgreSQL 17 client at `/opt/homebrew/opt/postgresql@17/bin` (the PATH
  `pg_dump` is v16 and cannot dump a v17 server). Override `BACKUP_DIR`, `PG_BIN`, `RETENTION` via env, or set them in the optional gitignored
  `scripts/backup.local.env` (sourced by both scripts; `BACKUP_DIR` defaults to `~/geowhisper-backups`).
- `scripts/restore-db.sh <dumpfile|latest> <targetdb>` — restores a dump into a target database
  and prints row-count verification. It REFUSES to target the live `geowhisper` DB unless
  `ALLOW_LIVE_RESTORE=yes`.

## Schedule
A launchd agent (`scripts/launchd/com.geowhisper.backup.plist` — a template; replace its
`/path/to/...` values with absolute paths before installing to `~/Library/LaunchAgents/`) runs `backup-db.sh` daily at 03:00, logging to
`<backups>/backup.log`. Unload with `launchctl bootout "gui/$(id -u)/com.geowhisper.backup"`.

> **⚠️ One-time setup required — grant Full Disk Access.** The script lives under `~/Documents`
> (a macOS TCC-protected location) and may write to a cloud-synced folder (also protected), so the launchd
> process is denied access until granted Full Disk Access. **Until you do this, the scheduled
> nightly backup fails** (`backup.log` shows `Operation not permitted`, exit 126) and only manual
> `bash scripts/backup-db.sh` runs work — so the effective RPO is unbounded until this is fixed.
> To enable the schedule: **System Settings → Privacy & Security → Full Disk Access → add
> `/bin/bash`**, then run `launchctl kickstart -k "gui/$(id -u)/com.geowhisper.backup"` and
> confirm a `backup OK` line appears in `backup.log`. (Alternatively, relocate the script and
> backup target outside TCC-protected paths.)

## Off-machine location
Whatever `BACKUP_DIR` points at (set it in `scripts/backup.local.env`; the path is
machine-specific and deliberately not committed). Dumps contain personal data (locations, messages) — keep this folder private.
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

The single-VPS production stack does not use the two scripts above. Its nightly job is
`deploy/backup.sh`: `pg_dump` → gzip → `age` (public-key encryption) → local folder + `rclone`
to OneDrive, 14-day retention (the prune deletes only its own `geowhisper-*.sql.gz*` files, and a failed remote prune fails the run with exit code 2). The dumps are encrypted before they reach the disk and the
private key is kept off the server; setup and the restore drill are in
[B8 of the deployment guide](../03_hosting/06_hetzner_deployment.md). The developer-machine
scripts above still write unencrypted dumps.
