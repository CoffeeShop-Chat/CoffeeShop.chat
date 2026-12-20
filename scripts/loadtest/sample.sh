#!/usr/bin/env bash
# Print the app's CPU % and RSS (KB) and the load-test DB's connection count
# every 10 s while the server on $PORT is running.
# Usage: PORT=5055 PGDB=geowhisper_loadtest scripts/loadtest/sample.sh > sampler.txt
set -u
PORT="${PORT:-5055}"
PGDB="${PGDB:-geowhisper_loadtest}"
PID=$(lsof -tiTCP:"$PORT" -sTCP:LISTEN)
echo "pid=$PID"
while kill -0 "$PID" 2>/dev/null; do
  conns=$(psql ${PGPORT:+-p "$PGPORT"} -h localhost -d "$PGDB" -Atc "select count(*) from pg_stat_activity where datname='$PGDB'")
  echo "$(date +%H:%M:%S) $(ps -o %cpu=,rss= -p "$PID") pg=$conns"
  sleep 10
done
