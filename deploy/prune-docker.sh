#!/usr/bin/env bash
# Frees disk that deploys leave behind. Run it as the last step of a deploy
# (see docs/03_hosting/06_hetzner_deployment.md).
#
# Every deploy builds a new image on the server and tags the previous one
# `geowhisper-app:rollback-<stamp>`. Nothing removed either: on 2026-12-26 the
# 72 GB disk was 78% full, 42 GB of it build cache and 14 old rollback images.
#
# What it removes:
#   - rollback images of the app, except the newest KEEP_ROLLBACKS (default 3)
#   - build cache not used for BUILD_CACHE_KEEP_HOURS hours (default 24)
# What it never touches: the running containers, `geowhisper-app:latest`, the
# migrate image, Caddy, Postgres, any volume (the database), the backups folder.
#
#   KEEP_ROLLBACKS=5 ./deploy/prune-docker.sh
#   DRY_RUN=1 ./deploy/prune-docker.sh        # say what would go, remove nothing
set -euo pipefail

IMAGE="${IMAGE:-geowhisper-app}"
KEEP_ROLLBACKS="${KEEP_ROLLBACKS:-3}"
BUILD_CACHE_KEEP_HOURS="${BUILD_CACHE_KEEP_HOURS:-24}"
DRY_RUN="${DRY_RUN:-}"

whole_number() { [[ "$1" =~ ^[0-9]+$ ]]; }
if ! whole_number "$KEEP_ROLLBACKS" || [ "$KEEP_ROLLBACKS" -lt 1 ]; then
  echo "KEEP_ROLLBACKS must be a whole number of at least 1 (got: $KEEP_ROLLBACKS)" >&2
  exit 1
fi
if ! whole_number "$BUILD_CACHE_KEEP_HOURS"; then
  echo "BUILD_CACHE_KEEP_HOURS must be a whole number (got: $BUILD_CACHE_KEEP_HOURS)" >&2
  exit 1
fi

free_space() { df -h / 2>/dev/null | awk 'NR==2 {print $4 " free, " $5 " used"}'; }
echo "disk before: $(free_space)"

# Rollback tags carry their time (rollback-YYYYMMDD-HHMM), so a reverse sort of
# the names is newest first. Only tags of exactly that shape are considered.
tags="$(docker images --format '{{.Tag}}' "$IMAGE" | grep -E '^rollback-[0-9]{8}-[0-9]{4}$' | sort -r || true)"
kept=0
removed=0
for tag in $tags; do
  if [ "$kept" -lt "$KEEP_ROLLBACKS" ]; then
    kept=$((kept + 1))
    continue
  fi
  if [ -n "$DRY_RUN" ]; then
    echo "would remove $IMAGE:$tag"
  else
    docker rmi "$IMAGE:$tag" >/dev/null
    echo "removed $IMAGE:$tag"
  fi
  removed=$((removed + 1))
done
echo "rollback images: kept $kept, $([ -n "$DRY_RUN" ] && echo "would remove" || echo "removed") $removed"

if [ -n "$DRY_RUN" ]; then
  echo "would clear build cache unused for ${BUILD_CACHE_KEEP_HOURS}h"
else
  docker builder prune -f --filter "until=${BUILD_CACHE_KEEP_HOURS}h" | tail -n 1
fi

echo "disk after: $(free_space)"
