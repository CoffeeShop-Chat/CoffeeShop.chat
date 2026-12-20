#!/usr/bin/env bash
# Fill ONE (interest × difficulty) cell up to a target count by rotating through
# sub-themes. A near-full cell saturates under flat generation (the model keeps
# re-emitting the same facts → dedup drops them); cycling distinct sub-themes
# forces fresh questions and breaks through that wall. Imports after each themed
# batch, reads the live DB count, stops at target / after MAX_ROUNDS / on a fully
# dry round. Local/dev only (drives the claude CLI). Safe to re-run.
#
# Usage: bash scripts/fill-themed-cell.sh <Interest> <difficulty> <target> <theme>...
#   e.g. bash scripts/fill-themed-cell.sh Science easy 300 "astronomy" "chemistry" "biology"
set -u
cd "$(dirname "$0")/.."
set -a; source .env; set +a

# Claude only (the project stopped using Codex on 2026-12-16): Sonnet authors,
# Opus validates every candidate (source=ai:opus-validated). Both roles use the
# Claude subscription, so the two caps add up — keep them small (1 + 2).
# Set AI_TOPOLOGY=cross or gen-validate to bring Codex back.
export AI_TOPOLOGY=${AI_TOPOLOGY:-claude-dual}
export AI_GEN_MODEL=${AI_GEN_MODEL:-sonnet} AI_VALIDATE_MODEL=${AI_VALIDATE_MODEL:-opus}
export AI_GEN_CONCURRENCY=${AI_GEN_CONCURRENCY:-1} AI_VALIDATE_CONCURRENCY=${AI_VALIDATE_CONCURRENCY:-2}
# Candidates per themed batch (one CLI call authors this many — keep modest).
export AI_BATCH_PER_CELL=${AI_BATCH_PER_CELL:-15}

INTEREST="${1:-}"; DIFF="${2:-}"; TARGET="${3:-}"
if [ -z "$INTEREST" ] || [ -z "$DIFF" ] || [ -z "$TARGET" ] || [ "$#" -lt 4 ]; then
  echo "Usage: bash scripts/fill-themed-cell.sh <Interest> <difficulty> <target> <theme>..." >&2; exit 1
fi
shift 3; THEMES=("$@")

# Guard the SQL interpolation below: interest/difficulty must be plain words.
[[ "$INTEREST" =~ ^[A-Za-z]+$ ]] || { echo "ERROR: bad interest '$INTEREST'" >&2; exit 1; }
[[ "$DIFF" =~ ^[a-z]+$ ]] || { echo "ERROR: bad difficulty '$DIFF'" >&2; exit 1; }
[[ "$TARGET" =~ ^[0-9]+$ ]] || { echo "ERROR: target must be a number" >&2; exit 1; }

count_cell() {
  psql "$DATABASE_URL" -tA -c \
    "SELECT COUNT(*) FROM trivia_questions WHERE is_active=true AND status='published' AND interest='$INTEREST' AND difficulty='$DIFF';"
}

echo "Theme-filling $INTEREST/$DIFF to $TARGET via ${#THEMES[@]} themes; start=$(count_cell)"
MAX_ROUNDS=8
for ((r=1; r<=MAX_ROUNDS; r++)); do
  round_added=0
  for theme in "${THEMES[@]}"; do
    cur=$(count_cell)
    if (( cur >= TARGET )); then echo "✅ $INTEREST/$DIFF reached $cur (>= $TARGET)"; exit 0; fi
    out=$(npm run generate:trivia:ai "$INTEREST" "$DIFF" "$AI_BATCH_PER_CELL" "$theme" 2>&1)
    batch=$(echo "$out" | grep -oE 'data/ai-trivia-[^ ]+\.json' | head -1)
    if [[ -n "$batch" && -f "$batch" ]]; then npm run import:trivia:ai "$batch" >/dev/null 2>&1; fi
    after=$(count_cell)
    add=$((after - cur)); round_added=$((round_added + add))
    echo "  r$r [$theme] +$add → $after"
  done
  echo "== round $r added $round_added (now $(count_cell)) =="
  if (( round_added == 0 )); then
    echo "🛑 dry round (no new uniques across all themes) — stopping at $(count_cell)."
    break
  fi
done
echo "FINAL $INTEREST/$DIFF = $(count_cell) (target $TARGET)"
