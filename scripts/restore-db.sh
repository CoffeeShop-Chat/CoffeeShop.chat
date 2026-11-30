#!/usr/bin/env bash
set -euo pipefail
# Restore a dump into a TARGET database, then verify. Guarded against the live DB.
# Usage: scripts/restore-db.sh <dumpfile|latest> <targetdb>
#   ALLOW_LIVE_RESTORE=yes  required to target the live 'geowhisper' DB.

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Machine-specific settings (e.g. BACKUP_DIR) may live in an optional, gitignored file.
if [ -f "$REPO/scripts/backup.local.env" ]; then
  # shellcheck disable=SC1091
  . "$REPO/scripts/backup.local.env"
fi
BACKUP_DIR="${BACKUP_DIR:-$HOME/geowhisper-backups}"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"

DUMP="${1:?usage: restore-db.sh <dumpfile|latest> <targetdb>}"
TARGET="${2:?target database name required}"

cd "$REPO"
[ -f .env ] || { echo "ERROR: $REPO/.env not found" >&2; exit 1; }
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
# pg_restore can emit non-fatal warnings, so we don't abort on its exit code; instead we
# assert below that the schema actually restored. NOTE: the row counts are printed for the
# operator to compare against the live DB — this script does not know the "expected" counts.
"$PG_RESTORE" --no-owner --no-privileges -d "$SERVER/$TARGET" "$DUMP" || echo "(pg_restore reported warnings; verifying...)"

echo "Verification (restored DB '$TARGET'):"
TABLE_COUNT="$("$PSQL" "$SERVER/$TARGET" -tAc "select count(*) from pg_tables where schemaname='public';")"
echo "tables=$TABLE_COUNT"
if [ "${TABLE_COUNT:-0}" -eq 0 ]; then
  echo "ERROR: restore produced 0 tables — restore FAILED." >&2
  exit 1
fi
"$PSQL" "$SERVER/$TARGET" -tAc \
  "select 'users=' || (select count(*) from users) || ' messages=' || (select count(*) from messages);"
echo "Restore complete. (Compare the counts above against the live DB.)"
