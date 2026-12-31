#!/usr/bin/env bash
set -euo pipefail

# PingMail Native Uninstall (Preserves /var/lib/pingmail & /etc/pingmail unless --purge)

PURGE=false
[[ "${1:-}" == "--purge" ]] && PURGE=true

INSTALL_ROOT="${PINGMAIL_INSTALL_DIR:-/opt/pingmail}"
DATA_DIR="${PINGMAIL_DATA_DIR:-/var/lib/pingmail}"
CONF_DIR="${PINGMAIL_CONF_DIR:-/etc/pingmail}"

echo "[uninstall] Stopping and disabling PingMail systemd services..."
systemctl disable --now pingmail-web pingmail-engine 2>/dev/null || true
rm -f /etc/systemd/system/pingmail-web.service /etc/systemd/system/pingmail-engine.service
systemctl daemon-reload 2>/dev/null || true

if [[ "$PURGE" == "true" ]]; then
  read -r -p "WARNING: --purge will DELETE $INSTALL_ROOT, $DATA_DIR, and $CONF_DIR. Type DELETE to confirm: " confirm
  if [[ "$confirm" == "DELETE" ]]; then
    rm -rf "$INSTALL_ROOT" "$DATA_DIR" "$CONF_DIR"
    userdel pingmail 2>/dev/null || true
    echo "[uninstall] All PingMail binaries, data, and config purged."
  else
    echo "[uninstall] Purge cancelled; data preserved."
  fi
else
  echo "[uninstall] Services stopped. Data ($DATA_DIR) and config ($CONF_DIR) preserved (pass --purge to delete)."
fi
