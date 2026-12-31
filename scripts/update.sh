#!/usr/bin/env bash
set -euo pipefail

# PingMail Native Update & Automatic Rollback (No Docker)
# Usage: sudo bash scripts/update.sh /path/to/pingmail-<version>-linux-x64.tar.gz

DRY_RUN=false
TARBALL="${1:-}"
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=true
  TARBALL="${2:-/tmp/pingmail-next.tar.gz}"
fi

INSTALL_ROOT="${PINGMAIL_INSTALL_DIR:-/opt/pingmail}"
CONF_FILE="${PINGMAIL_CONF_DIR:-/etc/pingmail}/pingmail.env"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[update --dry-run] Would verify tarball SHA-256, run backup.sh, extract to $INSTALL_ROOT/releases/<version>, swap $INSTALL_ROOT/current symlink, restart systemd units pingmail-engine & pingmail-web, and rollback symlink on health failure."
  exit 0
fi

if [[ -z "$TARBALL" || ! -f "$TARBALL" ]]; then
  echo "Usage: sudo bash scripts/update.sh /path/to/pingmail-<version>.tar.gz" >&2
  exit 1
fi

if [[ -f "${TARBALL}.sha256" ]]; then
  echo "[update] Verifying tarball checksum..."
  (cd "$(dirname "$TARBALL")" && sha256sum -c "$(basename "${TARBALL}.sha256")")
fi

echo "[update] Step 1: Backing up database, mail, Drive, and config..."
bash "$SCRIPT_DIR/backup.sh"

PREV_TARGET="$(readlink -f "$INSTALL_ROOT/current" || true)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NEW_DIR="$INSTALL_ROOT/releases/rel-${STAMP}"
mkdir -p "$NEW_DIR"
tar -xzf "$TARBALL" -C "$NEW_DIR"
chown -R pingmail:pingmail "$NEW_DIR"
if [[ -f "$NEW_DIR/bin/pingdart-mail-engine" ]]; then
  chmod 755 "$NEW_DIR/bin/pingdart-mail-engine"
  setcap 'cap_net_bind_service=+ep' "$NEW_DIR/bin/pingdart-mail-engine" || true
fi

echo "[update] Step 2: Swapping $INSTALL_ROOT/current -> $NEW_DIR"
ln -sfn "$NEW_DIR" "$INSTALL_ROOT/current"

echo "[update] Step 3: Restarting systemd services..."
systemctl restart pingmail-engine pingmail-web

echo "[update] Step 4: Health verification..."
HEALTHY=false
for i in $(seq 1 15); do
  if curl -sf http://127.0.0.1:8080/internal/health >/dev/null && curl -sf http://127.0.0.1:3000/api/v1/server/health >/dev/null; then
    HEALTHY=true
    break
  fi
  sleep 2
done

if [[ "$HEALTHY" != "true" ]]; then
  echo "[update] ERROR: Health check failed! Rolling back to $PREV_TARGET..." >&2
  if [[ -n "$PREV_TARGET" && -d "$PREV_TARGET" ]]; then
    ln -sfn "$PREV_TARGET" "$INSTALL_ROOT/current"
    systemctl restart pingmail-engine pingmail-web || true
  fi
  exit 1
fi

echo "[update] Update succeeded and services are healthy ($NEW_DIR)."
