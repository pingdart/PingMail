#!/usr/bin/env bash
set -euo pipefail

VPS_HOST="${PINGMAIL_VPS_HOST:-root@77.216.237.209}"
LOCAL_PORT="${PINGMAIL_TUNNEL_PORT:-18081}"
REMOTE_PORT="${PINGMAIL_ENGINE_PORT:-8081}"
ACTION="${1:-start}"

is_tunnel_up() {
  lsof -iTCP:"${LOCAL_PORT}" -sTCP:LISTEN -n -P >/dev/null 2>&1
}

check_health() {
  curl -fsS --max-time 3 "http://127.0.0.1:${LOCAL_PORT}/internal/health"
}

case "${ACTION}" in
  start)
    if is_tunnel_up; then
      echo "SSH tunnel already listening on 127.0.0.1:${LOCAL_PORT}."
    else
      echo "Starting SSH tunnel 127.0.0.1:${LOCAL_PORT} -> ${VPS_HOST} (127.0.0.1:${REMOTE_PORT})..."
      ssh -f -N \
        -o ExitOnForwardFailure=yes \
        -o ServerAliveInterval=30 \
        -o ServerAliveCountMax=3 \
        -L "127.0.0.1:${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT}" \
        "${VPS_HOST}"
    fi
    echo -n "Health check: "
    check_health
    echo ""
    ;;
  status)
    if is_tunnel_up; then
      echo "Tunnel listening on 127.0.0.1:${LOCAL_PORT}"
      check_health
      echo ""
    else
      echo "Tunnel is NOT running on 127.0.0.1:${LOCAL_PORT}"
      exit 1
    fi
    ;;
  stop)
    pkill -f "ssh.*127.0.0.1:${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT}" || true
    echo "Stopped SSH tunnel on 127.0.0.1:${LOCAL_PORT}."
    ;;
  *)
    echo "Usage: $0 [start|status|stop]"
    exit 1
    ;;
esac
