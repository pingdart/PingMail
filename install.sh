#!/usr/bin/env bash
set -euo pipefail

# PingMail Native VPS Installer (Ubuntu / Debian — NO Docker)
# Idempotent, safe to re-run. Supports --dry-run for preflight verification.

DRY_RUN=false
NON_INTERACTIVE=false
SKIP_FIREWALL=false
INSTALL_ROOT="${PINGMAIL_INSTALL_DIR:-/opt/pingmail}"
DATA_DIR="${PINGMAIL_DATA_DIR:-/var/lib/pingmail}"
CONF_DIR="${PINGMAIL_CONF_DIR:-/etc/pingmail}"
MAIL_HOSTNAME="${MAIL_HOSTNAME:-}"
ACME_EMAIL="${ACME_EMAIL:-}"
DB_MODE="${DB_MODE:-local-mysql}" # local-mysql | external-mysql | sqlite
APP_VERSION="${PINGMAIL_VERSION:-0.1.0}"
VERSION="$APP_VERSION"

usage() {
  cat <<EOF
PingMail Native VPS Installer (No Docker)

Usage: sudo bash install.sh [options]
  --dry-run            Run preflight checks and print plan without making changes
  --non-interactive    Accept defaults without prompting
  --hostname FQDN      Mail server hostname (e.g. mail.example.com)
  --email EMAIL        Admin/Let's Encrypt email (e.g. admin@example.com)
  --db-mode MODE       Database mode: local-mysql (default), external-mysql, sqlite
  --skip-firewall      Do not configure UFW firewall rules
  -h, --help           Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --non-interactive) NON_INTERACTIVE=true; shift ;;
    --hostname) MAIL_HOSTNAME="${2:-}"; shift 2 ;;
    --email) ACME_EMAIL="${2:-}"; shift 2 ;;
    --db-mode) DB_MODE="${2:-local-mysql}"; shift 2 ;;
    --skip-firewall) SKIP_FIREWALL=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1"; usage; exit 1 ;;
  esac
done

log()  { echo -e "\033[1;36m[pingmail]\033[0m $*"; }
warn() { echo -e "\033[1;33m[warning]\033[0m  $*"; }
err()  { echo -e "\033[1;31m[error]\033[0m    $*" >&2; }

confirm() {
  local prompt="$1"
  if [[ "$NON_INTERACTIVE" == "true" ]]; then
    return 0
  fi
  read -r -p "$prompt [y/N]: " ans
  [[ "${ans,,}" == "y" || "${ans,,}" == "yes" ]]
}

log "=== PingMail Native Preflight (No Docker) ==="
warn "Note: PingMail requires a dedicated Ubuntu/Debian VPS with root/sudo. Shared/cPanel hosting will not work."

# 1. OS Check
if [[ -f /etc/os-release ]]; then
  OS_PRETTY=$(awk -F= '/^PRETTY_NAME=/{gsub(/"/,"",$2); print $2}' /etc/os-release)
  OS_ID=$(awk -F= '/^ID=/{gsub(/"/,"",$2); print $2}' /etc/os-release)
  log "OS detected: ${OS_PRETTY:-unknown}"
  if [[ "${OS_ID:-}" != "ubuntu" && "${OS_ID:-}" != "debian" ]]; then
    warn "Tested on Ubuntu/Debian. Detected '${OS_ID:-unknown}'."
  fi
else
  warn "Cannot detect OS (/etc/os-release missing). Running on $(uname -s)."
fi

# 2. Root/Sudo Check
SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    err "Root privileges or sudo are required."
    [[ "$DRY_RUN" == "true" ]] || exit 1
  fi
fi

# 3. RAM & Disk Check
if command -v free >/dev/null 2>&1; then
  RAM_MB=$(free -m | awk '/^Mem:/{print $2}')
  log "Memory: ${RAM_MB} MB"
  if [[ "${RAM_MB:-0}" -lt 1800 ]]; then
    warn "Less than 2 GB RAM detected (${RAM_MB} MB). 2+ GB RAM is recommended."
  fi
fi
FREE_GB=$(df -Pk . | awk 'NR==2 {printf "%.0f", $4/1024/1024}')
log "Free disk space: ${FREE_GB} GB"
if [[ "${FREE_GB:-0}" -lt 10 ]]; then
  warn "Less than 10 GB free disk space (${FREE_GB} GB)."
fi

# 4. Port Availability Check
REQUIRED_PORTS=(80 443 25 465 587 143 993)
OPTIONAL_PORTS=(110 995)
BUSY_PORTS=()
for p in "${REQUIRED_PORTS[@]}" "${OPTIONAL_PORTS[@]}"; do
  if command -v ss >/dev/null 2>&1; then
    if ss -tuln | grep -qE ":${p}\b"; then
      BUSY_PORTS+=("$p")
    fi
  elif command -v lsof >/dev/null 2>&1; then
    if lsof -iTCP:"$p" -sTCP:LISTEN -n -P >/dev/null 2>&1; then
      BUSY_PORTS+=("$p")
    fi
  fi
done
if [[ ${#BUSY_PORTS[@]} -gt 0 ]]; then
  warn "Ports currently in use: ${BUSY_PORTS[*]}. Stop conflicting services (postfix/dovecot/nginx/apache) before starting PingMail."
else
  log "Port check: 80, 443, 25, 465, 587, 143, 993, 110, 995 appear free."
fi

# 5. Public IP & PTR Check
PUBLIC_IP=""
if command -v curl >/dev/null 2>&1; then
  PUBLIC_IP=$(curl -4 -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)
fi
if [[ -n "$PUBLIC_IP" ]]; then
  log "Detected public IPv4: $PUBLIC_IP"
  if command -v dig >/dev/null 2>&1; then
    PTR_VAL=$(dig +short -x "$PUBLIC_IP" 2>/dev/null | head -n1 || true)
    if [[ -n "$PTR_VAL" ]]; then
      log "Reverse DNS (PTR): $PUBLIC_IP -> $PTR_VAL"
    else
      warn "No PTR record found for $PUBLIC_IP. Set PTR to your mail hostname in your VPS provider panel."
    fi
  fi
else
  warn "Could not auto-detect public IPv4."
fi

# 6. Outbound Port 25 Advisory
if command -v nc >/dev/null 2>&1; then
  if ! nc -z -w 3 gmail-smtp-in.l.google.com 25 >/dev/null 2>&1; then
    warn "Outbound port 25 test could not connect. Many cloud providers block outbound 25 by default — request port 25 unblock or configure an SMTP smarthost."
  else
    log "Outbound port 25 appears reachable."
  fi
else
  warn "Reminder: Many VPS providers block outbound port 25 by default. Request port 25 unblock from your provider."
fi

if [[ "$DRY_RUN" == "true" ]]; then
  log "=== Dry-Run Mode Complete ==="
  log "Would create user 'pingmail', install Node.js 22, Caddy, Redis, and MySQL ($DB_MODE) via apt, deploy bundle to $INSTALL_ROOT/releases/$VERSION, write $CONF_DIR/pingmail.env (chmod 600), and start systemd services pingmail-engine & pingmail-web."
  exit 0
fi

# 7. Prompts
if [[ -z "$MAIL_HOSTNAME" && "$NON_INTERACTIVE" == "false" ]]; then
  read -r -p "Enter your mail hostname (e.g. mail.example.com): " MAIL_HOSTNAME
fi
MAIL_HOSTNAME="${MAIL_HOSTNAME:-mail.example.com}"

if [[ -z "$ACME_EMAIL" && "$NON_INTERACTIVE" == "false" ]]; then
  read -r -p "Enter admin/TLS email (e.g. admin@${MAIL_HOSTNAME#mail.}): " ACME_EMAIL
fi
ACME_EMAIL="${ACME_EMAIL:-postmaster@${MAIL_HOSTNAME#mail.}}"

# 8. Install Native System Dependencies (Node 22, Caddy, Redis, MySQL)
if confirm "Install/verify native dependencies (Node.js 22, Caddy, Redis$( [[ "$DB_MODE" == "local-mysql" ]] && echo ', MySQL 8' ))?"; then
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -y
    $SUDO apt-get install -y curl ca-certificates openssl gnupg debian-keyring debian-archive-keyring apt-transport-https redis-server libcap2-bin build-essential pkg-config libssl-dev

    if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]]; then
      log "Installing Node.js 22.x..."
      curl -fsSL https://deb.nodesource.com/setup_22.x | ${SUDO:+$SUDO -E} bash -
      DEBIAN_FRONTEND=noninteractive $SUDO apt-get install -y nodejs
    fi

    if ! command -v caddy >/dev/null 2>&1; then
      log "Installing Caddy for automatic Let's Encrypt HTTPS..."
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | $SUDO gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | $SUDO tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
      $SUDO apt-get update -y && $SUDO apt-get install -y caddy
    fi

    if [[ "$DB_MODE" == "local-mysql" ]] && ! command -v mysqld >/dev/null 2>&1; then
      log "Installing MySQL Server..."
      $SUDO apt-get install -y mysql-server
      $SUDO systemctl enable --now mysql
    fi

    $SUDO systemctl enable --now redis-server
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y curl ca-certificates openssl gcc gcc-c++ make pkgconfig openssl-devel redis libcap
    if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]]; then
      log "Installing Node.js 22.x..."
      curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO bash -
      $SUDO dnf install -y nodejs
    fi
    if ! command -v caddy >/dev/null 2>&1; then
      log "Installing Caddy..."
      $SUDO dnf install -y 'dnf-command(copr)' && $SUDO dnf copr enable -y @caddy/caddy && $SUDO dnf install -y caddy
    fi
    if [[ "$DB_MODE" == "local-mysql" ]] && ! command -v mysqld >/dev/null 2>&1; then
      log "Installing MySQL Server..."
      $SUDO dnf install -y mysql-server
      $SUDO systemctl enable --now mysqld
    fi
    $SUDO systemctl enable --now redis
  else
    warn "Neither apt-get nor dnf found; assuming Node.js 22, Caddy, Redis, and MySQL are already installed."
  fi
fi

# 9. System User & Directories
if ! id -u pingmail >/dev/null 2>&1; then
  $SUDO useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin pingmail
fi
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RELEASE_DIR="$INSTALL_ROOT/releases/$VERSION"
$SUDO mkdir -p "$RELEASE_DIR" "$DATA_DIR"/{mail,attachments,drive,dkim,certs,backups} "$CONF_DIR"

log "Installing PingMail release to $RELEASE_DIR..."
if [[ -f "$SCRIPT_DIR/bin/pingdart-mail-engine" && -f "$SCRIPT_DIR/web/server.js" ]]; then
  $SUDO cp -R "$SCRIPT_DIR"/. "$RELEASE_DIR"/
else
  log "Source checkout detected; building Next.js standalone & Rust release binary..."
  $SUDO mkdir -p "$RELEASE_DIR/bin" "$RELEASE_DIR/web/.next" "$RELEASE_DIR/db/migrations" "$RELEASE_DIR/deploy/systemd" "$RELEASE_DIR/scripts"

  if [[ ! -f "$SCRIPT_DIR/engine/target/release/pingdart-mail-engine" ]]; then
    if ! command -v cargo >/dev/null 2>&1 && [[ ! -x "$HOME/.cargo/bin/cargo" ]]; then
      log "Installing Rust toolchain via rustup..."
      curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
    fi
    CARGO_BIN="$(command -v cargo || echo "$HOME/.cargo/bin/cargo")"
    (cd "$SCRIPT_DIR/engine" && "$CARGO_BIN" build --release)
  fi
  $SUDO cp "$SCRIPT_DIR/engine/target/release/pingdart-mail-engine" "$RELEASE_DIR/bin/pingdart-mail-engine"

  (cd "$SCRIPT_DIR/web" && npm ci && npm run build)
  $SUDO cp -a "$SCRIPT_DIR/web/.next/standalone/." "$RELEASE_DIR/web/"
  $SUDO cp -a "$SCRIPT_DIR/web/.next/static" "$RELEASE_DIR/web/.next/static"
  if [[ -d "$SCRIPT_DIR/web/public" ]]; then
    $SUDO cp -a "$SCRIPT_DIR/web/public" "$RELEASE_DIR/web/public"
  fi
  $SUDO cp -a "$SCRIPT_DIR/db/migrations/." "$RELEASE_DIR/db/migrations/"
  $SUDO cp -a "$SCRIPT_DIR/deploy/." "$RELEASE_DIR/deploy/"
  $SUDO cp -a "$SCRIPT_DIR/scripts/." "$RELEASE_DIR/scripts/"
  $SUDO cp "$SCRIPT_DIR/install.sh" "$RELEASE_DIR/install.sh"
fi

$SUDO ln -sfn "$RELEASE_DIR" "$INSTALL_ROOT/current"
if [[ -f "$INSTALL_ROOT/current/bin/pingdart-mail-engine" ]]; then
  $SUDO chmod 755 "$INSTALL_ROOT/current/bin/pingdart-mail-engine"
  $SUDO setcap 'cap_net_bind_service=+ep' "$INSTALL_ROOT/current/bin/pingdart-mail-engine" || true
fi

# 10. Generate Protected /etc/pingmail/pingmail.env (Idempotent)
ENV_FILE="$CONF_DIR/pingmail.env"
if [[ ! -f "$ENV_FILE" ]]; then
  gen_secret() { openssl rand -hex 32; }
  DB_DRIVER_VAL="auto"
  MYSQL_HOST_VAL="127.0.0.1"
  MYSQL_PASS_VAL="$(gen_secret)"
  if [[ "$DB_MODE" == "sqlite" ]]; then
    DB_DRIVER_VAL="sqlite"
  elif [[ "$DB_MODE" == "external-mysql" ]]; then
    DB_DRIVER_VAL="mysql"
    if [[ "$NON_INTERACTIVE" == "false" ]]; then
      read -r -p "External MySQL Host: " MYSQL_HOST_VAL
      read -r -s -p "External MySQL Password: " MYSQL_PASS_VAL; echo ""
    fi
  fi

  if [[ "$DB_MODE" == "local-mysql" ]] && command -v mysql >/dev/null 2>&1; then
    $SUDO mysql -e "CREATE DATABASE IF NOT EXISTS pingdart_mail CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
      CREATE USER IF NOT EXISTS 'pingdart'@'127.0.0.1' IDENTIFIED BY '${MYSQL_PASS_VAL}';
      GRANT ALL PRIVILEGES ON pingdart_mail.* TO 'pingdart'@'127.0.0.1';
      FLUSH PRIVILEGES;"
  fi

  cat <<EOF | $SUDO tee "$ENV_FILE" >/dev/null
NODE_ENV=production
PORT=3000
HOSTNAME=127.0.0.1
APP_VERSION=${VERSION}
MAIL_HOSTNAME=${MAIL_HOSTNAME}
ACME_EMAIL=${ACME_EMAIL}
PUBLIC_URL=https://${MAIL_HOSTNAME}
TZ=UTC

DB_DRIVER=${DB_DRIVER_VAL}
DB_MODE=${DB_MODE}
MYSQL_HOST=${MYSQL_HOST_VAL}
MYSQL_PORT=3306
MYSQL_DATABASE=pingdart_mail
MYSQL_USER=pingdart
MYSQL_PASSWORD=${MYSQL_PASS_VAL}
MYSQL_SSL=false
SQLITE_PATH=${DATA_DIR}/pingmail.sqlite

REDIS_HOST=127.0.0.1
REDIS_PORT=6379
INTERNAL_API_ADDR=127.0.0.1:8080
INTERNAL_API_URL=http://127.0.0.1:8080
INTERNAL_API_KEY_ID=kid-v1
INTERNAL_API_SECRET=$(gen_secret)
SESSION_SECRET=$(gen_secret)
DKIM_MASTER_KEY=$(gen_secret)

ENABLE_MAIL_LISTENERS=true
SMTP_INBOUND_ADDR=0.0.0.0:25
SMTP_SUBMISSION_ADDR=0.0.0.0:587
SMTPS_ADDR=0.0.0.0:465
IMAP_ADDR=0.0.0.0:143
IMAPS_ADDR=0.0.0.0:993
POP3_ADDR=0.0.0.0:110
POP3S_ADDR=0.0.0.0:995
TLS_CERT_PATH=${DATA_DIR}/certs/fullchain.pem
TLS_KEY_PATH=${DATA_DIR}/certs/privkey.pem

MAIL_DATA_DIR=${DATA_DIR}/mail
ATTACHMENTS_DIR=${DATA_DIR}/attachments
DRIVE_STORAGE_DIR=${DATA_DIR}/drive
ALLOW_NEXTJS_MAIL_FALLBACK=false
EOF
  $SUDO chmod 600 "$ENV_FILE"
  log "Created protected $ENV_FILE (chmod 600; secrets not printed)."
else
  log "Existing $ENV_FILE preserved."
fi

$SUDO chown -R pingmail:pingmail "$INSTALL_ROOT" "$DATA_DIR" "$CONF_DIR"

# 11. Caddy & Systemd Units
if [[ -f "$INSTALL_ROOT/current/deploy/Caddyfile" ]]; then
  sed -e "s/{\\\$MAIL_HOSTNAME:mail.example.com}/${MAIL_HOSTNAME}/g" \
      -e "s/{\\\$ACME_EMAIL:postmaster@example.com}/${ACME_EMAIL}/g" \
      "$INSTALL_ROOT/current/deploy/Caddyfile" | $SUDO tee /etc/caddy/Caddyfile >/dev/null
  $SUDO systemctl enable --now caddy
  $SUDO systemctl reload caddy || true
fi

$SUDO cp "$INSTALL_ROOT/current/deploy/systemd/pingmail-engine.service" /etc/systemd/system/
$SUDO cp "$INSTALL_ROOT/current/deploy/systemd/pingmail-web.service" /etc/systemd/system/
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now pingmail-engine pingmail-web

# 12. Optional UFW Firewall
if [[ "$SKIP_FIREWALL" == "false" ]] && command -v ufw >/dev/null 2>&1; then
  if confirm "Configure UFW firewall for SSH (22) + Web/Mail ports (80,443,25,465,587,143,993,110,995)?"; then
    for port in 22/tcp 80/tcp 443/tcp 25/tcp 465/tcp 587/tcp 143/tcp 993/tcp 110/tcp 995/tcp; do
      $SUDO ufw allow "$port" >/dev/null
    done
    $SUDO ufw --force enable || true
  fi
fi

log "Waiting for health checks..."
for i in $(seq 1 20); do
  if curl -sf http://127.0.0.1:8080/internal/health >/dev/null && curl -sf http://127.0.0.1:3000/api/v1/server/health >/dev/null; then
    break
  fi
  sleep 1
done

log "=== PingMail Native Installation Complete ==="
echo "  Setup Wizard URL : https://${MAIL_HOSTNAME}/setup"
echo "  Install Root     : ${INSTALL_ROOT}/current"
echo "  Data Directory   : ${DATA_DIR}"
echo "  Config File      : ${CONF_DIR}/pingmail.env"
echo "  Doctor / Status  : sudo bash ${INSTALL_ROOT}/current/scripts/doctor.sh"
echo "  Logs             : journalctl -u pingmail-web -u pingmail-engine -f"
echo ""
warn "Next manual steps:"
echo "  1. Add A/MX/SPF/DKIM/DMARC DNS records pointing to ${PUBLIC_IP:-<your-vps-ip>}."
echo "  2. Set Reverse DNS (PTR) for ${PUBLIC_IP:-<your-vps-ip>} -> ${MAIL_HOSTNAME} at your VPS provider."
echo "  3. Request outbound port 25 unblock from your VPS provider if blocked."
echo "  4. Recommended: install fail2ban (sudo apt install fail2ban) to protect SSH and SMTP/IMAP auth."
