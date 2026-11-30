#!/usr/bin/env bash
# Drive the AI trivia generator in a loop until each category reaches a target
# count of EASY published questions (default 400). Sonnet AUTHORS, Opus VALIDATES
# every candidate (single-vendor "claude-dual" topology) — output is tagged
# source=ai:opus-validated and auto-published when Opus approves at confidence
# >= AI_PUBLISH_CONFIDENCE (else pending_review).
#
# Only EASY cells are filled: TRIVIA_FLOOR_EASY=<target>, with medium/hard floors
# forced to 0 so those cells are never "thin" (left untouched).
#
# Local/dev only: drives the live `claude` CLI for BOTH roles, so ALL load is on
# the Claude subscription. Keep concurrency low — the hourly balance is the real
# limit (8 sustained concurrent exhausted it once). Long-running (hours). Safe to
# re-run / resume: it reads live DB counts each pass and continues from wherever
# the pool is.
#
# Usage: bash scripts/fill-easy-400.sh [Interest ...]
#   - no args → all 15 categories
#   - args    → fill exactly those categories
set -u
cd "$(dirname "$0")/.."
set -a; source .env; set +a

export TRIVIA_FLOOR_EASY=${TRIVIA_FLOOR_EASY:-400}
export TRIVIA_FLOOR_MEDIUM=0   # 0 → medium never thin (untouched)
export TRIVIA_FLOOR_HARD=0     # 0 → hard never thin (untouched)

# Candidates requested per cell per pass (one CLI call authors this many).
export AI_BATCH_PER_CELL=${AI_BATCH_PER_CELL:-20}

# Single-vendor two-model topology: Sonnet authors, Opus validates everything.
export AI_TOPOLOGY=claude-dual
export AI_GEN_MODEL=${AI_GEN_MODEL:-sonnet}
export AI_VALIDATE_MODEL=${AI_VALIDATE_MODEL:-opus}

# Both roles hit the Claude subscription — keep the SUM small. Opus validates the
# bulk of calls (larger cap); Sonnet only authors (cap 1). AI_CONCURRENCY (outer
# fan-out) is kept >= the sum of the two per-role caps.
export AI_GEN_CONCURRENCY=${AI_GEN_CONCURRENCY:-1}
export AI_VALIDATE_CONCURRENCY=${AI_VALIDATE_CONCURRENCY:-2}
export AI_CONCURRENCY=${AI_CONCURRENCY:-4}

# Categories to fill: positional args, else all canonical interests.
if [ "$#" -gt 0 ]; then
  INTERESTS=("$@")
else
  # Portable on bash 3.2 (macOS default): interest names are single tokens.
  read -r -a INTERESTS <<< "$(npx tsx -e "import {INTERESTS} from './shared/schema'; process.stdout.write(INTERESTS.join(' '))" 2>/dev/null)"
fi

# Validate each category against the canonical INTERESTS list (single source of
# truth) and letters-only (defends the SQL interpolation below).
VALID=" $(npx tsx -e "import {INTERESTS} from './shared/schema'; process.stdout.write(INTERESTS.join(' '))" 2>/dev/null) "
if [ "${VALID// /}" = "" ]; then echo "ERROR: could not load INTERESTS from shared/schema.ts" >&2; exit 1; fi
for c in "${INTERESTS[@]}"; do
  [[ "$c" =~ ^[A-Za-z]+$ ]] || { echo "ERROR: invalid category '$c' (letters only)" >&2; exit 1; }
  [[ "$VALID" == *" $c "* ]] || { echo "ERROR: unknown category '$c'. Valid:${VALID}" >&2; exit 1; }
done

IN_LIST=$(printf ",'%s'" "${INTERESTS[@]}"); IN_LIST=${IN_LIST:1}
echo "Filling ${#INTERESTS[@]} categories to easy=${TRIVIA_FLOOR_EASY} (Sonnet→Opus): ${INTERESTS[*]}"
MAX_PASSES=${MAX_PASSES:-120}
STALL_LIMIT=${STALL_LIMIT:-3}   # consecutive low-yield/failed passes before stopping

count_easy() {
  psql "$DATABASE_URL" -tA -c \
    "SELECT COUNT(*) FROM trivia_questions WHERE is_active=true AND status='published' AND difficulty='easy' AND interest IN ($IN_LIST);"
}

stall=0
for ((p=1; p<=MAX_PASSES; p++)); do
  echo ""
  echo "========== PASS $p / $MAX_PASSES — $(date '+%H:%M:%S') =========="
  before=$(count_easy)

  out=$(npm run generate:trivia:ai "${INTERESTS[@]}" 2>&1)
  echo "$out" | tail -3

  if echo "$out" | grep -q "No thin cells"; then
    echo "✅ DONE — all easy cells reached ${TRIVIA_FLOOR_EASY}."
    break
  fi

  batch=$(echo "$out" | grep -oE 'data/ai-trivia-[^ ]+\.json' | head -1)
  if [[ -z "$batch" || ! -f "$batch" ]]; then
    stall=$((stall + 1))
    echo "⚠ pass produced no batch file (likely a CLI failure / rate limit). stall=$stall/$STALL_LIMIT"
    if (( stall >= STALL_LIMIT )); then
      echo "🛑 STOPPING — $STALL_LIMIT consecutive failed passes."
      break
    fi
    continue   # don't double-count via the added<10 check below
  fi
  npm run import:trivia:ai "$batch" 2>&1 | tail -1

  after=$(count_easy)
  added=$((after - before))
  echo "PASS $p added $added published easy (total now $after)"

  if (( added < 10 )); then
    stall=$((stall + 1))
    echo "low yield (<10 new); stall=$stall/$STALL_LIMIT"
  else
    stall=0
  fi
  if (( stall >= STALL_LIMIT )); then
    echo "🛑 SATURATED — $STALL_LIMIT consecutive low-yield passes. Stopping so we don't burn quota on diminishing returns."
    break
  fi
done

echo ""
echo "===== FINAL EASY COVERAGE ====="
psql "$DATABASE_URL" -P pager=off -c "
SELECT interest,
  COUNT(*) FILTER (WHERE difficulty='easy' AND status='published')      easy_published,
  COUNT(*) FILTER (WHERE difficulty='easy' AND status='pending_review') easy_pending
FROM trivia_questions WHERE is_active=true AND interest IN ($IN_LIST)
GROUP BY interest ORDER BY interest;"
