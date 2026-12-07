#!/bin/sh
# Daily safe Docker cleanup for the VPS (runs 00:00 WIB via systemd timer, see install-cleanup-daily.sh).
# Removes only: (1) anonymous volumes (64-hex names) not attached to ANY container, left by CI test DBs;
# (2) build cache older than 24h. Never touches named volumes (prod/staging DB), never `docker image prune -a`.
# Waits (max 30 min) while a CI job is running so a freshly created test DB volume is never raced.
set -u
LOG_PREFIX="[cleanup-daily $(date '+%F %T %Z')]"
echo "$LOG_PREFIX start; disk before: $(df -h / | awk 'NR==2{print $3" used / "$2" ("$5")"}')"

waited=0
while pgrep -f 'Runner.Worker' >/dev/null 2>&1 && [ "$waited" -lt 1800 ]; do
  sleep 30; waited=$((waited + 30))
done
if pgrep -f 'Runner.Worker' >/dev/null 2>&1; then
  echo "$LOG_PREFIX CI job still running after 30 min; skipping volume prune, build cache only"
  SKIP_VOLUMES=1
fi

if [ "${SKIP_VOLUMES:-0}" != 1 ]; then
  removed=0
  for v in $(docker volume ls -q -f dangling=true | grep -E '^[0-9a-f]{64}$'); do
    docker volume rm "$v" >/dev/null 2>&1 && removed=$((removed + 1))
  done
  echo "$LOG_PREFIX anonymous volumes removed: $removed"
fi

docker builder prune -f --filter 'until=24h' | tail -1
echo "$LOG_PREFIX done; disk after: $(df -h / | awk 'NR==2{print $3" used / "$2" ("$5")"}')"
