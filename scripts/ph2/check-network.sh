#!/usr/bin/env bash
set -euo pipefail

check_network() {
  REQUIRED_PORTS=(25 80 443 465 587 110 143 993 995)
  PORTS_STATUS="PASS"
  BUSY_PORTS=""

  if command -v ss >/dev/null 2>&1; then
    local listening
    listening="$(ss -tuln 2>/dev/null || true)"
    for p in "${REQUIRED_PORTS[@]}"; do
      if echo "$listening" | grep -qE "[:.]${p}[[:space:]]"; then
        BUSY_PORTS="${BUSY_PORTS} ${p}"
      fi
    done
    if [[ -n "$BUSY_PORTS" ]]; then
      PORTS_STATUS="FAIL (ports in use:${BUSY_PORTS})"
    fi
  else
    PORTS_STATUS="WARN (ss not available)"
  fi

  SMTP_OUTBOUND_STATUS="FAIL (port 25 outbound blocked or unreachable)"
  if timeout 4 bash -c '</dev/tcp/gmail-smtp-in.l.google.com/25' >/dev/null 2>&1; then
    SMTP_OUTBOUND_STATUS="PASS"
  fi

  export PORTS_STATUS BUSY_PORTS SMTP_OUTBOUND_STATUS
}
