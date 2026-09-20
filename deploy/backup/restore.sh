#!/bin/sh
# Restore a database backup:
#   docker compose -f docker-compose.prod.yml --env-file .env.production run --rm --entrypoint restore.sh backup /backups/2026-09-21_02-30/db.dump.enc [target_db]
# Restoring into a scratch database (default cak_ed_restore) is safe; pass "cak_ed" only when replacing the live database.
set -eu
FILE="${1:?path to db.dump.enc}"
TARGET="${2:-cak_ed_restore}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required}"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$FILE" -out /tmp/restore.dump
createdb "$TARGET" 2>/dev/null || echo "database $TARGET already exists (restoring over it)"
pg_restore --no-owner --clean --if-exists -d "$TARGET" /tmp/restore.dump
rm -f /tmp/restore.dump
for table in users drivers orders invoices driver_balance_entries; do
  printf '%s: ' "$table"; psql -d "$TARGET" -tAc "select count(*) from $table"
done
echo "restored into $TARGET"
