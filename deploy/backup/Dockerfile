FROM postgres:16-alpine
RUN apk add --no-cache rclone openssl tzdata curl tar gzip
COPY backup.sh restore.sh entrypoint.sh wal-agent.sh wal-fetch.sh pitr-restore.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh /usr/local/bin/entrypoint.sh /usr/local/bin/wal-agent.sh /usr/local/bin/wal-fetch.sh /usr/local/bin/pitr-restore.sh
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
