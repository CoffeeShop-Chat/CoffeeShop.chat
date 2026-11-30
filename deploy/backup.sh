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
