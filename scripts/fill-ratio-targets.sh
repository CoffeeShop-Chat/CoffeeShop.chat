#!/usr/bin/env bash
# Drive the AI trivia generator in a loop until each category reaches a 3:2:1
# easy:medium:hard ratio target: 300 easy, 200 medium per category. Hard is left
# untouched (TRIVIA_FLOOR_HARD=0 → never "thin") because every category already
# holds well over 100 hard questions — only easy and medium are filled.
#
# This is the ratio-target counterpart to fill-floor-categories.sh: instead of a
# single uniform floor across all three difficulty cells, it sets a separate
# floor per difficulty (FLOOR_BY_DIFFICULTY in server/triviaConfig.ts), so the
# generator's thin-cell sweep targets easy→300 and medium→200 independently.
#
# Local/dev only: drives the live `claude` + `codex` subscription CLIs. Long-
# running (hours). Stops on completion, saturation (models stop producing new
# unique questions), or MAX_PASSES. Safe to re-run / resume — it reads live DB
# counts each pass, so it just continues from wherever the pool is.
#
# Usage: bash scripts/fill-ratio-targets.sh [Interest ...]
#   - no args  → all 15 categories
#   - args     → fill exactly those categories
set -u
cd "$(dirname "$0")/.."
set -a; source .env; set +a

# Per-difficulty targets (the 3:2:1 ratio). Override per run if desired.
export TRIVIA_FLOOR_EASY=${TRIVIA_FLOOR_EASY:-300}
export TRIVIA_FLOOR_MEDIUM=${TRIVIA_FLOOR_MEDIUM:-200}
export TRIVIA_FLOOR_HARD=${TRIVIA_FLOOR_HARD:-0}   # 0 → hard never thin (untouched)

# Candidates requested per cell per provider per pass (×2 providers, minus
# dedup/structural/consensus drops). One CLI call authors this many in a single
# 240s-timeout invocation — keep it modest (20 is the proven, safe value).
export AI_BATCH_PER_CELL=${AI_BATCH_PER_CELL:-20}

# Provider topology: Claude AUTHORS (cheap — one call yields many questions),
# Codex VALIDATES every candidate (the heavy, ~20×-more-calls phase). This spares
# Claude balance and leans on Codex, which currently has the larger balance.
# Output is tagged source=ai:codex-validated (single validator) so a later Claude
# cross-verify sweep can find and re-check it. Set AI_TOPOLOGY=cross to revert to
# dual-model author+verify.
export AI_TOPOLOGY=${AI_TOPOLOGY:-gen-validate}
export AI_GENERATOR=${AI_GENERATOR:-claude}

# Per-provider concurrent CLI caps, matched to the topology: Claude only authors
# (few calls) → low cap; Codex validates everything (the bulk) → high cap. This
# also keeps Claude well under its hourly subscription limit. LESSON (2026-06-01):
# 8 Claude concurrent sustained EXHAUSTED the hourly Claude balance — keep Claude
# modest. AI_CONCURRENCY (outer fan-out) is kept ≥ the sum of the two caps.
export AI_CLAUDE_CONCURRENCY=${AI_CLAUDE_CONCURRENCY:-2}
export AI_CODEX_CONCURRENCY=${AI_CODEX_CONCURRENCY:-8}
export AI_CONCURRENCY=${AI_CONCURRENCY:-10}

# Claude model for the (now author-only) generation step. Sonnet is fast +
# economical; override with AI_CLAUDE_MODEL=<tag> (empty string → the claude
# CLI's account-default model).
export AI_CLAUDE_MODEL=${AI_CLAUDE_MODEL:-sonnet}

# Categories to fill: positional args, else all canonical interests.
if [ "$#" -gt 0 ]; then
  INTERESTS=("$@")
else
  # Portable on bash 3.2 (macOS default): interest names are single tokens, so
  # word-splitting the space-joined list into the array is safe.
  read -r -a INTERESTS <<< "$(npx tsx -e "import {INTERESTS} from './shared/schema'; process.stdout.write(INTERESTS.join(' '))" 2>/dev/null)"
fi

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
echo "Filling ${#INTERESTS[@]} categories to easy=${TRIVIA_FLOOR_EASY} / medium=${TRIVIA_FLOOR_MEDIUM} (hard untouched): ${INTERESTS[*]}"
MAX_PASSES=80
STALL_LIMIT=2   # consecutive low-yield passes before declaring saturation

count_published() {
  psql "$DATABASE_URL" -tA -c \
    "SELECT COUNT(*) FROM trivia_questions WHERE is_active=true AND status='published' AND interest IN ($IN_LIST) AND difficulty IN ('easy','medium');"
}

stall=0
for ((p=1; p<=MAX_PASSES; p++)); do
  echo ""
  echo "========== PASS $p / $MAX_PASSES — $(date '+%H:%M:%S') =========="
  before=$(count_published)

  out=$(npm run generate:trivia:ai "${INTERESTS[@]}" 2>&1)
  echo "$out" | tail -3

  if echo "$out" | grep -q "No thin cells"; then
    echo "✅ DONE — all easy/medium cells meet the ratio target."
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
  echo "PASS $p added $added published easy/medium (target-cell total now $after)"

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
echo "===== FINAL RATIO-TARGET COVERAGE ====="
psql "$DATABASE_URL" -P pager=off -c "
SELECT interest,
  COUNT(*) FILTER (WHERE difficulty='easy' AND status='published')   easy,
  COUNT(*) FILTER (WHERE difficulty='medium' AND status='published') medium,
  COUNT(*) FILTER (WHERE difficulty='hard' AND status='published')   hard,
  COUNT(*) FILTER (WHERE status='published') published,
  COUNT(*) FILTER (WHERE status='pending_review') pending
FROM trivia_questions WHERE is_active=true AND interest IN ($IN_LIST)
GROUP BY interest ORDER BY interest;"
