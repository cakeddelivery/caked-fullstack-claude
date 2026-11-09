# PostgreSQL 16 with continuous WAL archiving: every finished WAL segment is compressed into a spool volume (wal-archive.sh);
# the "wal" container (deploy/backup/wal-agent.sh) encrypts it and ships it to R2. Same data directory format as the stock image,
# so switching to this image keeps the existing pgdata volume.
FROM postgres:16-alpine
COPY wal-archive.sh /usr/local/bin/wal-archive.sh
COPY pg_hba.conf /etc/postgresql/pg_hba.conf
RUN chmod 755 /usr/local/bin/wal-archive.sh \
 && mkdir -p /wal-spool && chown postgres:postgres /wal-spool && chmod 700 /wal-spool \
 && chmod 644 /etc/postgresql/pg_hba.conf
