#!/bin/sh
# Pasang sekali di VPS (user ubuntu): memasang uji pulih cadangan otomatis tiap Minggu 05:00 WIB, lalu langsung mencobanya sekali.
# Dibuat dari deploy/backup/restore-drill.sh; jika skrip itu berubah, buat ulang berkas ini.
set -eu
APP_DIR="${APP_DIR:-/home/ubuntu/cak-ed}"
cat > "$HOME/restore-drill.sh" <<'DRILL_EOF'
#!/bin/sh
# Restore drill: proves the newest OFF-SITE backup can really be downloaded, verified, decrypted and restored.
# Restores into a throw-away database (cak_ed_drill) and never touches the live one (live is only read for row counts
# and for the Owner's WhatsApp number). Exit code 0 = backup is usable. Sends a WhatsApp (Fonnte) to every active Owner:
# always on failure, and a short "OK" on success unless DRILL_NOTIFY_OK=false.
# Runs inside the existing backup image, no rebuild needed (from /home/ubuntu/cak-ed):
#   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm -T --no-deps \
#     -v "$HOME/restore-drill.sh:/drill.sh:ro" --entrypoint sh backup /drill.sh
set -eu
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required}"
: "${BACKUP_OFFSITE_PATH:?BACKUP_OFFSITE_PATH is required}"
MAX_AGE_DAYS="${DRILL_MAX_AGE_DAYS:-2}"
WORK=/tmp/drill
DRILL_DB=cak_ed_drill
STAMP_NOW=$(date +%Y-%m-%d_%H-%M)
STEP="start"
REPORT=""
rm -rf "$WORK"; mkdir -p "$WORK"

notify() {
  [ -n "${FONNTE_TOKEN:-}" ] || return 0
  phones="${DRILL_ALERT_PHONE:-}"
  if [ -z "$phones" ]; then
    phones=$(psql -d "$PGDATABASE" -tAc "select u.whatsapp_number from users u join user_roles ur on ur.user_id = u.id and ur.deleted_at is null join roles r on r.id = ur.role_id where r.code = 'OWNER' and u.deleted_at is null and u.status = 'ACTIVE'" 2>/dev/null || true)
  fi
  for phone in $phones; do
    curl -fsS -m 20 -H "Authorization: $FONNTE_TOKEN" --data-urlencode "target=$phone" --data-urlencode "message=$1" --data-urlencode "countryCode=62" https://api.fonnte.com/send >/dev/null 2>&1 || echo "WhatsApp notice to $phone failed"
  done
}

cleanup() {
  status=$?
  psql -d postgres -qc "drop database if exists $DRILL_DB" >/dev/null 2>&1 || true
  rm -rf "$WORK"
  if [ "$status" -ne 0 ]; then
    echo "$STAMP_NOW FAILED at step: $STEP" > /backups/last_drill.txt 2>/dev/null || true
    if [ -n "${BACKUP_DRILL_PING_URL:-}" ]; then curl -fsS -m 10 "${BACKUP_DRILL_PING_URL}/fail" >/dev/null 2>&1 || true; fi
    echo "RESTORE DRILL FAILED"
    notify "Uji pulih cadangan database GAGAL ($STAMP_NOW). Langkah yang gagal: $STEP. Cadangan malam ini mungkin tidak bisa dipakai, segera hubungi Claude di aplikasi."
  fi
}
trap cleanup EXIT
fail() { echo "$1"; exit 1; }

STEP="list off-site backups"
latest=$(rclone lsf "offsite:${BACKUP_OFFSITE_PATH}" --dirs-only --s3-no-check-bucket | sed 's#/$##' | sort | tail -1)
[ -n "$latest" ] || fail "no off-site backup found under ${BACKUP_OFFSITE_PATH}"
echo "newest off-site backup: $latest"

STEP="backup freshness (newest is $latest, limit ${MAX_AGE_DAYS} days)"
# Folder name is YYYY-MM-DD_HH-MM: refuse a stale backup (nightly job silently stopped).
backup_day=$(echo "$latest" | cut -d_ -f1)
cutoff=$(date -d "@$(( $(date +%s) - MAX_AGE_DAYS * 86400 ))" +%Y-%m-%d)
if [ "$backup_day" \< "$cutoff" ]; then fail "newest backup $latest is older than $MAX_AGE_DAYS days"; fi

STEP="download backup"
rclone copy "offsite:${BACKUP_OFFSITE_PATH}/$latest" "$WORK" --s3-no-check-bucket
STEP="checksum (SHA256SUMS)"
( cd "$WORK" && sha256sum -c SHA256SUMS )
STEP="decrypt database dump (wrong BACKUP_PASSPHRASE?)"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$WORK/db.dump.enc" -out "$WORK/db.dump"
STEP="read dump contents"
pg_restore -l "$WORK/db.dump" | grep -q " TABLE public users " || fail "dump has no application tables"
if [ -f "$WORK/media.tar.gz.enc" ]; then
  STEP="decrypt media archive"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$WORK/media.tar.gz.enc" | tar -tz >/dev/null
  echo "media archive readable"
fi

STEP="restore into throw-away database $DRILL_DB"
psql -d postgres -qc "drop database if exists $DRILL_DB"
createdb "$DRILL_DB"
pg_restore --no-owner --exit-on-error -d "$DRILL_DB" "$WORK/db.dump"
STEP="compare row counts"
for table in users drivers orders invoices driver_balance_entries; do
  restored=$(psql -d "$DRILL_DB" -tAc "select count(*) from $table")
  live=$(psql -d "$PGDATABASE" -tAc "select count(*) from $table")
  echo "$table: restored=$restored live=$live"
  REPORT="$REPORT $table=$restored"
  # Backup is up to a day old, so restored may be lower than live, never absurdly so for users.
done
users=$(psql -d "$DRILL_DB" -tAc "select count(*) from users")
[ "$users" -ge 1 ] || fail "restored database has no users"

echo "$STAMP_NOW OK $latest$REPORT" > /backups/last_drill.txt
if [ -n "${BACKUP_DRILL_PING_URL:-}" ]; then curl -fsS -m 10 "$BACKUP_DRILL_PING_URL" >/dev/null || true; fi
echo "RESTORE DRILL OK"
if [ "${DRILL_NOTIFY_OK:-true}" = "true" ]; then
  notify "Uji pulih cadangan database BERHASIL ($STAMP_NOW). Cadangan $latest terunduh dari off-site, terdekripsi, dan bisa dipulihkan:$REPORT."
fi
DRILL_EOF
chmod 644 "$HOME/restore-drill.sh"
cat > "$HOME/restore-drill-run.sh" <<RUN_EOF
#!/bin/sh
# Menjalankan uji pulih di dalam image backup yang sudah ada (tanpa build, tanpa menjalankan migrate).
cd "$APP_DIR"
echo "=== \$(date -Iseconds) uji pulih dimulai"
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm -T --no-deps \\
  -v "$HOME/restore-drill.sh:/drill.sh:ro" --entrypoint sh backup /drill.sh
RUN_EOF
chmod 755 "$HOME/restore-drill-run.sh"
# Cron: Minggu 05:00 WIB (CRON_TZ dipakai agar tidak bergantung zona waktu server). Entri lama dibuang dulu agar tidak dobel.
( crontab -l 2>/dev/null | awk '/^# restore-drill-otomatis$/ {skip=3} skip>0 {skip--; next} {print}' || true
  echo '# restore-drill-otomatis'
  echo 'CRON_TZ=Asia/Jakarta'
  echo "0 5 * * 0 $HOME/restore-drill-run.sh >> $HOME/restore-drill.log 2>&1" ) | crontab -
echo "Terpasang. Jadwal: tiap Minggu 05:00 WIB. Mencoba sekarang..."
"$HOME/restore-drill-run.sh" 2>&1 | tee -a "$HOME/restore-drill.log"
echo "Selesai. Hasil terakhir: docker compose --env-file .env.production -f docker-compose.prod.yml run --rm -T --no-deps --entrypoint cat backup /backups/last_drill.txt"
