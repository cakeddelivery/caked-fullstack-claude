#!/bin/sh
# Continuous WAL archiving sidecar (point-in-time recovery). Two jobs, both encrypted with BACKUP_PASSPHRASE (same scheme as backup.sh):
#   1. every WAL_UPLOAD_INTERVAL seconds: gzip'd WAL segments that the db container dropped in /wal-spool are encrypted and uploaded to
#      offsite:$WAL_PATH/segments/<name>.gz.enc, then removed from the spool. Never overwrites an object that has different content.
#   2. once a day (WAL_BASE_HOUR:WAL_BASE_MINUTE, default 03:15): a physical base backup (pg_basebackup) to offsite:$WAL_PATH/base/<stamp>/,
#      followed by pruning of base backups older than WAL_KEEP_DAYS (default 7) and of the WAL segments only they needed.
# A small status.json heartbeat is written to offsite:$WAL_PATH/status.json for the Owner's Monitoring page; WAL_PING_URL (optional,
# healthchecks.io style) is pinged while everything is healthy and gets /fail otherwise.
# Layout: <WAL_PATH>/segments/<24-hex-name>.gz.enc | <name>.history.gz.enc, <WAL_PATH>/base/<stamp>/{base.tar.gz.enc,pg_wal.tar.gz.enc,
# backup_manifest.enc,START_WAL,SHA256SUMS,DONE}  (DONE is written last; a base without it is ignored).
set -u
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required}"
WAL_PATH="${WAL_OFFSITE_PATH:-}"
[ -n "$WAL_PATH" ] || WAL_PATH="${BACKUP_OFFSITE_PATH:-}-wal"
WAL_PATH=$(echo "$WAL_PATH" | sed 's#^/*##;s#/*$##')
SPOOL="${WAL_SPOOL_DIR:-/wal-spool}"
STATE="${WAL_STATE_DIR:-/tmp/wal-state}"
INTERVAL="${WAL_UPLOAD_INTERVAL:-20}"
KEEP_DAYS="${WAL_KEEP_DAYS:-7}"
BASE_HOUR="${WAL_BASE_HOUR:-3}"
BASE_MINUTE="${WAL_BASE_MINUTE:-15}"
STATUS_EVERY="${WAL_STATUS_EVERY:-60}"
SPOOL_WARN_AGE="${WAL_SPOOL_WARN_SECONDS:-1200}"
RC="--s3-no-check-bucket"
REMOTE="offsite:$WAL_PATH"
mkdir -p "$STATE" "$SPOOL/conflict"

log() { echo "[$(date '+%F %T')] $*"; }
num() { echo "$1" | sed 's/^0*//;s/^$/0/'; }
enc() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE "$@"; }
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE "$@"; }
ping_hc() { [ -n "${WAL_PING_URL:-}" ] && curl -fsS -m 10 "${WAL_PING_URL}$1" > /dev/null 2>&1; return 0; }
set_err() { printf '%s' "$2" | tr -d '"\\\n' | cut -c1-160 > "$STATE/$1.err"; }
clear_err() { rm -f "$STATE/$1.err"; }
get_err() { cat "$STATE/$1.err" 2>/dev/null || true; }
iso() { date -u -d "@$1" '+%Y-%m-%dT%H:%M:%SZ'; }

if [ "${WAL_ARCHIVE:-on}" = "off" ]; then
  echo "WAL_ARCHIVE=off: WAL archiving is disabled for this installation, nothing to do."
  exec sleep 2147483647
fi
if [ -z "${RCLONE_CONFIG_OFFSITE_TYPE:-}" ] || [ -z "$WAL_PATH" ] || [ "$WAL_PATH" = "-wal" ]; then
  log "off-site storage is not configured (RCLONE_CONFIG_OFFSITE_* and BACKUP_OFFSITE_PATH); WAL archiving cannot run. Set WAL_ARCHIVE=off in .env.production if this is intended."
  exit 1
fi
log "WAL agent started: offsite:$WAL_PATH, base backup daily ${BASE_HOUR}:${BASE_MINUTE}, keep ${KEEP_DAYS} days"

# ---- segments ---------------------------------------------------------------------------------------------------------------
# Echoes "yes"/"no"; returns 1 when the answer is unknown (network error).
remote_exists() {
  out=$(rclone lsf "$1" $RC 2>/dev/null); code=$?
  if [ "$code" -eq 0 ] && [ -n "$out" ]; then echo yes; return 0; fi
  if [ "$code" -eq 3 ] || [ "$code" -eq 4 ] || { [ "$code" -eq 0 ] && [ -z "$out" ]; }; then echo no; return 0; fi
  return 1
}

upload_segment() {
  f="$1"; name=$(basename "$f" .gz); remote="$REMOTE/segments/$name.gz.enc"; tmp="$STATE/up.enc"
  exists=$(remote_exists "$remote") || { set_err upload "cannot reach off-site storage"; return 1; }
  if [ "$exists" = yes ]; then
    # Same name already off-site: harmless if our earlier run uploaded it and crashed before cleaning up; a problem if it is different data
    # (for example two servers writing to one archive). Never overwrite.
    remote_sum=$(rclone cat "$remote" $RC 2>/dev/null | dec 2>/dev/null | sha256sum | cut -d' ' -f1)
    local_sum=$(sha256sum < "$f" | cut -d' ' -f1)
    if [ -n "$remote_sum" ] && [ "$remote_sum" = "$local_sum" ]; then rm -f "$f"; return 0; fi
    log "CONFLICT: $name already exists off-site with different content; kept in $SPOOL/conflict"
    mv "$f" "$SPOOL/conflict/"
    set_err conflict "segment $name differs from the off-site copy"
    return 0
  fi
  enc -in "$f" -out "$tmp" || { set_err upload "encryption failed"; return 1; }
  if rclone copyto "$tmp" "$remote" $RC; then
    rm -f "$f" "$tmp"; date +%s > "$STATE/last_upload"; return 0
  fi
  rm -f "$tmp"; set_err upload "upload of $name failed"; return 1
}

upload_spool() {
  failed=0
  for f in $(ls "$SPOOL" 2>/dev/null | grep '\.gz$' | sort); do
    upload_segment "$SPOOL/$f" || { failed=1; break; }
  done
  if [ "$failed" -eq 0 ]; then clear_err upload; fi
}

# ---- base backups -----------------------------------------------------------------------------------------------------------
# Complete base backup stamps (newest last), from the DONE markers.
list_bases() { rclone lsf -R --files-only "$REMOTE/base" $RC 2>/dev/null | grep '/DONE$' | sed 's#/DONE$##' | sort; }

stamp_epoch() { date -d "$(echo "${1%%_*} $(echo "${1##*_}" | tr - :)")" +%s 2>/dev/null || echo 0; }

refresh_last_base() {
  list=$(rclone lsf -R --files-only "$REMOTE/base" $RC 2>&1); code=$?
  if [ "$code" -ne 0 ] && [ "$code" -ne 3 ]; then return 1; fi
  last=$(echo "$list" | grep '/DONE$' | sed 's#/DONE$##' | sort | tail -n 1)
  echo "$last" > "$STATE/last_base"
  return 0
}

base_due() {
  [ -f "$SPOOL/BASE_NOW" ] && return 0                        # forced: touch /wal-spool/BASE_NOW (for example after a restore)
  [ -f "$STATE/last_base_known" ] || { refresh_last_base || return 1; touch "$STATE/last_base_known"; }
  last=$(cat "$STATE/last_base" 2>/dev/null || true)
  [ -n "$last" ] || return 0                                  # never had one: take it now
  now=$(date +%s); age=$(( now - $(stamp_epoch "$last") ))
  [ "$age" -gt 108000 ] && return 0                           # older than 30 h: catch up at once
  today=$(date +%F)
  [ "${last%%_*}" != "$today" ] || return 1                   # already took one today
  slot=$(( $(num "$BASE_HOUR") * 3600 + $(num "$BASE_MINUTE") * 60 ))
  since=$(( $(num "$(date +%H)") * 3600 + $(num "$(date +%M)") * 60 ))
  [ "$since" -ge "$slot" ]
}

run_base() {
  stamp=$(date +%Y-%m-%d_%H-%M); raw="$STATE/base-$stamp"
  rm -rf "$STATE"/base-*; mkdir -p "$raw"
  log "base backup $stamp: starting"
  pg_isready -q -t 10 || { set_err base "database is not accepting connections"; return 1; }
  pg_basebackup -D "$raw" -Ft -z -X stream -c fast -l "cak-ed-$stamp" || { set_err base "pg_basebackup failed"; rm -rf "$raw"; return 1; }
  start_wal=$(tar -xzOf "$raw/base.tar.gz" backup_label 2>/dev/null | sed -n 's/^START WAL LOCATION: .*(file \([0-9A-F]*\))$/\1/p')
  [ -n "$start_wal" ] || { set_err base "could not read START WAL from the base backup"; rm -rf "$raw"; return 1; }
  for file in "$raw"/*; do enc -in "$file" -out "$file.enc" && rm -f "$file" || { set_err base "encryption failed"; rm -rf "$raw"; return 1; }; done
  echo "$start_wal" > "$raw/START_WAL"
  ( cd "$raw" && sha256sum ./*.enc > SHA256SUMS )
  rclone copy "$raw" "$REMOTE/base/$stamp" $RC || { set_err base "upload of the base backup failed"; rm -rf "$raw"; return 1; }
  echo "$stamp $(date -u +%FT%TZ)" > "$raw/DONE"
  rclone copy "$raw/DONE" "$REMOTE/base/$stamp" $RC || { set_err base "could not write the DONE marker"; rm -rf "$raw"; return 1; }
  size=$(du -sh "$raw" | cut -f1); rm -rf "$raw"
  rm -f "$SPOOL/BASE_NOW"; echo "$stamp" > "$STATE/last_base"; touch "$STATE/last_base_known"; clear_err base
  log "base backup $stamp: done ($size), WAL starts at $start_wal"
  return 0
}

lt() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | LC_ALL=C sort | head -n 1)" = "$1" ]; }

prune() {
  bases=$(list_bases) || return 1
  [ "$(echo "$bases" | grep -c .)" -ge 2 ] || return 0       # always keep at least two complete base backups
  cutoff_epoch=$(( $(date +%s) - KEEP_DAYS * 86400 ))
  keep=""; total=$(echo "$bases" | grep -c .); i=0
  for stamp in $bases; do
    i=$((i + 1))
    # keep the newest two regardless of age, and anything younger than the cutoff
    if [ "$i" -gt $((total - 2)) ] || [ "$(stamp_epoch "$stamp")" -ge "$cutoff_epoch" ]; then keep="$keep $stamp"; fi
  done
  oldest_kept=$(echo $keep | tr ' ' '\n' | sort | head -n 1)
  for stamp in $bases; do
    case " $keep " in *" $stamp "*) ;; *) log "prune: removing base backup $stamp"; rclone purge "$REMOTE/base/$stamp" $RC || log "prune: could not remove $stamp" ;; esac
  done
  start_wal=$(rclone cat "$REMOTE/base/$oldest_kept/START_WAL" $RC 2>/dev/null | tr -d '\n ')
  if [ "${#start_wal}" -ne 24 ] || [ -n "$(echo "$start_wal" | tr -d '0-9A-F')" ]; then log "prune: no valid START_WAL for $oldest_kept, segments kept"; return 0; fi
  # Segments older than what the oldest kept base backup needs. Timeline history files (*.history) are always kept.
  rclone lsf "$REMOTE/segments" --files-only $RC 2>/dev/null | awk -v s="$start_wal" '{ n=$0; sub(/\.gz\.enc$/, "", n); if (n ~ /\.backup$/) n=substr(n, 1, 24); if (length(n)==24 && n ~ /^[0-9A-F]+$/ && (n "") < (s "")) print $0 }' > "$STATE/prune.list"
  if [ -s "$STATE/prune.list" ]; then
    log "prune: removing $(wc -l < "$STATE/prune.list") WAL segments older than $start_wal"
    rclone delete "$REMOTE/segments" --files-from "$STATE/prune.list" $RC || log "prune: segment delete failed"
  fi
  return 0
}

base_loop() {
  while :; do
    if base_due; then
      if run_base; then prune || log "prune failed"; else log "base backup FAILED: $(get_err base)"; sleep 1800; fi
    fi
    sleep 60
  done
}

# ---- status / heartbeat ----------------------------------------------------------------------------------------------------
write_status() {
  now=$(date +%s)
  files=$(ls "$SPOOL" 2>/dev/null | grep -c '\.gz$')
  oldest_age=0
  if [ "$files" -gt 0 ]; then
    first=$(ls -tr "$SPOOL"/*.gz 2>/dev/null | head -n 1)
    [ -n "$first" ] && oldest_age=$(( now - $(stat -c %Y "$first" 2>/dev/null || echo "$now") ))
  fi
  conflicts=$(ls "$SPOOL/conflict" 2>/dev/null | grep -c .)
  [ "$conflicts" -gt 0 ] || clear_err conflict
  last_upload=$(cat "$STATE/last_upload" 2>/dev/null || echo 0)
  last_base=$(cat "$STATE/last_base" 2>/dev/null || true)
  base_epoch=0; [ -n "$last_base" ] && base_epoch=$(stamp_epoch "$last_base")
  archiver=$(psql -tA -F'|' -c "select coalesce(extract(epoch from last_archived_time)::bigint,0), failed_count, coalesce(extract(epoch from last_failed_time)::bigint,0) from pg_stat_archiver" 2>/dev/null || true)
  last_archived=$(echo "$archiver" | cut -d'|' -f1); failed_count=$(echo "$archiver" | cut -d'|' -f2); last_failed=$(echo "$archiver" | cut -d'|' -f3)
  err="$(get_err upload)$(get_err conflict)$(get_err base)"
  healthy=1
  [ -z "$err" ] || healthy=0
  [ "$oldest_age" -le "$SPOOL_WARN_AGE" ] || healthy=0
  [ "$conflicts" -eq 0 ] || healthy=0
  [ -n "$last_base" ] && [ $(( now - base_epoch )) -le 115200 ] || healthy=0   # base backup newer than 32 h
  if [ -n "$last_failed" ] && [ "$last_failed" -gt "${last_archived:-0}" ] && [ $(( now - last_failed )) -le 900 ]; then healthy=0; fi
  cat > "$STATE/status.json" <<JSON
{"updated_at":"$(iso "$now")","healthy":$([ "$healthy" -eq 1 ] && echo true || echo false),"spool_files":$files,"spool_oldest_age_seconds":$oldest_age,"conflicts":$conflicts,"last_upload_at":$([ "$last_upload" -gt 0 ] && echo "\"$(iso "$last_upload")\"" || echo null),"last_base_stamp":$([ -n "$last_base" ] && echo "\"$last_base\"" || echo null),"last_base_at":$([ "$base_epoch" -gt 0 ] && echo "\"$(iso "$base_epoch")\"" || echo null),"pg_last_archived_at":$([ "${last_archived:-0}" -gt 0 ] && echo "\"$(iso "$last_archived")\"" || echo null),"pg_archive_failed_count":${failed_count:-0},"error":"$err"}
JSON
  rclone copyto "$STATE/status.json" "$REMOTE/status.json" $RC > /dev/null 2>&1 || log "could not write status.json"
  if [ "$healthy" -eq 1 ]; then ping_hc ""; else ping_hc "/fail"; fi
}

cleanup() { kill "$BASE_PID" 2>/dev/null; exit 0; }
trap cleanup TERM INT
base_loop & BASE_PID=$!

last_status=0
while :; do
  upload_spool
  now=$(date +%s)
  if [ $(( now - last_status )) -ge "$STATUS_EVERY" ]; then write_status; last_status=$now; fi
  sleep "$INTERVAL" & wait $!
done
