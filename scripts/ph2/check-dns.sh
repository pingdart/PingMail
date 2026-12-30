#!/usr/bin/env bash
set -euo pipefail

check_dns() {
  local domain="${1:-pingdart.com}"
  DNS_TARGET_DOMAIN="$domain"
  DNS_STATUS="FAIL"
  DNS_DETAIL=""

  local lookup_cmd=""
  if command -v dig >/dev/null 2>&1; then
    lookup_cmd="dig"
  elif command -v host >/dev/null 2>&1; then
    lookup_cmd="host"
  fi

  if [[ -z "$lookup_cmd" ]]; then
    DNS_STATUS="WARN (dig/host not installed)"
    export DNS_TARGET_DOMAIN DNS_STATUS DNS_DETAIL
    return
  fi

  local a_out mx_out
  if [[ "$lookup_cmd" == "dig" ]]; then
    a_out="$(dig +short A "$domain" 2>/dev/null | head -n 2 | tr '\n' ' ')"
    mx_out="$(dig +short MX "$domain" 2>/dev/null | head -n 2 | tr '\n' ' ')"
  else
    a_out="$(host -t A "$domain" 2>/dev/null | head -n 2 | tr '\n' ' ')"
    mx_out="$(host -t MX "$domain" 2>/dev/null | head -n 2 | tr '\n' ' ')"
  fi

  if [[ -n "$a_out" || -n "$mx_out" ]]; then
    DNS_STATUS="PASS"
    DNS_DETAIL="A=[${a_out:-none}] MX=[${mx_out:-none}]"
  else
    DNS_STATUS="FAIL (no A/MX records resolved for ${domain})"
  fi

  export DNS_TARGET_DOMAIN DNS_STATUS DNS_DETAIL
}
