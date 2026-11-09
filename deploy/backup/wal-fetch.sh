#!/bin/sh
# restore_command for PostgreSQL point-in-time recovery: wal-fetch.sh %f %p
# Downloads one archived WAL segment (or timeline history file), decrypts and decompresses it to the path Postgres asks for.
# Exit 1 = "this file is not in the archive" (normal at the end of the archive). A network/decrypt error must NOT look like that,
# or recovery would stop early and silently produce an older database: after retries the script kills itself with SIGKILL, which
# Postgres treats as a fatal restore_command failure.
set -u
name="$1"; dest="$2"
: "${BACKUP_PASSPHRASE:?}"
path="${WAL_OFFSITE_PATH:-${BACKUP_OFFSITE_PATH:-}-wal}"
path=$(echo "$path" | sed 's#^/*##;s#/*$##')
remote="offsite:$path/segments/$name.gz.enc"
tmp="${dest}.fetch.$$"
attempt=0
while [ "$attempt" -lt 6 ]; do
  attempt=$((attempt + 1))
  rclone copyto "$remote" "$tmp.enc" --s3-no-check-bucket --retries 1 --low-level-retries 2 > /dev/null 2>&1; code=$?
  # S3-compatible storage (R2) can answer "no such object" with exit 0 and no file at all (rclone copies an empty "directory"):
  # no file means the archive does not have it, which is normal for timeline history files and at the end of the archive.
  if [ "$code" -eq 0 ] && [ ! -f "$tmp.enc" ]; then exit 1; fi
  if [ "$code" -eq 0 ]; then
    if openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$tmp.enc" | gunzip -c > "$tmp"; then
      rm -f "$tmp.enc"; mv "$tmp" "$dest"; exit 0
    fi
    rm -f "$tmp" "$tmp.enc"
    echo "wal-fetch: could not decrypt $name (wrong BACKUP_PASSPHRASE or damaged file)" >&2
    kill -KILL $$
  fi
  rm -f "$tmp.enc"
  if [ "$code" -eq 3 ] || [ "$code" -eq 4 ]; then exit 1; fi   # rclone: directory/file not found
  echo "wal-fetch: $name attempt $attempt failed (rclone exit $code)" >&2
  sleep 5
done
echo "wal-fetch: giving up on $name; aborting recovery instead of ending it early" >&2
kill -KILL $$
