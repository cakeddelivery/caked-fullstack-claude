#!/bin/sh
# Writes the VPS numbers the app cannot see from inside its container (Docker images, host disk) to a small JSON file
# that the Monitoring page reads. Run from cron every 5 minutes as the user that may run docker:
#   */5 * * * * sh /home/ubuntu/host-stats.sh
# Output folder is mounted read-only into the app container (see docs/MONITORING.md).
set -eu
OUT="${HOST_STATS_DIR:-$HOME/host-stats}"
mkdir -p "$OUT"
DF=$(df -B1 --output=size,used / | tail -1)
DISK_TOTAL=$(echo "$DF" | awk '{print $1}')
DISK_USED=$(echo "$DF" | awk '{print $2}')
IMAGES_COUNT=$(docker image ls -aq | sort -u | wc -l | tr -d ' ')
ROW=$(docker system df --format '{{.Type}}|{{.Size}}|{{.Reclaimable}}' | grep '^Images|' | head -1)
IMAGES_SIZE=$(echo "$ROW" | cut -d'|' -f2)
IMAGES_RECLAIM=$(echo "$ROW" | cut -d'|' -f3 | sed 's/ (.*//')
RUNNING=$(docker ps -q | wc -l | tr -d ' ')
printf '{"generated_at":"%s","images_count":%s,"images_size":"%s","images_reclaimable":"%s","containers_running":%s,"disk_total_bytes":%s,"disk_used_bytes":%s}\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$IMAGES_COUNT" "$IMAGES_SIZE" "$IMAGES_RECLAIM" "$RUNNING" "$DISK_TOTAL" "$DISK_USED" > "$OUT/stats.json.tmp"
mv "$OUT/stats.json.tmp" "$OUT/stats.json"
