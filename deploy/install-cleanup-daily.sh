#!/bin/sh
# Install the daily 00:00 WIB cleanup as a systemd timer. Run once on the VPS from the repo root: sudo sh deploy/install-cleanup-daily.sh
set -eu
install -m 755 "$(dirname "$0")/cleanup-docker-daily.sh" /usr/local/bin/cak-ed-cleanup-daily
cat > /etc/systemd/system/cak-ed-cleanup.service <<'U'
[Unit]
Description=Cak Ed daily Docker cleanup
[Service]
Type=oneshot
ExecStart=/usr/local/bin/cak-ed-cleanup-daily
U
cat > /etc/systemd/system/cak-ed-cleanup.timer <<'U'
[Unit]
Description=Cak Ed daily Docker cleanup 00:00 WIB
[Timer]
OnCalendar=*-*-* 00:00:00 Asia/Jakarta
Persistent=true
[Install]
WantedBy=timers.target
U
systemctl daemon-reload
systemctl enable --now cak-ed-cleanup.timer
systemctl list-timers cak-ed-cleanup.timer --no-pager
