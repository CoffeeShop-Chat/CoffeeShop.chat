#!/usr/bin/env bash
set -euo pipefail
# Logical backup of the local Postgres DB to a backup folder (ideally off-machine), with rotation.
# Uses the PostgreSQL 17 client (the server is v17; the PATH pg_dump is v16 and would fail).

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Machine-specific settings (e.g. BACKUP_DIR) may live in an optional, gitignored file.
if [ -f "$REPO/scripts/backup.local.env" ]; then
  # shellcheck disable=SC1091
  . "$REPO/scripts/backup.local.env"
fi
BACKUP_DIR="${BACKUP_DIR:-$HOME/geowhisper-backups}"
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
# (|| true so an empty match can't trip `set -e -o pipefail`.)
( ls -1t "$BACKUP_DIR"/geowhisper_*.dump 2>/dev/null || true ) | tail -n +$((RETENTION + 1)) | while read -r old; do
  echo "[$(date)] rotating out $old"
  rm -f "$old"
done
