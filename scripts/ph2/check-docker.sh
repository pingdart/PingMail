#!/usr/bin/env bash
set -euo pipefail

check_docker() {
  DOCKER_STATUS="FAIL"
  DOCKER_VERSION="not installed"
  COMPOSE_STATUS="FAIL"
  COMPOSE_VERSION="not installed"

  if command -v docker >/dev/null 2>&1; then
    DOCKER_VERSION="$(docker --version 2>/dev/null || echo installed)"
    if docker info >/dev/null 2>&1; then
      DOCKER_STATUS="PASS"
    else
      DOCKER_STATUS="FAIL (daemon not running or permission denied)"
    fi

    if docker compose version >/dev/null 2>&1; then
      COMPOSE_VERSION="$(docker compose version --short 2>/dev/null || docker compose version)"
      COMPOSE_STATUS="PASS"
    fi
  fi

  export DOCKER_STATUS DOCKER_VERSION COMPOSE_STATUS COMPOSE_VERSION
}
