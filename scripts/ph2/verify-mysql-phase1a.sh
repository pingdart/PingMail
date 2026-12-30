#!/usr/bin/env bash
set -euo pipefail

# PingMail Workspace Phase 1A — Isolated MySQL 8 Migration & Acceptance Script
# Run on a Linux staging host with Docker and MySQL client available.

CONTAINER_NAME="pingmail-mysql-phase1a-test"
MYSQL_ROOT_PASS="phase1a_test_root_pass"
MYSQL_PORT="33079"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIGRATIONS_DIR="$ROOT_DIR/db/migrations"

cleanup() {
  docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "=== PingMail Phase 1A MySQL 8 Verification ==="
docker run -d --rm \
  --name "$CONTAINER_NAME" \
  -e MYSQL_ROOT_PASSWORD="$MYSQL_ROOT_PASS" \
  -e MYSQL_DATABASE="pingmail_fresh" \
  -p "127.0.0.1:${MYSQL_PORT}:3306" \
  mysql:8.0 >/dev/null

echo "Waiting for MySQL 8..."
for i in $(seq 1 30); do
  if docker exec "$CONTAINER_NAME" mysqladmin ping -h 127.0.0.1 -uroot -p"$MYSQL_ROOT_PASS" --silent >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "[1/2] Fresh install: applying 0001..0009 to pingmail_fresh"
for f in "$MIGRATIONS_DIR"/*.sql; do
  echo "  -> $(basename "$f")"
  docker exec -i "$CONTAINER_NAME" mysql -uroot -p"$MYSQL_ROOT_PASS" pingmail_fresh < "$f"
done

echo "[2/2] Upgrade path: applying 0001..0008 then 0009 to pingmail_upgrade"
docker exec "$CONTAINER_NAME" mysql -uroot -p"$MYSQL_ROOT_PASS" -e "CREATE DATABASE pingmail_upgrade;"
for f in "$MIGRATIONS_DIR"/000[1-8]_*.sql; do
  echo "  -> $(basename "$f")"
  docker exec -i "$CONTAINER_NAME" mysql -uroot -p"$MYSQL_ROOT_PASS" pingmail_upgrade < "$f"
done
echo "  -> Upgrading with 0009_workspace_phase1.sql"
docker exec -i "$CONTAINER_NAME" mysql -uroot -p"$MYSQL_ROOT_PASS" pingmail_upgrade < "$MIGRATIONS_DIR/0009_workspace_phase1.sql"

docker exec "$CONTAINER_NAME" mysql -uroot -p"$MYSQL_ROOT_PASS" -e "
  SELECT COUNT(*) AS tables_in_fresh FROM information_schema.tables WHERE table_schema = 'pingmail_fresh';
  SELECT COUNT(*) AS tables_in_upgrade FROM information_schema.tables WHERE table_schema = 'pingmail_upgrade';
"

echo "PASS: MySQL 8 fresh and 0008 -> 0009 upgrade verified."
