#!/usr/bin/env bash
# Start the production build against a throwaway load-test database.
# Usage: LOADTEST_DATABASE_URL=postgresql://localhost/geowhisper_loadtest scripts/loadtest/run-server.sh
set -euo pipefail
: "${LOADTEST_DATABASE_URL:?set LOADTEST_DATABASE_URL to a throwaway database}"
export NODE_ENV=production
# The load fixture contains synthetic login tokens. Keep it off the LAN.
export LOADTEST_LOOPBACK=1
export DATABASE_URL="$LOADTEST_DATABASE_URL"
export PORT="${PORT:-5055}"
# Dummy values so production boot checks pass; never reuse real secrets here.
export ADMIN_TWO_STEP_KEY="$(printf '0%.0s' {1..64})"
export IP_HASH_SECRET="loadtest-only"
export ALLOWED_ORIGINS="http://localhost:${PORT}"
exec node dist/index.js
