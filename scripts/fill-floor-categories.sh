#!/usr/bin/env bash
# Drive the AI trivia generator in a loop until each floor category reaches a
# target depth (default 300 questions = 100 per difficulty cell), importing
# after every pass so dedup + coverage counts stay current.
#
# Local/dev only: drives the live `claude` + `codex` subscription CLIs. Long-
# running (hours). Stops on completion, saturation (models stop producing new
# unique questions), or MAX_PASSES. Safe to re-run / resume — it reads live DB
# counts each pass, so it just continues from wherever the pool is.
#
# Usage: bash scripts/fill-floor-categories.sh [Interest ...]
#   - no args  → the 7 default floor categories
#   - args     → fill exactly those categories (e.g. all-except-Philosophy)
set -u
cd "$(dirname "$0")/.."
set -a; source .env; set +a

# Per-cell target (× 3 difficulties = per-category total). Override per run, e.g.
# TRIVIA_MIN_PER_CELL=67 → ~200/category; default 100 → ~300/category.
export TRIVIA_MIN_PER_CELL=${TRIVIA_MIN_PER_CELL:-100}
# Candidates requested per cell per provider per pass (×2 providers, minus
# dedup/structural/consensus drops). Bumped from the default 10 to cut passes.
export AI_BATCH_PER_CELL=${AI_BATCH_PER_CELL:-20}
# Per-provider concurrent CLI caps. LESSON (2026-06-01): 8 Claude concurrent
# sustained over a multi-pass run EXHAUSTED the hourly Claude subscription
# balance — Claude calls then rate-limited/backed off and throughput collapsed
# (one ~25-min pass became hours). Keep Claude modest for sustained runs; raise
# only if your plan's hourly limit allows. A single short pass tolerates more.
export AI_CLAUDE_CONCURRENCY=${AI_CLAUDE_CONCURRENCY:-3}
export AI_CODEX_CONCURRENCY=${AI_CODEX_CONCURRENCY:-4}
export AI_CONCURRENCY=${AI_CONCURRENCY:-8}

# Categories to fill: positional args, else the 7 default floor categories.
if [ "$#" -gt 0 ]; then INTERESTS=("$@"); else INTERESTS=(Technology Art Gaming Fitness Anime Politics Photography); fi

# Validate each category: (a) letters only — defends the SQL interpolation below
# against a stray quote, and (b) membership in the canonical INTERESTS list
# (single source of truth in shared/schema.ts) — so a typo fails fast instead of
# silently sweeping zero cells. Fetched once via tsx.
VALID=" $(npx tsx -e "import {INTERESTS} from './shared/schema'; process.stdout.write(INTERESTS.join(' '))" 2>/dev/null) "
if [ "${VALID// /}" = "" ]; then echo "ERROR: could not load INTERESTS from shared/schema.ts" >&2; exit 1; fi
for c in "${INTERESTS[@]}"; do
  [[ "$c" =~ ^[A-Za-z]+$ ]] || { echo "ERROR: invalid category '$c' (letters only)" >&2; exit 1; }
  [[ "$VALID" == *" $c "* ]] || { echo "ERROR: unknown category '$c'. Valid:${VALID}" >&2; exit 1; }
done

# Build a SQL IN-list from the (now-validated) category array (e.g. "'Technology','Art',...").
IN_LIST=$(printf ",'%s'" "${INTERESTS[@]}"); IN_LIST=${IN_LIST:1}
echo "Filling ${#INTERESTS[@]} categories to ${TRIVIA_MIN_PER_CELL}/cell: ${INTERESTS[*]}"
MAX_PASSES=40
STALL_LIMIT=2   # consecutive low-yield passes before declaring saturation

count_published() {
  psql "$DATABASE_URL" -tA -c \
    "SELECT COUNT(*) FROM trivia_questions WHERE is_active=true AND status='published' AND interest IN ($IN_LIST);"
}

stall=0
for ((p=1; p<=MAX_PASSES; p++)); do
  echo ""
  echo "========== PASS $p / $MAX_PASSES — $(date '+%H:%M:%S') =========="
  before=$(count_published)

  out=$(npm run generate:trivia:ai "${INTERESTS[@]}" 2>&1)
  echo "$out" | tail -3

  if echo "$out" | grep -q "No thin cells"; then
    echo "✅ DONE — all floor cells meet the target ($TRIVIA_MIN_PER_CELL/cell)."
    break
  fi

  batch=$(echo "$out" | grep -oE 'data/ai-trivia-[^ ]+\.json' | head -1)
  if [[ -z "$batch" || ! -f "$batch" ]]; then
    stall=$((stall + 1))
    echo "⚠ pass produced no batch file (likely a CLI failure). stall=$stall/$STALL_LIMIT"
    if (( stall >= STALL_LIMIT )); then
      echo "🛑 STOPPING — $STALL_LIMIT consecutive failed passes."
      break
    fi
    continue   # don't double-count via the added<10 check below
  fi
  npm run import:trivia:ai "$batch" 2>&1 | tail -1

  after=$(count_published)
  added=$((after - before))
  echo "PASS $p added $added published (floor-category total now $after)"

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
echo "===== FINAL FLOOR-CATEGORY COVERAGE ====="
psql "$DATABASE_URL" -P pager=off -c "
SELECT interest,
  COUNT(*) FILTER (WHERE difficulty='easy' AND status='published')   easy,
  COUNT(*) FILTER (WHERE difficulty='medium' AND status='published') medium,
  COUNT(*) FILTER (WHERE difficulty='hard' AND status='published')   hard,
  COUNT(*) FILTER (WHERE status='published') published,
  COUNT(*) FILTER (WHERE status='pending_review') pending
FROM trivia_questions WHERE is_active=true AND interest IN ($IN_LIST)
GROUP BY interest ORDER BY interest;"
