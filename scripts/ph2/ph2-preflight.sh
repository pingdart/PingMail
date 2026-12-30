#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DOMAIN="${1:-${PINGDART_DOMAIN:-pingdart.com}}"
REPORT_DIR="${SCRIPT_DIR}/reports"
mkdir -p "$REPORT_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
REPORT_FILE="${REPORT_DIR}/ph2.1-preflight-${STAMP}.txt"

# shellcheck disable=SC1091
source "${SCRIPT_DIR}/detect-os.sh"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/check-docker.sh"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/check-firewall.sh"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/check-network.sh"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/check-dns.sh"

detect_os
check_docker
check_firewall
check_network
check_dns "$TARGET_DOMAIN"

OVERALL="READY"
for status in "$DOCKER_STATUS" "$COMPOSE_STATUS" "$PORTS_STATUS" "$SMTP_OUTBOUND_STATUS" "$DNS_STATUS"; do
  if [[ "$status" == FAIL* ]]; then
    OVERALL="NEEDS ATTENTION"
    break
  fi
done

{
  echo "PingDart Mail - PH2.1 Preflight (Read-Only)"
  echo "Generated (UTC)        : $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo ""
  echo "Operating System       : ${OS_NAME}"
  echo "Package Manager        : ${PKG_MANAGER}"
  echo "Architecture           : ${ARCH}"
  echo "CPU                    : ${CPU_COUNT} vCPU"
  echo "Memory                 : ${RAM_HUMAN}"
  echo "Disk                   : ${DISK_HUMAN}"
  echo ""
  echo "DNS Resolution (${DNS_TARGET_DOMAIN}) : ${DNS_STATUS}"
  if [[ -n "${DNS_DETAIL}" ]]; then
    echo "DNS Details            : ${DNS_DETAIL}"
  fi
  echo "SMTP Outbound (25)     : ${SMTP_OUTBOUND_STATUS}"
  echo "Firewall Detection     : ${FIREWALL_TOOL} — ${FIREWALL_STATUS}"
  echo "Docker                 : ${DOCKER_STATUS} (${DOCKER_VERSION})"
  echo "Docker Compose         : ${COMPOSE_STATUS} (${COMPOSE_VERSION})"
  echo "Required Ports         : ${PORTS_STATUS}"
  echo ""
  echo "Overall Result         : ${OVERALL}"
  echo ""
  echo "Report                 : ${REPORT_FILE}"
} | tee "$REPORT_FILE"
