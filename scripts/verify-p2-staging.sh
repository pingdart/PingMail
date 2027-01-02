#!/usr/bin/env bash
set -euo pipefail

# PingMail P2 Linux Staging Acceptance Verification Script
# Run as root on an isolated Linux staging VPS (with console recovery access).

echo "=== 1. Systemd Helper Service Check ==="
systemctl daemon-reload
systemctl status pingmail-setup-helper --no-pager || true
stat -c '%a %U %G %n' /run/pingmail/setup-helper.sock

echo "=== 2. Environment File Permissions & Service-User Readability ==="
stat -c '%a %U %G %n' /etc/mailforge/mailforge.env /etc/pingmail/web.env
if id -u mailforge >/dev/null 2>&1; then
  su -s /bin/sh mailforge -c 'test -r /etc/mailforge/mailforge.env && test -r /etc/pingmail/web.env'
  echo "PASS: mailforge user can read both 0600 env files"
fi

echo "=== 3. Service & Port Checks ==="
for svc in mysql mariadb redis-server redis clamav-daemon caddy mailforge-engine pingmail-web; do
  if systemctl list-unit-files | grep -q "^${svc}\.service"; then
    echo "$svc: $(systemctl is-active "$svc" || true)"
  fi
done
ss -tuln | grep -E ':(22|80|443|25|465|587|143|993|110|995|3000|8000)\b' || true

echo "=== 4. Secret Redaction Check in Audit Log & Journal ==="
if [ -f /var/log/pingmail/setup-helper-audit.jsonl ]; then
  tail -n 20 /var/log/pingmail/setup-helper-audit.jsonl
fi
journalctl -u pingmail-setup-helper -n 30 --no-pager || true

echo "=== 5. MailForge Health & Second Bootstrap Rejection (Expect 409) ==="
curl -fsS http://127.0.0.1:8000/health && echo ""
STATUS_CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:3000/api/v1/setup \
  -H 'Content-Type: application/json' \
  -d '{"admin_email":"second@example.com","admin_password":"AnotherPassword123!","primary_domain":"example.com"}')
echo "Second bootstrap HTTP status: $STATUS_CODE (expected 409)"
