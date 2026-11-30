#!/usr/bin/env bash
#
# End-to-end functional feature test orchestrator.
#
# Boots the app against the *test* database, seeds a cohort of
# 50 anonymous users + 1 super_admin + 2 moderators, then drives every
# feature group over real HTTP + WebSocket + CSRF (see featureTest.ts).
#
# Usage: bash scripts/e2e/run.sh
#
# Requires .env.test with a DATABASE_URL containing "test".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

PORT="${E2E_PORT:-5099}"
BASE_URL="http://127.0.0.1:${PORT}"

if [ ! -f .env.test ]; then
  echo "ERROR: .env.test not found." >&2; exit 1
fi
# shellcheck disable=SC1091
set -a; . ./.env.test; set +a

case "$DATABASE_URL" in
  *test*) ;;
  *) echo "ERROR: DATABASE_URL must point at a test DB (must contain 'test'): $DATABASE_URL" >&2; exit 1 ;;
esac
TEST_DATABASE_URL="$DATABASE_URL"

# Optional dev DB to copy trivia question bank from (read-only).
DEV_DATABASE_URL="${E2E_DEV_DATABASE_URL:-postgresql://${USER}@localhost:5433/geowhisper}"

echo "==> [1/6] Ensuring test schema + PostGIS are present"
# Location matching uses PostGIS (ST_DWithin/geography). The dev DB has it;
# ensure the test DB does too, or /api/matches 500s.
psql "$TEST_DATABASE_URL" -q -c "CREATE EXTENSION IF NOT EXISTS postgis;" 2>/dev/null \
  && echo "    postgis ready" || echo "    (warning: could not enable postgis — matches test may fail)"
DATABASE_URL="$TEST_DATABASE_URL" npx drizzle-kit push >/dev/null 2>&1 || true

echo "==> [2/6] Wiping cohort + content tables (clean slate)"
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
TRUNCATE TABLE
  trivia_answers, trivia_game_sessions,
  user_ratings, user_reports, post_reports, banned_users,
  post_comments, posts, messages,
  user_favorites, ignored_users,
  csrf_tokens, rate_limits, magic_link_tokens,
  user_credentials, anonymous_sessions, admin_sessions,
  admin_password_reset_tokens, admin_action_logs, admins,
  support_bug_reports, support_feature_requests,
  device_tokens, bot_users, user_interests, users
RESTART IDENTITY CASCADE;
SQL

echo "==> [3/6] Copying trivia question bank from dev (best-effort)"
pg_dump "$DEV_DATABASE_URL" -t trivia_questions --data-only --no-owner 2>/dev/null \
  | psql "$TEST_DATABASE_URL" -q 2>/dev/null \
  && echo "    trivia questions copied" \
  || echo "    (skipped trivia copy — harness will self-seed a minimal set)"

echo "==> [4/6] Booting app on :$PORT against test DB"
mkdir -p logs
SERVER_LOG="logs/e2e-server.log"
: > "$SERVER_LOG"
DATABASE_URL="$TEST_DATABASE_URL" NODE_ENV=development PORT="$PORT" \
  ALLOWED_ORIGINS="$BASE_URL,http://localhost:${PORT}" \
  npx tsx server/index.ts >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

echo "    waiting for /api/health ..."
for i in $(seq 1 60); do
  if curl -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then
    echo "    up after ${i}s"; break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "ERROR: server exited during boot. Last log lines:" >&2
    tail -n 40 "$SERVER_LOG" >&2; exit 1
  fi
  sleep 1
done

echo "==> [5/6] Running feature test harness"
set +e
TEST_DATABASE_URL="$TEST_DATABASE_URL" \
  E2E_BASE_URL="$BASE_URL" \
  E2E_WS_URL="ws://127.0.0.1:${PORT}/ws" \
  npx tsx scripts/e2e/featureTest.ts
HARNESS_EXIT=$?
set -e

echo "==> [6/6] Shutting down app (pid $SERVER_PID)"
kill "$SERVER_PID" 2>/dev/null || true
wait "$SERVER_PID" 2>/dev/null || true
trap - EXIT

exit $HARNESS_EXIT
