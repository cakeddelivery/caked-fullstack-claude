#!/bin/sh
# archive_command for PostgreSQL: wal-archive.sh %p %f
# Copies a finished WAL segment (gzip, deterministic) into the spool volume. Postgres only treats the segment as archived when this
# exits 0, so the file is written under a temporary name, flushed to disk and renamed. Uploading to R2 happens in the "wal" container,
# which means a slow or broken network never blocks the database.
set -eu
src="$1"; name="$2"
dir="${WAL_SPOOL_DIR:-/wal-spool}"
[ -d "$dir" ] && [ -w "$dir" ] || { echo "wal-archive: spool $dir is missing or not writable" >&2; exit 1; }
dest="$dir/$name.gz"
if [ -f "$dest" ]; then
  # Already queued (Postgres retries after a failed call): fine if identical, never overwrite different content.
  if gzip -1 -n -c < "$src" | cmp -s - "$dest"; then exit 0; fi
  echo "wal-archive: $name is already in the spool with different content" >&2
  exit 1
fi
tmp="$dir/.$name.tmp"
gzip -1 -n -c < "$src" > "$tmp"
sync
mv "$tmp" "$dest"
sync
