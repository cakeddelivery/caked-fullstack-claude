#!/bin/sh
# Point-in-time restore of the PostgreSQL data directory from the encrypted base backup + WAL archive in R2 (see docs/PEMULIHAN_BENCANA.md).
# Runs inside the backup image (it has the same PostgreSQL 16 binaries, rclone and openssl):
#   Drill (scratch directory, deleted afterwards, never touches live data):
#     docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --entrypoint pitr-restore.sh backup --drill [--target-time "2026-11-09 14:30"]
#   Real restore into the (stopped, empty) pgdata volume, e.g. on a new server:
#     docker compose ... run --rm --no-deps -v cak-ed_pgdata:/pgdata --entrypoint pitr-restore.sh backup --live --target-dir /pgdata [--target-time "..."]
# Options: --target-time "YYYY-MM-DD HH:MM[:SS]"  (WIB; default: replay everything that is archived)
#          --base <stamp>   (default: newest complete base backup that is old enough for the target)
#          --target-dir DIR (default /pgdata; must be empty; --drill uses /tmp/pitr-drill)
#          --live           (restore into a real data directory; nothing is written to the archive)
#          --publish-timeline  (only with --live, ONLY for a real restore that will become production: upload the new timeline history
#                           file so later restores can follow it. Never use it on a test/rehearsal server: it would pollute the
#                           production archive and later restores could stop at the fork point)
#          --keep           (drill only: keep the restored directory)
set -eu
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required}"
WAL_PATH="${WAL_OFFSITE_PATH:-${BACKUP_OFFSITE_PATH:-}-wal}"; WAL_PATH=$(echo "$WAL_PATH" | sed 's#^/*##;s#/*$##')
RC="--s3-no-check-bucket"; REMOTE="offsite:$WAL_PATH"
TARGET_TIME=""; BASE=""; DIR=""; LIVE=0; DRILL=0; KEEP=0; PUBLISH=0; TIMEOUT="${PITR_TIMEOUT:-7200}"
while [ $# -gt 0 ]; do
  case "$1" in
    --target-time) TARGET_TIME="$2"; shift 2 ;;
    --base) BASE="$2"; shift 2 ;;
    --target-dir) DIR="$2"; shift 2 ;;
    --live) LIVE=1; shift ;;
    --drill) DRILL=1; shift ;;
    --keep) KEEP=1; shift ;;
    --publish-timeline) PUBLISH=1; shift ;;
    *) echo "unknown option $1"; exit 2 ;;
  esac
done
[ "$PUBLISH" -eq 1 ] && [ "$LIVE" -eq 0 ] && { echo "--publish-timeline only works together with --live"; exit 2; }
[ "$LIVE" -eq 1 ] && [ "$DRILL" -eq 1 ] && { echo "--live and --drill cannot be combined"; exit 2; }
[ -n "$DIR" ] || { if [ "$DRILL" -eq 1 ]; then DIR=/tmp/pitr-drill; else DIR=/pgdata; fi; }
if [ "$DRILL" -eq 0 ] && [ "$LIVE" -eq 0 ]; then echo "choose --drill (scratch test) or --live (real restore)"; exit 2; fi
mkdir -p "$DIR"
[ -z "$(ls -A "$DIR" 2>/dev/null)" ] || { echo "$DIR is not empty. Refusing to restore over existing data (move it aside first)."; exit 1; }

START_EPOCH=$(date +%s)
stamp_epoch() { date -d "$(echo "${1%%_*} $(echo "${1##*_}" | tr - :)")" +%s; }
bases=$(rclone lsf -R --files-only "$REMOTE/base" $RC | grep '/DONE$' | sed 's#/DONE$##' | sort)
[ -n "$bases" ] || { echo "no complete base backup under $REMOTE/base"; exit 1; }
if [ -z "$BASE" ]; then
  if [ -n "$TARGET_TIME" ]; then
    target_epoch=$(date -d "$TARGET_TIME" +%s) || { echo "cannot read --target-time"; exit 2; }
    # a base backup is only usable if the target is after the moment it finished; leave 30 minutes of margin for its duration
    for stamp in $bases; do [ $(( $(stamp_epoch "$stamp") + 1800 )) -le "$target_epoch" ] && BASE="$stamp"; done
    [ -n "$BASE" ] || { echo "no base backup is older than $TARGET_TIME. Available: $(echo $bases)"; exit 1; }
  else
    BASE=$(echo "$bases" | tail -n 1)
  fi
else
  echo "$bases" | grep -qx "$BASE" || { echo "base backup $BASE not found. Available: $(echo $bases)"; exit 1; }
fi
echo "using base backup $BASE (available: $(echo $bases))"

WORK=$(mktemp -d /tmp/pitr.XXXXXX)
LOG=$(mktemp /tmp/pitr-log.XXXXXX); chown postgres:postgres "$LOG"   # the server runs as postgres and cannot write into $WORK
cleanup() { status=$?; rm -rf "$WORK" "$LOG"; if [ "$DRILL" -eq 1 ] && [ "$KEEP" -eq 0 ]; then su-exec postgres pg_ctl -D "$DIR" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; fi; [ "$status" -eq 0 ] || echo "PITR RESTORE FAILED"; }
trap cleanup EXIT
rclone copy "$REMOTE/base/$BASE" "$WORK" $RC
( cd "$WORK" && sha256sum -c SHA256SUMS )
for f in base.tar.gz pg_wal.tar.gz; do
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$WORK/$f.enc" -out "$WORK/$f"
done
tar -xzf "$WORK/base.tar.gz" -C "$DIR"
mkdir -p "$DIR/pg_wal"; tar -xzf "$WORK/pg_wal.tar.gz" -C "$DIR/pg_wal"
[ -f "$WORK/backup_manifest.enc" ] && openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$WORK/backup_manifest.enc" -out "$DIR/backup_manifest" || true
chown -R postgres:postgres "$DIR"; chmod 700 "$DIR"

AUTO="$DIR/postgresql.auto.conf"
{
  echo "# --- pitr-restore.sh (removed again after recovery) ---"
  echo "restore_command = '/usr/local/bin/wal-fetch.sh %f %p'"
  echo "recovery_target_action = 'promote'"
  [ -n "$TARGET_TIME" ] && echo "recovery_target_time = '$TARGET_TIME+07'"
} >> "$AUTO"
touch "$DIR/recovery.signal"; chown postgres:postgres "$AUTO" "$DIR/recovery.signal"

# Local-only server: archiving off (so a drill or the recovery itself cannot write into the live archive), no network, socket in /tmp.
echo "starting recovery (this replays WAL from R2; can take a while)"
su-exec postgres pg_ctl -D "$DIR" -l "$LOG" -o "-c archive_mode=off -c listen_addresses='' -c unix_socket_directories=/tmp -c hot_standby=on" start -w -t 600 >/dev/null || true
waited=0
while :; do
  state=$(psql -h /tmp -U cak_ed -d postgres -tAc "select pg_is_in_recovery()" 2>/dev/null || echo down)
  [ "$state" = "f" ] && break
  if [ "$state" = "down" ] && ! su-exec postgres pg_ctl -D "$DIR" status >/dev/null 2>&1; then echo "PostgreSQL stopped during recovery. Log:"; tail -n 40 "$LOG"; exit 1; fi
  [ "$waited" -lt "$TIMEOUT" ] || { echo "recovery did not finish within ${TIMEOUT}s"; tail -n 20 "$LOG"; exit 1; }
  sleep 3; waited=$((waited + 3))
done
echo "recovery finished and promoted. Last log lines:"; grep -E "recovery|redo|consistent|target|promot|timeline" "$LOG" | tail -n 8 || true
echo "restored data:"
for table in users drivers orders invoices driver_balance_entries; do
  printf '  %s: ' "$table"; psql -h /tmp -U cak_ed -d cak_ed -tAc "select count(*) from $table"
done
psql -h /tmp -U cak_ed -d cak_ed -tAc "select 'newest order: ' || coalesce(max(created_at)::text, '-') from orders" || true

su-exec postgres pg_ctl -D "$DIR" -m fast stop -w >/dev/null
sed -i '/^# --- pitr-restore.sh/,$d' "$AUTO"
if [ "$PUBLISH" -eq 1 ]; then
  # Real restore only: make the new timeline's history file available to later restores (the recovery itself ran with archiving off).
  for h in "$DIR"/pg_wal/*.history; do
    [ -f "$h" ] || continue
    name=$(basename "$h")
    gzip -1 -n -c < "$h" | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$WORK/h.enc"
    rclone copyto "$WORK/h.enc" "$REMOTE/segments/$name.gz.enc" $RC && echo "uploaded timeline history $name"
  done
fi
echo "PITR RESTORE OK in $(( $(date +%s) - START_EPOCH ))s (base $BASE${TARGET_TIME:+, target $TARGET_TIME WIB})"
if [ "$LIVE" -eq 1 ] && [ "$PUBLISH" -eq 0 ]; then echo "Rehearsal: nothing was written to the archive. For a real restore that becomes production, run again with --publish-timeline."; fi
[ "$LIVE" -eq 1 ] && echo "Next: start the database normally (docker compose ... up -d --no-deps db wal)."
exit 0
