#!/bin/sh
# Nightly backup: database dump (+ media if stored locally), encrypted, kept on the server and copied off-site.
# Off-site target is any rclone remote configured through RCLONE_CONFIG_OFFSITE_* variables (Cloudflare R2, S3, Backblaze B2, ...).
set -eu
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required (encrypts backups before they leave the server)}"
# Dead-man's-switch style: BACKUP_PING_URL is called on success (below), and its /fail variant here on any non-zero
# exit (set -e triggers this for every failing command, not just the explicit "exit 1" checks). Works with
# healthchecks.io's convention out of the box; any similar service that accepts a /fail suffix will do.
notify_failure() { status=$?; if [ "$status" -ne 0 ] && [ -n "${BACKUP_PING_URL:-}" ]; then curl -fsS -m 10 "${BACKUP_PING_URL}/fail" > /dev/null 2>&1 || true; fi; }
trap notify_failure EXIT
STAMP=$(date +%Y-%m-%d_%H-%M)
DIR=/backups/$STAMP
KEEP_LOCAL_DAYS="${BACKUP_KEEP_LOCAL_DAYS:-7}"
KEEP_REMOTE_DAYS="${BACKUP_KEEP_REMOTE_DAYS:-30}"
# With several backups per day, only the first of the day (the 02:30 one by default) is kept for the full period; the others are
# intermediate restore points kept for this many days.
KEEP_INTERMEDIATE_DAYS="${BACKUP_KEEP_INTERMEDIATE_DAYS:-3}"
DAILY_SUFFIX="_$(printf '%02d-%02d' "${BACKUP_HOUR:-2}" "${BACKUP_MINUTE:-30}")"
mkdir -p "$DIR"
echo "[$STAMP] dumping database"
pg_dump -Fc "$PGDATABASE" > "$DIR/db.dump"
# A dump of an empty database is still ~1 KB, so size alone proves nothing: require the application tables to be in it.
pg_restore -l "$DIR/db.dump" | grep -q " TABLE public users " || { echo "dump has no application tables (empty or unmigrated database), aborting"; rm -rf "$DIR"; exit 1; }

# Media only needs a copy here when files live on the server; with R2 the bucket itself is the durable copy.
if [ -n "$(ls -A /media 2>/dev/null)" ]; then
  echo "[$STAMP] archiving local media"
  tar -C /media -czf "$DIR/media.tar.gz" .
fi

echo "[$STAMP] encrypting"
for file in "$DIR"/db.dump "$DIR"/media.tar.gz; do
  [ -f "$file" ] || continue
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -in "$file" -out "$file.enc"
  rm -f "$file"
done
( cd "$DIR" && sha256sum ./*.enc > SHA256SUMS )

if [ -n "${RCLONE_CONFIG_OFFSITE_TYPE:-}" ] && [ -n "${BACKUP_OFFSITE_PATH:-}" ]; then
  echo "[$STAMP] uploading off-site to offsite:${BACKUP_OFFSITE_PATH}/$STAMP"
  rclone copy "$DIR" "offsite:${BACKUP_OFFSITE_PATH}/$STAMP" --s3-no-check-bucket
  rclone delete "offsite:${BACKUP_OFFSITE_PATH}" --min-age "${KEEP_REMOTE_DAYS}d" --s3-no-check-bucket || true
  # Intermediate (non-daily) restore points expire sooner. Names look like 2026-11-08_06-30; the daily one ends in $DAILY_SUFFIX.
  rclone delete "offsite:${BACKUP_OFFSITE_PATH}" --min-age "${KEEP_INTERMEDIATE_DAYS}d" --exclude "*${DAILY_SUFFIX}/**" --s3-no-check-bucket || true
  if [ -n "${MEDIA_MIRROR_SOURCE:-}" ]; then
    echo "[$STAMP] mirroring media bucket"
    rclone copy "media:${MEDIA_MIRROR_SOURCE}" "offsite:${BACKUP_OFFSITE_PATH}-media" --ignore-existing --s3-no-check-bucket || echo "media mirror failed"
  fi
else
  echo "WARNING: off-site upload is not configured; the only copy is on this server."
fi

find /backups -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_LOCAL_DAYS" -exec rm -rf {} +
# Locally the intermediate copies only matter for a day or two.
find /backups -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_INTERMEDIATE_DAYS" ! -name "*${DAILY_SUFFIX}" -exec rm -rf {} +
echo "$STAMP OK $(du -sh "$DIR" | cut -f1)" > /backups/last_status.txt
if [ -n "${BACKUP_PING_URL:-}" ]; then curl -fsS -m 10 "$BACKUP_PING_URL" > /dev/null || true; fi
echo "[$STAMP] backup complete"
