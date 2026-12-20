#!/usr/bin/env bash
# Run the web-client scenario with the resource sampler alongside.
# Usage: scripts/loadtest/run-k6.sh <out-dir> <label>
set -u
OUT="$1"; LABEL="$2"
mkdir -p "$OUT"
DIR="$(cd "$(dirname "$0")" && pwd)"
"$DIR/sample.sh" > "$OUT/$LABEL-sampler.txt" 2>&1 &
SAMPLER=$!
result=0
k6 run --out csv="$OUT/$LABEL.csv.gz" --summary-export "$OUT/$LABEL-summary.json" "$DIR/web-client.js" > "$OUT/$LABEL-k6.txt" 2>&1 || result=$?
kill "$SAMPLER" 2>/dev/null
echo "finished $LABEL (k6 status $result)"
exit "$result"
