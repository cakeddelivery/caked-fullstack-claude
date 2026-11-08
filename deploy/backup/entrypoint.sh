#!/bin/sh
# Runs backup.sh on a fixed grid of hours (Asia/Jakarta): starting at BACKUP_HOUR:BACKUP_MINUTE and repeating every
# BACKUP_EVERY_HOURS hours (default 4: 02:30, 06:30, 10:30, 14:30, 18:30, 22:30). Setting BACKUP_EVERY_HOURS=24 restores the
# old once-a-day behaviour. One failed run never stops the loop.
HOUR="${BACKUP_HOUR:-2}"
MINUTE="${BACKUP_MINUTE:-30}"
EVERY="${BACKUP_EVERY_HOURS:-4}"
case "$EVERY" in ''|*[!0-9]*|0) EVERY=4 ;; esac
[ "$EVERY" -gt 24 ] && EVERY=24
echo "backup scheduler started: every ${EVERY}h from $(printf '%02d:%02d' "$HOUR" "$MINUTE") ${TZ:-UTC}"
if [ "${BACKUP_ON_START:-false}" = "true" ]; then /usr/local/bin/backup.sh || echo "backup FAILED at $(date -Iseconds)"; fi
num() { echo "$1" | sed 's/^0*//;s/^$/0/'; }
while true; do
  since_midnight=$(( $(num "$(date +%H)") * 3600 + $(num "$(date +%M)") * 60 + $(num "$(date +%S)") ))
  step=$(( EVERY * 3600 ))
  first=$(( HOUR * 3600 + MINUTE * 60 ))
  # Next slot on the grid first + k*step (k can be negative so the grid also covers the hours before the first slot of the day).
  wait=$(( (first - since_midnight) % step ))
  [ "$wait" -le 0 ] && wait=$(( wait + step ))
  echo "next backup in ${wait}s"
  sleep "$wait"
  /usr/local/bin/backup.sh || echo "backup FAILED at $(date -Iseconds)"
done
