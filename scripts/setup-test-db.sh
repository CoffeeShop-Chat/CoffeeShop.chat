#!/usr/bin/env bash
set -euo pipefail
# Creates the test database (if missing) and pushes the Drizzle schema to it.
# Usage: bash scripts/setup-test-db.sh
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env.test ]; then
  echo "ERROR: .env.test not found. Copy .env.test.example and set DATABASE_URL." >&2
  exit 1
fi
# shellcheck disable=SC1091
set -a; . ./.env.test; set +a

case "$DATABASE_URL" in
  *test*) ;;
  *) echo "ERROR: DATABASE_URL does not look like a test DB (must contain 'test'): $DATABASE_URL" >&2; exit 1 ;;
esac

DB_NAME="$(basename "${DATABASE_URL%%\?*}")"
# Server connection (host/port/user) parsed from the URL, minus the db name,
# so createdb targets the same server the app uses (not the local default).
# NOTE: assumes a query-less local URL (e.g. postgresql://host:port/dbname);
# a trailing ?query (e.g. ?sslmode=require) would be dropped here. Fine for local dev.
SERVER_URL="${DATABASE_URL%/*}/postgres"
echo "Ensuring test database '$DB_NAME' exists..."
createdb --maintenance-db="$SERVER_URL" "$DB_NAME" 2>/dev/null || echo "(database already exists)"

# The GPS feed queries cast to ::geography — without PostGIS they fail and the
# integration tests silently exercise the fallback path instead of the real one.
psql "$DATABASE_URL" -c "CREATE EXTENSION IF NOT EXISTS postgis;" >/dev/null 2>&1 \
  || echo "WARNING: could not enable PostGIS (is it installed on the server?); GPS-path tests will not be exercised for real."

echo "Pushing Drizzle schema to test DB..."
DATABASE_URL="$DATABASE_URL" npx drizzle-kit push

psql "$DATABASE_URL" -c "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_bean_balance_nonneg; ALTER TABLE users ADD CONSTRAINT users_bean_balance_nonneg CHECK (bean_balance >= 0);" 2>/dev/null || true

echo "Test DB ready."
