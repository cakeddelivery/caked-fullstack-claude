#!/bin/sh
# Safe Docker image cleanup for the VPS. Dry run by default; pass --apply to delete.
# Keeps: every image used by ANY container (running or stopped), plus the newest KEEP app images (default 3: current,
# previous = rollback, and one spare). Removes only older app images. Never prunes other people's images, never touches
# volumes. (Do NOT use `docker image prune -a`: it removes the rollback image.)
set -eu
KEEP="${KEEP:-3}"
APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true
REPOS="ghcr.io/cakeddelivery/caked-fullstack-claude cak-ed-app"
in_use=$(docker ps -a --format '{{.Image}}' | while read -r ref; do docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null; done | sort -u)
list=$(for repo in $REPOS; do docker images "$repo" --no-trunc --format '{{.CreatedAt}}|{{.ID}}|{{.Repository}}:{{.Tag}}'; done | sort -r)
rank=0
echo "$list" | while IFS='|' read -r created id ref; do
  [ -n "$id" ] || continue
  rank=$((rank + 1))
  if echo "$in_use" | grep -qx "$id"; then echo "KEEP (in use)   $ref"; continue; fi
  if [ "$rank" -le "$KEEP" ]; then echo "KEEP (newest $KEEP) $ref"; continue; fi
  if [ "$APPLY" = true ]; then echo "REMOVE          $ref"; docker rmi "$ref" || true; else echo "WOULD REMOVE    $ref"; fi
done
# Untagged leftovers from old builds (dangling only; safe).
[ "$APPLY" = true ] && docker image prune -f
[ "$APPLY" = true ] || echo "Dry run. Run again with --apply to delete."
docker system df
