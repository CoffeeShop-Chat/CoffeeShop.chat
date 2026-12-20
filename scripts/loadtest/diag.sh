#!/usr/bin/env bash
# During a run: every 10 s print Node CPU, total Postgres CPU, and what the
# active Postgres backends are doing (state / wait event / query prefix).
# Usage: PORT=5055 PGPORT=5433 PGDB=geowhisper_loadtest scripts/loadtest/diag.sh <seconds>
set -u
PORT="${PORT:-5055}"; PGDB="${PGDB:-geowhisper_loadtest}"
END=$(( $(date +%s) + ${1:-60} ))
PID=$(lsof -tiTCP:"$PORT" -sTCP:LISTEN)
while [ "$(date +%s)" -lt "$END" ]; do
  node_cpu=$(ps -o %cpu= -p "$PID")
  pg_cpu=$(ps -axo %cpu=,comm= | awk '/postgres/ {s+=$1} END {print s+0}')
  echo "== $(date +%H:%M:%S) node=${node_cpu}% postgres=${pg_cpu}%"
  psql ${PGPORT:+-p "$PGPORT"} -h localhost -d "$PGDB" -Atc "
    select state, coalesce(wait_event_type,'-')||':'||coalesce(wait_event,'-'), left(regexp_replace(query,'\s+',' ','g'),70), count(*)
    from pg_stat_activity where datname='$PGDB' and pid <> pg_backend_pid()
    group by 1,2,3 order by 4 desc limit 6"
  sleep 10
done
