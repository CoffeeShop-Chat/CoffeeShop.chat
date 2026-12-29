#!/usr/bin/env bash
# Nightly off-box Postgres backup for GeoWhisper.
#   pg_dump (from the compose db container) -> gzip -> age (encrypt) -> rclone to OneDrive
#   -> read the uploaded copy back and compare -> prune -> note the time of the run.
# Schedule via cron (see docs/03_hosting/06_hetzner_deployment.md). Restore test
# is documented in the same runbook — a backup is not real until restore is proven.
#
# Dumps hold personal data (locations, messages), so they are encrypted to a PUBLIC
# key before they touch the disk. The matching private key is not on this server:
# only its holder can read a backup, and without it NO backup can be restored.
#   BACKUP_AGE_RECIPIENT=age1...   (in .env.production) the public key to encrypt to
#   BACKUP_ALLOW_PLAINTEXT=yes     explicit opt-out: write unencrypted dumps
# With neither set the script refuses to run rather than write a readable dump.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/geowhisper}"
COMPOSE_FILE="$APP_DIR/docker-compose.prod.yml"
ENV_FILE="$APP_DIR/.env.production"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
RCLONE_REMOTE="${RCLONE_REMOTE:-onedrive:geowhisper-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
AGE_BIN="${AGE_BIN:-age}"

# On any exit: remove a half-written file, and after a FAILED run note its time
# (UTC seconds, nothing else). deploy/backup-check.sh runs half an hour after
# the nightly backup and must hear about a failed night that same night; the
# time of the last complete run cannot tell it (after one failed night that
# note is only 24.5 hours old). The exit code stays the failing step's.
PARTIAL=""
finish() {
  local code=$?
  [ -z "$PARTIAL" ] || rm -f "$PARTIAL"
  if [ "$code" -ne 0 ]; then
    { mkdir -p "$BACKUP_DIR" && date -u +%s > "$BACKUP_DIR/.last-failure"; } 2>/dev/null || true
  fi
}
trap finish EXIT

# Read one KEY=value line from the env file. Nothing is executed and nothing is
# echoed; a missing key reads as empty.
env_value() {
  { grep -E "^$1=" "$ENV_FILE" || true; } | tail -n 1 | cut -d= -f2-
}

POSTGRES_USER="$(env_value POSTGRES_USER)"
POSTGRES_DB="$(env_value POSTGRES_DB)"
RECIPIENT="$(env_value BACKUP_AGE_RECIPIENT)"
ALLOW_PLAINTEXT="$(env_value BACKUP_ALLOW_PLAINTEXT)"

if [ -z "$POSTGRES_USER" ] || [ -z "$POSTGRES_DB" ]; then
  echo "ERROR: POSTGRES_USER / POSTGRES_DB not found in $ENV_FILE." >&2
  exit 1
fi

if [ -n "$RECIPIENT" ]; then
  if ! command -v "$AGE_BIN" >/dev/null 2>&1; then
    echo "ERROR: BACKUP_AGE_RECIPIENT is set but '$AGE_BIN' is not installed — no backup written." >&2
    exit 1
  fi
  SUFFIX="sql.gz.age"
elif [ "$ALLOW_PLAINTEXT" = "yes" ]; then
  echo "WARNING: backups are NOT encrypted (BACKUP_ALLOW_PLAINTEXT=yes)."
  SUFFIX="sql.gz"
else
  echo "ERROR: set BACKUP_AGE_RECIPIENT in $ENV_FILE (or BACKUP_ALLOW_PLAINTEXT=yes to write unencrypted dumps) — no backup written." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/geowhisper-$STAMP.$SUFFIX"
PARTIAL="$OUT.partial"

dump() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T db \
    pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" | gzip
}

if [ -n "$RECIPIENT" ]; then
  dump | "$AGE_BIN" -r "$RECIPIENT" > "$PARTIAL"
else
  dump > "$PARTIAL"
fi

# Fail loudly if the dump is suspiciously small (< 1 KB usually means an error).
SIZE=$(( $(wc -c < "$PARTIAL") ))
if [ "$SIZE" -lt 1024 ]; then
  echo "ERROR: backup $OUT is < 1KB — aborting (no upload, no prune)." >&2
  exit 1
fi
mv "$PARTIAL" "$OUT"

rclone copy "$OUT" "$RCLONE_REMOTE"

# Read the copy back and compare it byte for byte with what was written here:
# an upload is not a backup until it can be fetched again. Before any pruning,
# so a night that fails here still has every older copy.
if ! rclone cat "$RCLONE_REMOTE/$(basename "$OUT")" | cmp -s - "$OUT"; then
  echo "ERROR: backup $OUT was uploaded, but the copy read back from $RCLONE_REMOTE is missing or different. Nothing was pruned." >&2
  exit 1
fi

# Prune local + remote copies older than retention (plain and encrypted names).
# Only this script's own files, on both sides: the remote folder is not ours
# alone, and without the filter rclone deletes every old file it finds there.
OWN_FILES='geowhisper-*.sql.gz*'
find "$BACKUP_DIR" -name "$OWN_FILES" -mtime +"$RETENTION_DAYS" -delete
# A prune that fails must not pass as a good run: old copies would pile up on
# the remote past the time the Privacy Policy gives for backups.
if ! rclone delete --min-age "${RETENTION_DAYS}d" --include "$OWN_FILES" "$RCLONE_REMOTE"; then
  echo "ERROR: backup $OUT was written and uploaded, but pruning old copies on $RCLONE_REMOTE FAILED." >&2
  echo "       Copies older than $RETENTION_DAYS days are still there. Check the remote, then run this script again." >&2
  exit 2
fi

# The time of the last COMPLETE run (dump, upload, read-back, prune), in UTC
# seconds and nothing else. deploy/backup-check.sh reads it a little later and
# emails the operator when it is missing or too old.
date -u +%s > "$BACKUP_DIR/.last-success"

if [ -n "$RECIPIENT" ]; then
  echo "backup complete: $OUT ($SIZE bytes, encrypted)"
else
  echo "backup complete: $OUT ($SIZE bytes, NOT encrypted)"
fi
