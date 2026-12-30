#!/usr/bin/env bash
set -euo pipefail

detect_os() {
  OS_NAME="Unknown"
  OS_ID="unknown"
  OS_VERSION="unknown"
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    OS_NAME="${PRETTY_NAME:-${NAME:-Unknown}}"
    OS_ID="${ID:-unknown}"
    OS_VERSION="${VERSION_ID:-unknown}"
  elif command -v uname >/dev/null 2>&1; then
    OS_NAME="$(uname -s) $(uname -r)"
  fi

  ARCH="$(uname -m 2>/dev/null || echo unknown)"
  CPU_COUNT="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo unknown)"

  if [[ -r /proc/meminfo ]]; then
    local mem_kb
    mem_kb="$(awk '/MemTotal/ {print $2}' /proc/meminfo)"
    RAM_HUMAN="$(( (mem_kb + 1048575) / 1048576 )) GB"
  else
    RAM_HUMAN="unknown"
  fi

  DISK_HUMAN="$(df -BG / 2>/dev/null | awk 'NR==2 {print $4 " free / " $2 " total"}' || df -h / | awk 'NR==2 {print $4 " free / " $2 " total"}')"

  PKG_MANAGER="none"
  for pm in apt-get dnf yum; do
    if command -v "$pm" >/dev/null 2>&1; then
      PKG_MANAGER="$pm"
      break
    fi
  done

  export OS_NAME OS_ID OS_VERSION ARCH CPU_COUNT RAM_HUMAN DISK_HUMAN PKG_MANAGER
}
