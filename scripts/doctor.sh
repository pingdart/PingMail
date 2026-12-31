#!/usr/bin/env bash
set -euo pipefail

# PingMail Native Doctor / Status Diagnostics (No Docker)

CONF_FILE="${PINGMAIL_CONF_DIR:-/etc/pingmail}/pingmail.env"
DATA_DIR="${PINGMAIL_DATA_DIR:-/var/lib/pingmail}"
[[ -f "$CONF_FILE" ]] && { set -a; source "$CONF_FILE"; set +a; }
HOST="${MAIL_HOSTNAME:-mail.example.com}"

echo "=== PingMail Native Doctor / Status ==="
echo "Hostname: $HOST"
echo ""

echo "--- 1. Systemd Services ---"
if command -v systemctl >/dev/null 2>&1; then
  for svc in pingmail-web pingmail-engine caddy redis-server mysql; do
    st="$(systemctl is-active "$svc" 2>/dev/null || echo 'inactive')"
    echo "  $svc: $st"
  done
else
  echo "  systemctl not present on $(uname -s)."
fi

echo ""
echo "--- 2. Listening Ports ---"
for p in 80 443 25 465 587 143 993 110 995 8080 3000; do
  if (command -v ss >/dev/null 2>&1 && ss -tuln | grep -qE ":${p}\b") || \
     (command -v lsof >/dev/null 2>&1 && lsof -iTCP:"$p" -sTCP:LISTEN -n -P >/dev/null 2>&1); then
    echo "  [OK] Port $p listening"
  else
    echo "  [--] Port $p not listening"
  fi
done

echo ""
echo "--- 3. DNS & PTR ---"
if command -v dig >/dev/null 2>&1; then
  A_REC=$(dig +time=2 +tries=1 +short A "$HOST" | head -n1 || true)
  echo "  A ($HOST): ${A_REC:-MISSING}"
  DOMAIN="${HOST#mail.}"
  echo "  MX ($DOMAIN): $(dig +time=2 +tries=1 +short MX "$DOMAIN" | tr '\n' ' ' || true)"
  echo "  SPF ($DOMAIN): $(dig +time=2 +tries=1 +short TXT "$DOMAIN" | grep -i spf || echo 'MISSING')"
  echo "  DMARC (_dmarc.$DOMAIN): $(dig +time=2 +tries=1 +short TXT "_dmarc.$DOMAIN" || echo 'MISSING')"
  if [[ -n "$A_REC" ]]; then
    echo "  PTR ($A_REC): $(dig +time=2 +tries=1 +short -x "$A_REC" || echo 'MISSING (set at VPS provider)')"
  fi
else
  echo "  dig not installed; skipping DNS checks."
fi

echo ""
echo "--- 4. TLS Certificate Expiry ---"
if command -v openssl >/dev/null 2>&1 && echo | openssl s_client -servername "$HOST" -connect "127.0.0.1:443" 2>/dev/null | openssl x509 -noout -dates 2>/dev/null; then
  :
else
  echo "  No TLS cert served on 127.0.0.1:443 yet."
fi

echo ""
echo "--- 5. Rust Engine, Web Health & Disk ---"
echo "  Engine (:8080): $(curl -sf --max-time 2 http://127.0.0.1:8080/internal/health || echo 'unreachable')"
echo "  Web    (:3000): $(curl -sf --max-time 2 http://127.0.0.1:3000/api/v1/server/health || echo 'unreachable')"
df -h "${DATA_DIR:-/}" 2>/dev/null | awk 'NR==2{print "  Disk free:", $4, "of", $2, "(" $5 " used)"}'
