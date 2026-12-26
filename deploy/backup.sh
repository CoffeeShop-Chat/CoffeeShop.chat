#!/usr/bin/env bash
# Nightly off-box Postgres backup for GeoWhisper.
#   pg_dump (from the compose db container) -> gzip -> age (encrypt) -> rclone to OneDrive.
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
trap 'rm -f "$PARTIAL"' EXIT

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

if [ -n "$RECIPIENT" ]; then
  echo "backup complete: $OUT ($SIZE bytes, encrypted)"
else
  echo "backup complete: $OUT ($SIZE bytes, NOT encrypted)"
fi
