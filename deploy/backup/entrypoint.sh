#!/bin/sh
# Runs backup.sh every day at BACKUP_HOUR:BACKUP_MINUTE (Asia/Jakarta). One failed run never stops the loop.
HOUR="${BACKUP_HOUR:-2}"
MINUTE="${BACKUP_MINUTE:-30}"
echo "backup scheduler started: daily at $(printf '%02d:%02d' "$HOUR" "$MINUTE") ${TZ:-UTC}"
if [ "${BACKUP_ON_START:-false}" = "true" ]; then /usr/local/bin/backup.sh || echo "backup FAILED at $(date -Iseconds)"; fi
while true; do
  now=$(date +%s)
  # Seconds since midnight now, and the wanted time of day, avoid relying on GNU date parsing.
  since_midnight=$(( $(date +%H | sed 's/^0*//;s/^$/0/') * 3600 + $(date +%M | sed 's/^0*//;s/^$/0/') * 60 + $(date +%S | sed 's/^0*//;s/^$/0/') ))
  wanted=$(( HOUR * 3600 + MINUTE * 60 ))
  wait=$(( wanted - since_midnight ))
  [ "$wait" -le 0 ] && wait=$(( wait + 86400 ))
  echo "next backup in ${wait}s"
  sleep "$wait"
  /usr/local/bin/backup.sh || echo "backup FAILED at $(date -Iseconds)"
  : "$now"
done
