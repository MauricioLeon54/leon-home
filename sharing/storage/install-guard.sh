#!/bin/sh
# Install the LEÓN drive guard, freeze recovery and persistent log. Run as root from this folder:
#   sudo sh install-guard.sh
# Optional alerts need ntfy first (see guides/STORAGE.md, "Alerts"); without it the guard still
# protects the drive and the panel shows each problem.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "Run as root." >&2; exit 1; }
install -d -m 0755 /usr/local/lib/leon-storage /etc/systemd/journald.conf.d
install -m 0644 "$here/guard.py" /usr/local/lib/leon-storage/guard.py
install -m 0644 "$here/leon-storage-guard.service" /etc/systemd/system/leon-storage-guard.service
install -m 0644 "$here/90-leon-storage.sysctl.conf" /etc/sysctl.d/90-leon-storage.conf
install -m 0644 "$here/90-leon-journal.conf" /etc/systemd/journald.conf.d/90-leon-journal.conf
install -d -m 2755 -g systemd-journal /var/log/journal
/usr/lib/systemd/systemd-sysctl /etc/sysctl.d/90-leon-storage.conf
systemctl daemon-reload
systemctl restart systemd-journald
journalctl --flush  # move the current boot's log from /run to the new persistent store
systemctl enable --now leon-storage-guard.service
systemctl restart leon-storage-guard.service
echo "Guard active: $(systemctl is-active leon-storage-guard.service)"
