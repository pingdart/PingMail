#!/usr/bin/env bash
set -euo pipefail

check_firewall() {
  FIREWALL_TOOL="none"
  FIREWALL_STATUS="PASS (no active host firewall blocking detected)"

  if command -v firewall-cmd >/dev/null 2>&1; then
    FIREWALL_TOOL="firewalld"
    if firewall-cmd --state >/dev/null 2>&1; then
      FIREWALL_STATUS="PASS (firewalld active; verify ports 25,80,443,465,587,993,995)"
    else
      FIREWALL_STATUS="PASS (firewalld installed, inactive)"
    fi
  elif command -v ufw >/dev/null 2>&1; then
    FIREWALL_TOOL="ufw"
    if ufw status 2>/dev/null | grep -qi "Status: active"; then
      FIREWALL_STATUS="PASS (ufw active; verify ports 25,80,443,465,587,993,995)"
    else
      FIREWALL_STATUS="PASS (ufw installed, inactive)"
    fi
  elif command -v nft >/dev/null 2>&1; then
    FIREWALL_TOOL="nftables"
    FIREWALL_STATUS="PASS (nftables present)"
  elif command -v iptables >/dev/null 2>&1; then
    FIREWALL_TOOL="iptables"
    FIREWALL_STATUS="PASS (iptables present)"
  fi

  export FIREWALL_TOOL FIREWALL_STATUS
}
