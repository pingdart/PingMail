#!/usr/bin/env bash
set -euo pipefail

# PingMail Native Backup & Restore (No Docker)

DATA_DIR="${PINGMAIL_DATA_DIR:-/var/lib/pingmail}"
CONF_DIR="${PINGMAIL_CONF_DIR:-/etc/pingmail}"
BACKUP_DIR="${PINGMAIL_BACKUP_DIR:-$DATA_DIR/backups}"
ACTION="${1:-backup}"

if [[ "$ACTION" == "--dry-run" ]]; then
  echo "[backup --dry-run] Would dump MySQL (or copy SQLite) and archive $DATA_DIR/{mail,attachments,drive,dkim,certs} + $CONF_DIR/pingmail.env to $BACKUP_DIR/pingmail-backup-<timestamp>.tar.gz (chmod 600)."
  exit 0
fi

if [[ -f "$CONF_DIR/pingmail.env" ]]; then
  set -a; source "$CONF_DIR/pingmail.env"; set +a
fi

if [[ "$ACTION" == "restore" ]]; then
  ARCHIVE="${2:-}"
  if [[ -z "$ARCHIVE" || ! -f "$ARCHIVE" ]]; then
    echo "Usage: sudo bash scripts/backup.sh restore /path/to/pingmail-backup.tar.gz" >&2
    exit 1
  fi
  TMP_RESTORE="$(mktemp -d)"
  tar -xzf "$ARCHIVE" -C "$TMP_RESTORE"
  if [[ -f "$TMP_RESTORE/db.sql" ]] && command -v mysql >/dev/null 2>&1; then
    mysql -h "${MYSQL_HOST:-127.0.0.1}" -P "${MYSQL_PORT:-3306}" -u "${MYSQL_USER:-pingdart}" -p"${MYSQL_PASSWORD:-}" "${MYSQL_DATABASE:-pingdart_mail}" < "$TMP_RESTORE/db.sql"
  fi
  if [[ -d "$TMP_RESTORE/data" ]]; then
    cp -a "$TMP_RESTORE/data/." "$DATA_DIR/"
    chown -R pingmail:pingmail "$DATA_DIR"
  fi
  rm -rf "$TMP_RESTORE"
  systemctl restart pingmail-engine pingmail-web || true
  echo "[restore] Restored from $ARCHIVE and restarted services."
  exit 0
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TMP_DIR="$(mktemp -d)"

if [[ "${DB_DRIVER:-auto}" != "sqlite" ]] && command -v mysqldump >/dev/null 2>&1 && [[ -n "${MYSQL_PASSWORD:-}" ]]; then
  mysqldump -h "${MYSQL_HOST:-127.0.0.1}" -P "${MYSQL_PORT:-3306}" -u "${MYSQL_USER:-pingdart}" -p"${MYSQL_PASSWORD}" --single-transaction "${MYSQL_DATABASE:-pingdart_mail}" > "$TMP_DIR/db.sql"
fi

mkdir -p "$TMP_DIR/data"
for sub in mail attachments drive dkim certs; do
  [[ -d "$DATA_DIR/$sub" ]] && cp -a "$DATA_DIR/$sub" "$TMP_DIR/data/"
done
[[ -f "$DATA_DIR/pingmail.sqlite" ]] && cp -a "$DATA_DIR/pingmail.sqlite" "$TMP_DIR/data/"
[[ -f "$CONF_DIR/pingmail.env" ]] && cp -a "$CONF_DIR/pingmail.env" "$TMP_DIR/pingmail.env"

OUT_FILE="$BACKUP_DIR/pingmail-backup-${STAMP}.tar.gz"
tar -czf "$OUT_FILE" -C "$TMP_DIR" .
chmod 600 "$OUT_FILE"
rm -rf "$TMP_DIR"
echo "[backup] Created $OUT_FILE"
