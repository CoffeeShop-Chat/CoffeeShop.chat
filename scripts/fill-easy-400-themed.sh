#!/usr/bin/env bash
# Drive THEMED easy-question generation across all 15 categories up to a target
# (default 400) by calling fill-themed-cell.sh once per category with a curated
# list of category-specific sub-themes. Themed generation rotates distinct
# sub-themes to break past the dedup wall that a flat sweep hits on a near-full
# cell (the plain fill-easy-400.sh sweep saturates ~330-390/cell as the model
# re-emits its "greatest-hits" easy questions).
#
# Single-vendor claude-dual topology: Sonnet AUTHORS → Opus VALIDATES every
# candidate (source=ai:opus-validated, auto-published at conf >= AI_PUBLISH_CONFIDENCE).
# All load is on the Claude subscription, so concurrency is kept low.
#
# Local/dev only; long-running (HOURS); safe to re-run / resume (each cell reads
# its live DB count and stops at target or on a dry round).
#
# Usage: bash scripts/fill-easy-400-themed.sh [target]   (default target 400)
set -u
cd "$(dirname "$0")/.."
set -a; source .env; set +a

TARGET=${1:-400}
[[ "$TARGET" =~ ^[0-9]+$ ]] || { echo "ERROR: target must be a number" >&2; exit 1; }

# Sonnet→Opus on the Claude subscription. Exported so the per-cell script (which
# reads these with ${VAR:-default}) inherits the same claude-dual config
# (its default too since 2026-12-16). Keep the sum of the two caps
# small — it is the live Claude in-flight count (the hourly balance is the limit).
export AI_TOPOLOGY=claude-dual
export AI_GEN_MODEL=${AI_GEN_MODEL:-sonnet}
export AI_VALIDATE_MODEL=${AI_VALIDATE_MODEL:-opus}
export AI_GEN_CONCURRENCY=${AI_GEN_CONCURRENCY:-1}
export AI_VALIDATE_CONCURRENCY=${AI_VALIDATE_CONCURRENCY:-2}
export AI_CONCURRENCY=${AI_CONCURRENCY:-4}
export AI_BATCH_PER_CELL=${AI_BATCH_PER_CELL:-15}

run_cell() {
  local interest="$1"; shift
  echo ""
  echo "############ $interest/easy → $TARGET  ($(date '+%H:%M:%S')) ############"
  bash scripts/fill-themed-cell.sh "$interest" easy "$TARGET" "$@"
}

# Curated easy-friendly sub-themes per category (broad, distinct sub-domains so
# rotation keeps surfacing fresh questions).
run_cell Anime       "shonen classics" "Studio Ghibli films" "Pokemon" "Dragon Ball" "Naruto" "One Piece" "mecha anime" "magical girl anime" "sports anime" "famous anime movies"
run_cell Art         "Renaissance painting" "Impressionism" "modern art" "sculpture" "famous paintings" "art techniques" "street art" "color theory" "famous artists" "art history periods"
run_cell Fitness     "cardio exercises" "strength training" "yoga" "nutrition basics" "muscle groups" "running" "stretching" "gym equipment" "sports conditioning" "general wellness"
run_cell Food        "world cuisines" "baking" "fruits and vegetables" "spices and herbs" "desserts" "beverages" "cooking techniques" "fast food" "breakfast foods" "cheese and dairy"
run_cell Gaming      "Nintendo classics" "PlayStation games" "retro arcade" "esports" "mobile games" "role-playing games" "fighting games" "racing games" "game consoles" "indie games"
run_cell Literature  "classic novels" "Shakespeare" "poetry" "children's books" "fairy tales" "famous authors" "mystery fiction" "fantasy literature" "science fiction books" "literary characters"
run_cell Movies      "animated films" "superhero movies" "classic Hollywood" "comedies" "horror films" "science fiction movies" "Oscar winners" "famous movie quotes" "famous directors" "action films"
run_cell Music       "rock classics" "pop hits" "classical composers" "musical instruments" "hip hop" "jazz" "music genres" "famous bands" "movie soundtracks" "music theory basics"
run_cell Philosophy  "ancient Greek philosophy" "ethics" "famous philosophers" "logic basics" "Eastern philosophy" "political philosophy" "philosophical concepts" "existentialism" "epistemology" "metaphysics"
run_cell Photography "camera basics" "famous photographers" "photography techniques" "lighting" "photo composition" "film vs digital" "portrait photography" "landscape photography" "camera equipment" "photography history"
run_cell Politics    "world governments" "famous world leaders" "elections" "political systems" "international organizations" "constitutions" "diplomacy" "political terms" "branches of government" "historical politics"
run_cell Science     "astronomy" "chemistry basics" "biology" "physics basics" "the human body" "earth science" "chemical elements" "animals" "plants" "famous scientific discoveries"
run_cell Sports      "football (association football)" "cricket" "the Olympic Games" "football World Cups" "athletics" "tennis" "badminton and table tennis" "rugby and field hockey" "motorsport and cycling" "boxing and martial arts" "volleyball and swimming" "basketball around the world"
run_cell Technology  "computers" "the internet" "smartphones" "programming basics" "famous tech companies" "gadgets" "social media" "artificial intelligence basics" "computer history" "digital media"
run_cell Travel      "world capitals" "famous landmarks" "countries and continents" "natural wonders" "major world cities" "national flags" "tourist attractions" "geography basics" "transport and travel" "world cultures"

echo ""
echo "===== FINAL EASY COVERAGE ====="
psql "$DATABASE_URL" -P pager=off -c "
SELECT interest,
  COUNT(*) FILTER (WHERE difficulty='easy' AND status='published')      easy_published,
  COUNT(*) FILTER (WHERE difficulty='easy' AND status='pending_review') easy_pending
FROM trivia_questions WHERE is_active=true
GROUP BY interest ORDER BY interest;"
