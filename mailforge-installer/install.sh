#!/usr/bin/env bash
# ==============================================================================
# MailForge / PingMail universal native installer
# Supports systemd Linux: Ubuntu, Debian, RHEL, CentOS, Rocky, AlmaLinux,
# Fedora, Oracle Linux, Amazon Linux and openSUSE/SLES (best effort).
#
# Bundle layout expected next to this script:
#   install.sh
#   bin/mailforge              # pre-built Rust binary (Linux, correct CPU arch)
#   web/server.js              # Next.js standalone output
#   web/.next/static/...       # copied from .next/static during packaging
#   web/public/...             # optional
#   runtime/node               # optional; otherwise Node.js LTS is downloaded
#   bin/caddy                  # optional; otherwise Caddy is downloaded
#
# Example:
#   sudo bash install.sh --domain example.com --mail-host mail.example.com \
#        --app-host mail.example.com --email admin@example.com --yes
#
# Result:
#   https://mail.example.com  -> Caddy (automatic HTTPS) -> Next.js :3000
#   Rust API                  -> 127.0.0.1:8000 (not public)
#   SMTP/IMAP/POP3            -> 25/465/587/143/993/110/995
#   MySQL/MariaDB + Redis + optional ClamAV + systemd auto-start on boot
# ==============================================================================
set -Eeuo pipefail

APP_USER="mailforge"
INSTALL_DIR="/opt/mailforge"
DATA_DIR="/var/lib/mailforge"
ETC_DIR="/etc/mailforge"
DB_NAME="pingdartmailserver"
DB_USER="pingdart"
WEB_PORT="3000"
API_PORT="8000"
NODE_VERSION="${NODE_VERSION:-22.14.0}"
CADDY_VERSION="${CADDY_VERSION:-2.8.4}"
NON_INTERACTIVE=false
SKIP_CLAMAV=false
SKIP_FIREWALL=false
NO_HTTPS=false
DRY_RUN=false

DOMAIN_ARG=""
MAIL_HOST_ARG=""
APP_HOST_ARG=""
ADMIN_EMAIL_ARG=""
BIN_PATH_ARG=""
WEB_DIR_ARG=""
NODE_BIN_ARG=""

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'EOF'
Usage:
  sudo bash install.sh --domain example.com [options]

Options:
  --domain DOMAIN       Primary mail domain, e.g. example.com
  --mail-host HOST      Mail hostname, default mail.<domain>
  --app-host HOST       Web app hostname, default same as mail host
  --email EMAIL         Admin / Let's Encrypt email
  --binary PATH         Rust binary path, default ./bin/mailforge
  --web-dir PATH        Next.js standalone dir, default ./web
  --node-bin PATH       Node.js binary, default ./runtime/node or download
  --install-dir PATH    Default /opt/mailforge
  --web-port PORT       Internal Next.js port, default 3000
  --api-port PORT       Internal Rust API port, default 8000
  --skip-clamav         Do not install/start ClamAV
  --skip-firewall       Do not change firewall rules
  --no-https            Serve app over HTTP only (testing only)
  --dry-run             Print detected plan and exit; changes nothing
  -y, --yes             Non-interactive
  -h, --help            Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN_ARG="${2:-}"; shift 2 ;;
    --mail-host) MAIL_HOST_ARG="${2:-}"; shift 2 ;;
    --app-host) APP_HOST_ARG="${2:-}"; shift 2 ;;
    --email) ADMIN_EMAIL_ARG="${2:-}"; shift 2 ;;
    --binary) BIN_PATH_ARG="${2:-}"; shift 2 ;;
    --web-dir) WEB_DIR_ARG="${2:-}"; shift 2 ;;
    --node-bin) NODE_BIN_ARG="${2:-}"; shift 2 ;;
    --install-dir) INSTALL_DIR="${2:-/opt/mailforge}"; shift 2 ;;
    --web-port) WEB_PORT="${2:-3000}"; shift 2 ;;
    --api-port) API_PORT="${2:-8000}"; shift 2 ;;
    --skip-clamav) SKIP_CLAMAV=true; shift ;;
    --skip-firewall) SKIP_FIREWALL=true; shift ;;
    --no-https) NO_HTTPS=true; shift ;;
    --dry-run) DRY_RUN=true; shift ;;
    --yes|-y) NON_INTERACTIVE=true; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

log()  { printf '\n\033[1;32m[MailForge]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }
trap 'err "Failed at line ${LINENO}: ${BASH_COMMAND}"' ERR

# ---------------------------------------------------------------- OS detection
[[ -r /etc/os-release ]] || err "/etc/os-release not found; unsupported Linux."
# shellcheck disable=SC1091
source /etc/os-release
OS_ID="${ID:-unknown}"
OS_LIKE="${ID_LIKE:-}"
PKG_MGR=""
case " ${OS_ID} ${OS_LIKE} " in
  *" ubuntu "*|*" debian "*) PKG_MGR="apt" ;;
  *" rhel "*|*" centos "*|*" rocky "*|*" almalinux "*|*" fedora "*|*" ol "*|*" amzn "*) PKG_MGR="dnf" ;;
  *" suse "*|*" sles "*|*" opensuse "*) PKG_MGR="zypper" ;;
  *)
    if command -v apt-get >/dev/null 2>&1; then PKG_MGR="apt"
    elif command -v dnf >/dev/null 2>&1; then PKG_MGR="dnf"
    elif command -v yum >/dev/null 2>&1; then PKG_MGR="yum"
    elif command -v zypper >/dev/null 2>&1; then PKG_MGR="zypper"
    else err "Unsupported OS '${OS_ID}'. Need apt, dnf, yum or zypper with systemd."
    fi
    ;;
esac
command -v systemctl >/dev/null 2>&1 || err "systemd is required."

case "$(uname -m)" in
  x86_64|amd64) CPU_ARCH="x64"; CADDY_ARCH="amd64" ;;
  aarch64|arm64) CPU_ARCH="arm64"; CADDY_ARCH="arm64" ;;
  *) err "Unsupported CPU architecture: $(uname -m). Build the Rust binary for this CPU." ;;
esac

# ------------------------------------------------------------------- prompts
if [[ "${NON_INTERACTIVE}" == false && "${DRY_RUN}" == false ]]; then
  if [[ -z "${DOMAIN_ARG}" ]]; then
    read -rp "1) Primary mail domain (e.g. example.com): " DOMAIN_ARG
  fi
  DOMAIN_ARG="${DOMAIN_ARG//[[:space:]]/}"
  [[ "${DOMAIN_ARG}" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || err "Valid --domain is required, e.g. example.com."

  if [[ -z "${MAIL_HOST_ARG}" ]]; then
    read -rp "2) Mail server hostname [mail.${DOMAIN_ARG}]: " MAIL_HOST_ARG
    MAIL_HOST_ARG="${MAIL_HOST_ARG:-mail.${DOMAIN_ARG}}"
  fi
  if [[ -z "${APP_HOST_ARG}" ]]; then
    read -rp "3) Web app hostname [${MAIL_HOST_ARG}]: " APP_HOST_ARG
    APP_HOST_ARG="${APP_HOST_ARG:-${MAIL_HOST_ARG}}"
  fi
  if [[ -z "${ADMIN_EMAIL_ARG}" ]]; then
    read -rp "4) Admin / Let's Encrypt email [admin@${DOMAIN_ARG}]: " ADMIN_EMAIL_ARG
    ADMIN_EMAIL_ARG="${ADMIN_EMAIL_ARG:-admin@${DOMAIN_ARG}}"
  fi
  if [[ "${SKIP_CLAMAV}" == false ]]; then
    read -rp "5) Install ClamAV antivirus? [Y/n]: " ans_clam
    [[ "${ans_clam,,}" == "n" || "${ans_clam,,}" == "no" ]] && SKIP_CLAMAV=true
  fi
  if [[ "${SKIP_FIREWALL}" == false ]]; then
    read -rp "6) Open all web & mail ports in firewall (80,443,25,465,587,143,993,110,995)? [Y/n]: " ans_fw
    [[ "${ans_fw,,}" == "n" || "${ans_fw,,}" == "no" ]] && SKIP_FIREWALL=true
  fi
  if [[ "${NO_HTTPS}" == false ]]; then
    read -rp "7) Enable automatic HTTPS via Caddy (Let's Encrypt)? [Y/n]: " ans_tls
    [[ "${ans_tls,,}" == "n" || "${ans_tls,,}" == "no" ]] && NO_HTTPS=true
  fi
else
  DOMAIN_ARG="${DOMAIN_ARG//[[:space:]]/}"
  [[ "${DOMAIN_ARG}" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || err "Valid --domain is required, e.g. example.com."
  MAIL_HOST_ARG="${MAIL_HOST_ARG:-mail.${DOMAIN_ARG}}"
  APP_HOST_ARG="${APP_HOST_ARG:-${MAIL_HOST_ARG}}"
  ADMIN_EMAIL_ARG="${ADMIN_EMAIL_ARG:-admin@${DOMAIN_ARG}}"
fi
for host in "${MAIL_HOST_ARG}" "${APP_HOST_ARG}"; do
  [[ "${host}" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || err "Invalid hostname: ${host}"
done
[[ "${WEB_PORT}" =~ ^[0-9]+$ && "${API_PORT}" =~ ^[0-9]+$ ]] || err "Ports must be numbers."

# ------------------------------------------------------------- bundle detect
if [[ -z "${BIN_PATH_ARG}" ]]; then
  for candidate in \
    "${SCRIPT_DIR}/bin/mailforge" \
    "${SCRIPT_DIR}/mailforge" \
    "${SCRIPT_DIR}/bin/pingmail-engine" \
    "${SCRIPT_DIR}/target/release/mailforge" \
    "/usr/local/bin/mailforge"; do
    if [[ -f "${candidate}" ]]; then BIN_PATH_ARG="${candidate}"; break; fi
  done
fi
[[ -n "${BIN_PATH_ARG}" && -f "${BIN_PATH_ARG}" ]] || \
  err "Rust binary not found. Put it at ./bin/mailforge or pass --binary /path/to/mailforge."

if [[ -z "${WEB_DIR_ARG}" ]]; then
  for candidate in \
    "${SCRIPT_DIR}/web" \
    "${SCRIPT_DIR}/standalone" \
    "${SCRIPT_DIR}/.next/standalone"; do
    if [[ -f "${candidate}/server.js" ]]; then WEB_DIR_ARG="${candidate}"; break; fi
  done
fi
[[ -n "${WEB_DIR_ARG}" && -f "${WEB_DIR_ARG}/server.js" ]] || \
  err "Next.js standalone not found. Put it at ./web/server.js or pass --web-dir /path/to/standalone."
if [[ ! -d "${WEB_DIR_ARG}/.next/static" ]]; then
  warn "web/.next/static is missing. Copy .next/static into the standalone folder before packaging, otherwise CSS/JS may 404."
fi

if [[ -z "${NODE_BIN_ARG}" && -x "${SCRIPT_DIR}/runtime/node" ]]; then
  NODE_BIN_ARG="${SCRIPT_DIR}/runtime/node"
fi

if [[ "${DRY_RUN}" == true ]]; then
  cat <<EOF
MailForge installer dry-run (nothing changed)
  OS:          ${PRETTY_NAME:-${OS_ID}} (${PKG_MGR}, ${CPU_ARCH})
  Domain:      ${DOMAIN_ARG}
  Mail host:   ${MAIL_HOST_ARG}
  App URL:     $([[ "${NO_HTTPS}" == true ]] && echo "http://${APP_HOST_ARG}" || echo "https://${APP_HOST_ARG}")
  Rust binary: ${BIN_PATH_ARG}
  Next web:    ${WEB_DIR_ARG}
  Node:        ${NODE_BIN_ARG:-download Node.js ${NODE_VERSION}}
  Install dir: ${INSTALL_DIR}
  Data dir:    ${DATA_DIR}
  Config dir:  ${ETC_DIR}
  Internal:    Next.js 127.0.0.1:${WEB_PORT}, Rust API 127.0.0.1:${API_PORT}
  Public:      80, 443, 25, 465, 587, 143, 993, 110, 995
EOF
  exit 0
fi

[[ "${EUID}" -eq 0 ]] || err "Run as root: sudo bash install.sh --domain ${DOMAIN_ARG} --yes"

# ------------------------------------------------------------ port conflicts
# Do not silently fight an existing Nginx/Apache/Postfix/Dovecot install.
check_port_conflicts() {
  command -v ss >/dev/null 2>&1 || return 0
  local port line
  for port in 80 443 25 465 587 143 993 110 995 "${WEB_PORT}" "${API_PORT}"; do
    line="$(ss -H -ltnp "sport = :${port}" 2>/dev/null | head -n 1 || true)"
    [[ -z "${line}" ]] && continue
    if [[ "${line}" == *mailforge* || "${line}" == *caddy* || "${line}" == *node* ]]; then
      continue
    fi
    err "Port ${port} is already used by another service: ${line}. Stop/migrate it first; installer will not disturb existing sites/mail."
  done
}
check_port_conflicts

# ------------------------------------------------------------------ packages
log "Installing dependencies for ${PRETTY_NAME:-${OS_ID}} (${PKG_MGR})..."
case "${PKG_MGR}" in
  apt)
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    pkgs=(ca-certificates curl openssl tar gzip xz-utils iproute2 ufw libcap2-bin mysql-server redis-server)
    [[ "${SKIP_CLAMAV}" == false ]] && pkgs+=(clamav clamav-daemon clamav-freshclam)
    apt-get install -y "${pkgs[@]}"
    ;;
  dnf|yum)
    pkgs=(ca-certificates curl openssl tar gzip xz iproute firewalld libcap mariadb-server mariadb redis policycoreutils-python-utils)
    [[ "${SKIP_CLAMAV}" == false ]] && pkgs+=(clamav clamd clamav-update)
    "${PKG_MGR}" install -y "${pkgs[@]}"
    ;;
  zypper)
    pkgs=(ca-certificates curl openssl tar gzip xz iproute2 firewalld libcap-progs mariadb mariadb-client redis)
    [[ "${SKIP_CLAMAV}" == false ]] && pkgs+=(clamav)
    zypper --non-interactive install "${pkgs[@]}"
    ;;
esac
check_port_conflicts

service_exists() { systemctl cat "$1" >/dev/null 2>&1; }
start_first_service() {
  local svc
  for svc in "$@"; do
    if service_exists "${svc}"; then
      systemctl enable --now "${svc}"
      echo "${svc}"
      return 0
    fi
  done
  return 1
}

# --------------------------------------------------------------- user / dirs
log "Creating user and directories..."
if ! id -u "${APP_USER}" >/dev/null 2>&1; then
  nologin_shell="$(command -v nologin || echo /bin/false)"
  useradd --system --home-dir "${INSTALL_DIR}" --shell "${nologin_shell}" "${APP_USER}" 2>/dev/null || \
  useradd --system --home "${INSTALL_DIR}" --shell "${nologin_shell}" "${APP_USER}"
fi
if ! id -u caddy >/dev/null 2>&1; then
  nologin_shell="$(command -v nologin || echo /bin/false)"
  useradd --system --home-dir /var/lib/caddy --shell "${nologin_shell}" caddy 2>/dev/null || \
  useradd --system --home /var/lib/caddy --shell "${nologin_shell}" caddy
fi
mkdir -p "${INSTALL_DIR}/bin" "${INSTALL_DIR}/runtime" \
  "${DATA_DIR}/storage" "${DATA_DIR}/tls" "${DATA_DIR}/backups" \
  "${ETC_DIR}" /etc/caddy /var/lib/caddy /var/log/caddy

# ---------------------------------------------------------- preserve secrets
# Re-running the installer must not rotate DB/JWT secrets and break the app.
read_env_value() {
  local file="$1" key="$2"
  [[ -f "${file}" ]] || return 0
  grep -E "^${key}=" "${file}" | tail -n 1 | cut -d= -f2- || true
}
EXISTING_ENV="${ETC_DIR}/mailforge.env"
DB_PASS="$(read_env_value "${EXISTING_ENV}" DB_PASSWORD)"
SECRET_VAULT_KEY="$(read_env_value "${EXISTING_ENV}" SECRET_VAULT_KEY)"
JWT_SECRET_KEY="$(read_env_value "${EXISTING_ENV}" JWT_SECRET_KEY)"
SAAS_KEY="$(read_env_value "${EXISTING_ENV}" SAAS_TENANT_PROVISIONING_KEY)"
INTERNAL_SECRET="$(read_env_value "${EXISTING_ENV}" INTERNAL_API_SECRET)"
DB_PASS="${DB_PASS:-$(openssl rand -hex 18)}"
SECRET_VAULT_KEY="${SECRET_VAULT_KEY:-$(openssl rand -hex 32)}"
JWT_SECRET_KEY="${JWT_SECRET_KEY:-$(openssl rand -hex 32)}"
SAAS_KEY="${SAAS_KEY:-$(openssl rand -hex 24)}"
INTERNAL_SECRET="${INTERNAL_SECRET:-$(openssl rand -hex 32)}"

# ------------------------------------------------------------------ database
log "Starting MySQL/MariaDB and Redis..."
DB_SERVICE="$(start_first_service mysql.service mariadb.service mysqld.service)" || err "MySQL/MariaDB service not found."
REDIS_SERVICE="$(start_first_service redis-server.service redis.service)" || err "Redis service not found."

for _ in $(seq 1 30); do
  if mysqladmin --protocol=socket -u root ping >/dev/null 2>&1 || \
     mariadb-admin --protocol=socket -u root ping >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

MYSQL_BIN="$(command -v mysql || command -v mariadb || true)"
[[ -n "${MYSQL_BIN}" ]] || err "mysql/mariadb client not found."
"${MYSQL_BIN}" --protocol=socket -u root <<SQL
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'localhost';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
log "Database ${DB_NAME} ready (service: ${DB_SERVICE}, redis: ${REDIS_SERVICE})."

# -------------------------------------------------------------------- ClamAV
CLAMAV_SOCKET=""
if [[ "${SKIP_CLAMAV}" == false ]]; then
  log "Updating ClamAV signatures (first run can take a few minutes)..."
  systemctl stop clamav-freshclam.service 2>/dev/null || true
  freshclam || warn "freshclam failed now; the daemon will retry. Mail install continues."
  start_first_service clamav-freshclam.service >/dev/null 2>&1 || true
  # RHEL-family clamd needs the Example line removed from scan.conf.
  if [[ -f /etc/clamd.d/scan.conf ]]; then
    sed -i 's/^Example/#Example/' /etc/clamd.d/scan.conf || true
  fi
  start_first_service clamav-daemon.service clamd@scan.service clamd.service >/dev/null 2>&1 || \
    warn "ClamAV daemon did not start yet; check journalctl -u clamav-daemon -u clamd@scan."
  for sock in /var/run/clamav/clamd.ctl /run/clamav/clamd.ctl /run/clamd.scan/clamd.sock /var/run/clamd.scan/clamd.sock; do
    [[ -S "${sock}" ]] && CLAMAV_SOCKET="${sock}" && break
  done
fi

# ------------------------------------------------------------------ firewall
if [[ "${SKIP_FIREWALL}" == false ]]; then
  log "Opening public mail/web ports (API and Next.js stay private)..."
  SSH_PORT="22"
  if command -v sshd >/dev/null 2>&1; then
    detected="$(sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}' || true)"
    [[ "${detected}" =~ ^[0-9]+$ ]] && SSH_PORT="${detected}"
  fi
  PUBLIC_PORTS=("${SSH_PORT}" 80 443 25 465 587 143 993 110 995)
  if [[ "${PKG_MGR}" == "apt" ]] && command -v ufw >/dev/null 2>&1; then
    for p in "${PUBLIC_PORTS[@]}"; do ufw allow "${p}/tcp" >/dev/null; done
    ufw --force enable >/dev/null
    ufw status verbose || true
  elif command -v firewall-cmd >/dev/null 2>&1; then
    systemctl enable --now firewalld
    for p in "${PUBLIC_PORTS[@]}"; do
      firewall-cmd --permanent --add-port="${p}/tcp" >/dev/null
    done
    firewall-cmd --reload >/dev/null
    firewall-cmd --list-ports || true
  else
    warn "No ufw/firewalld found; open ports manually: ${PUBLIC_PORTS[*]}"
  fi
fi

# ------------------------------------------------------------- Node runtime
install_node() {
  if [[ -n "${NODE_BIN_ARG}" ]]; then
    [[ -x "${NODE_BIN_ARG}" ]] || err "Node binary is not executable: ${NODE_BIN_ARG}"
    install -m 0755 "${NODE_BIN_ARG}" "${INSTALL_DIR}/runtime/node"
    return
  fi
  if command -v node >/dev/null 2>&1; then
    local major
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    if [[ "${major}" -ge 18 ]]; then
      ln -sfn "$(command -v node)" "${INSTALL_DIR}/runtime/node"
      return
    fi
  fi
  log "Downloading Node.js ${NODE_VERSION} (${CPU_ARCH})..."
  local tmp tarball url
  tmp="$(mktemp -d)"
  tarball="node-v${NODE_VERSION}-linux-${CPU_ARCH}.tar.xz"
  url="https://nodejs.org/dist/v${NODE_VERSION}/${tarball}"
  curl -fsSL "${url}" -o "${tmp}/${tarball}"
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" -o "${tmp}/SHASUMS256.txt"
  (cd "${tmp}" && grep " ${tarball}$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "${tmp}/${tarball}" -C "${INSTALL_DIR}/runtime"
  ln -sfn "${INSTALL_DIR}/runtime/node-v${NODE_VERSION}-linux-${CPU_ARCH}/bin/node" "${INSTALL_DIR}/runtime/node"
  rm -rf "${tmp}"
}
install_node
"${INSTALL_DIR}/runtime/node" --version >/dev/null || err "Installed Node.js does not run on this server."

# --------------------------------------------------------------------- Caddy
install_caddy() {
  if [[ -x "${SCRIPT_DIR}/bin/caddy" ]]; then
    install -m 0755 "${SCRIPT_DIR}/bin/caddy" /usr/local/bin/caddy
    return
  fi
  if command -v caddy >/dev/null 2>&1; then
    return
  fi
  log "Downloading Caddy ${CADDY_VERSION} for automatic HTTPS..."
  local tmp tarball url
  tmp="$(mktemp -d)"
  tarball="caddy_${CADDY_VERSION}_linux_${CADDY_ARCH}.tar.gz"
  url="https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}/${tarball}"
  curl -fsSL "${url}" -o "${tmp}/${tarball}"
  curl -fsSL "https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}/caddy_${CADDY_VERSION}_checksums.txt" \
    -o "${tmp}/checksums.txt"
  (cd "${tmp}" && grep " ${tarball}$" checksums.txt | sha256sum -c -)
  tar -xzf "${tmp}/${tarball}" -C "${tmp}" caddy
  install -m 0755 "${tmp}/caddy" /usr/local/bin/caddy
  rm -rf "${tmp}"
}
install_caddy
CADDY_BIN="$(command -v caddy || echo /usr/local/bin/caddy)"

# ---------------------------------------------------------- install app files
log "Installing Rust binary and Next.js standalone..."
STAMP="$(date +%Y%m%d%H%M%S)"
if [[ -f "${INSTALL_DIR}/bin/mailforge" ]]; then
  cp -a "${INSTALL_DIR}/bin/mailforge" "${DATA_DIR}/backups/mailforge.${STAMP}"
fi
install -m 0755 "${BIN_PATH_ARG}" "${INSTALL_DIR}/bin/mailforge"
if command -v setcap >/dev/null 2>&1; then
  setcap 'cap_net_bind_service=+ep' "${INSTALL_DIR}/bin/mailforge" || true
fi

WEB_NEW="${INSTALL_DIR}/web.new.${STAMP}"
mkdir -p "${WEB_NEW}"
cp -a "${WEB_DIR_ARG}/." "${WEB_NEW}/"
# Standalone packaging safety: include static/public from sibling build output.
if [[ ! -d "${WEB_NEW}/.next/static" && -d "${WEB_DIR_ARG}/../static" ]]; then
  mkdir -p "${WEB_NEW}/.next"
  cp -a "${WEB_DIR_ARG}/../static" "${WEB_NEW}/.next/static"
fi
if [[ ! -d "${WEB_NEW}/public" && -d "${SCRIPT_DIR}/public" ]]; then
  cp -a "${SCRIPT_DIR}/public" "${WEB_NEW}/public"
fi
if [[ -d "${INSTALL_DIR}/web" ]]; then
  mv "${INSTALL_DIR}/web" "${DATA_DIR}/backups/web.${STAMP}"
fi
mv "${WEB_NEW}" "${INSTALL_DIR}/web"

SERVER_IP="$(curl -4 -fsS --max-time 4 https://ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
APP_URL="$([[ "${NO_HTTPS}" == true ]] && echo "http://${APP_HOST_ARG}" || echo "https://${APP_HOST_ARG}")"

# ----------------------------------------------------------------------- env
log "Writing configuration to ${ETC_DIR}..."
cat > "${ETC_DIR}/mailforge.env" <<EOF
APP_NAME=MailForge
APP_ENV=production
APP_DEBUG=false
API_V1_STR=/api/v1
GLOBAL_DOMAIN=${DOMAIN_ARG}
MAIL_SERVER_HOSTNAME=${MAIL_HOST_ARG}
APP_HOST=${APP_HOST_ARG}
APP_URL=${APP_URL}
SUPPORT_EMAIL=${ADMIN_EMAIL_ARG}
SYSTEM_TIMEZONE=UTC
SAAS_TENANT_PROVISIONING_KEY=${SAAS_KEY}
SECRET_VAULT_KEY=${SECRET_VAULT_KEY}
JWT_SECRET_KEY=${JWT_SECRET_KEY}
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=60
REFRESH_TOKEN_EXPIRE_DAYS=7
INTERNAL_API_SECRET=${INTERNAL_SECRET}
INTERNAL_API_URL=http://127.0.0.1:${API_PORT}
HTTP_HOST=127.0.0.1
HTTP_PORT=${API_PORT}
CORS_ORIGINS=${APP_URL}
SMTP_INBOUND_HOST=0.0.0.0
SMTP_INBOUND_PORT=25
SMTP_INBOUND_TLS_PORT=465
SMTP_INBOUND_STARTTLS_PORT=587
IMAP_HOST=0.0.0.0
IMAP_PORT=143
IMAP_TLS_PORT=993
POP3_HOST=0.0.0.0
POP3_PORT=110
POP3_TLS_PORT=995
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASS}
DATABASE_URL=mysql://${DB_USER}:${DB_PASS}@127.0.0.1:3306/${DB_NAME}
REDIS_URL=redis://127.0.0.1:6379/0
LOCAL_STORAGE_ROOT=${DATA_DIR}/storage
MAIL_TLS_STORAGE_DIR=${DATA_DIR}/tls
CLAMAV_SOCKET=${CLAMAV_SOCKET}
PUBLIC_IP=${SERVER_IP}
SPF_INCLUDE_DOMAIN=include:_spf.${DOMAIN_ARG}
ACME_ENABLED=$([[ "${NO_HTTPS}" == true ]] && echo false || echo true)
RUST_LOG=info
EOF

cat > "${ETC_DIR}/web.env" <<EOF
NODE_ENV=production
HOSTNAME=127.0.0.1
PORT=${WEB_PORT}
APP_VERSION=0.1.0
APP_URL=${APP_URL}
NEXT_PUBLIC_APP_URL=${APP_URL}
GLOBAL_DOMAIN=${DOMAIN_ARG}
MAIL_SERVER_HOSTNAME=${MAIL_HOST_ARG}
MAILFORGE_API_URL=http://127.0.0.1:${API_PORT}/api/v1
INTERNAL_API_URL=http://127.0.0.1:${API_PORT}
INTERNAL_API_SECRET=${INTERNAL_SECRET}
JWT_SECRET_KEY=${JWT_SECRET_KEY}
SECRET_VAULT_KEY=${SECRET_VAULT_KEY}
DATABASE_URL=mysql://${DB_USER}:${DB_PASS}@127.0.0.1:3306/${DB_NAME}
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASS}
REDIS_URL=redis://127.0.0.1:6379/0
LOCAL_STORAGE_ROOT=${DATA_DIR}/storage
EOF
chmod 600 "${ETC_DIR}/mailforge.env" "${ETC_DIR}/web.env"

chown -R "${APP_USER}:${APP_USER}" "${INSTALL_DIR}" "${DATA_DIR}"
chown root:"${APP_USER}" "${ETC_DIR}/mailforge.env" "${ETC_DIR}/web.env"
chown -R caddy:caddy /var/lib/caddy /var/log/caddy

# SELinux: allow the reverse proxy to connect to the local Next.js app.
if command -v getenforce >/dev/null 2>&1 && [[ "$(getenforce)" == "Enforcing" ]]; then
  setsebool -P httpd_can_network_connect 1 2>/dev/null || true
  chcon -R -t bin_t "${INSTALL_DIR}/bin" 2>/dev/null || true
fi

# -------------------------------------------------------------------- Caddy
HOSTS="${APP_HOST_ARG}"
[[ "${DOMAIN_ARG}" != "${APP_HOST_ARG}" ]] && HOSTS="${HOSTS}, ${DOMAIN_ARG}"
[[ "${MAIL_HOST_ARG}" != "${APP_HOST_ARG}" && "${MAIL_HOST_ARG}" != "${DOMAIN_ARG}" ]] && HOSTS="${HOSTS}, ${MAIL_HOST_ARG}"
if [[ "${NO_HTTPS}" == true ]]; then
  SITE_LINE="http://${HOSTS//, /, http://}"
else
  SITE_LINE="${HOSTS}"
fi
cat > /etc/caddy/Caddyfile <<EOF
{
    email ${ADMIN_EMAIL_ARG}
}

${SITE_LINE} {
    encode zstd gzip
    request_body {
        max_size 100MB
    }
    @mailforge_proto {
        path /autodiscover/* /Autodiscover/* /.well-known/autoconfig/* /mail/config-v1.1.xml /.well-known/carddav* /carddav /carddav/*
    }
    handle @mailforge_proto {
        reverse_proxy 127.0.0.1:${API_PORT}
    }
    reverse_proxy 127.0.0.1:${WEB_PORT}
}
EOF
"${CADDY_BIN}" validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null

# ------------------------------------------------------------------- systemd
log "Creating systemd services (auto-start on boot)..."
cat > /etc/systemd/system/mailforge-engine.service <<EOF
[Unit]
Description=MailForge Rust Mail Engine
After=network-online.target ${DB_SERVICE} ${REDIS_SERVICE}
Wants=network-online.target ${DB_SERVICE} ${REDIS_SERVICE}

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${ETC_DIR}/mailforge.env
ExecStart=${INSTALL_DIR}/bin/mailforge
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
Restart=on-failure
RestartSec=3
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=${DATA_DIR} ${INSTALL_DIR}

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/mailforge-web.service <<EOF
[Unit]
Description=MailForge Next.js Web App
After=network-online.target mailforge-engine.service ${DB_SERVICE} ${REDIS_SERVICE}
Wants=network-online.target mailforge-engine.service

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${INSTALL_DIR}/web
EnvironmentFile=${ETC_DIR}/web.env
ExecStart=${INSTALL_DIR}/runtime/node ${INSTALL_DIR}/web/server.js
Restart=on-failure
RestartSec=3
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=${DATA_DIR} ${INSTALL_DIR}

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/caddy.service <<EOF
[Unit]
Description=Caddy HTTPS Reverse Proxy
After=network-online.target mailforge-web.service
Wants=network-online.target

[Service]
Type=simple
User=caddy
Group=caddy
Environment=HOME=/var/lib/caddy
Environment=XDG_DATA_HOME=/var/lib/caddy
Environment=XDG_CONFIG_HOME=/var/lib/caddy
ExecStart=${CADDY_BIN} run --environ --config /etc/caddy/Caddyfile --adapter caddyfile
ExecReload=${CADDY_BIN} reload --config /etc/caddy/Caddyfile --adapter caddyfile
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
Restart=on-failure
RestartSec=3
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/caddy /var/log/caddy

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable mailforge-engine.service mailforge-web.service caddy.service >/dev/null
systemctl restart mailforge-engine.service

# -------------------------------------------------------------------- health
log "Waiting for Rust engine health on 127.0.0.1:${API_PORT}..."
ENGINE_OK=false
for _ in $(seq 1 30); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${API_PORT}/health" >/dev/null 2>&1 || \
     curl -fsS --max-time 2 "http://127.0.0.1:${API_PORT}/internal/health" >/dev/null 2>&1; then
    ENGINE_OK=true; break
  fi
  systemctl is-active --quiet mailforge-engine.service || break
  sleep 1
done
if [[ "${ENGINE_OK}" == false ]]; then
  journalctl -u mailforge-engine.service -n 80 --no-pager >&2 || true
  err "Rust engine did not become healthy. Check env names/health path in the binary, then: journalctl -u mailforge-engine -f"
fi

systemctl restart mailforge-web.service
log "Waiting for Next.js app on 127.0.0.1:${WEB_PORT}..."
WEB_OK=false
for _ in $(seq 1 30); do
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:${WEB_PORT}/" 2>/dev/null || echo 000)"
  if [[ "${code}" =~ ^[234][0-9][0-9]$ ]]; then WEB_OK=true; break; fi
  systemctl is-active --quiet mailforge-web.service || break
  sleep 1
done
if [[ "${WEB_OK}" == false ]]; then
  journalctl -u mailforge-web.service -n 80 --no-pager >&2 || true
  err "Next.js standalone did not become healthy. Check: journalctl -u mailforge-web -f"
fi

systemctl restart caddy.service
sleep 2
systemctl is-active --quiet caddy.service || {
  journalctl -u caddy.service -n 80 --no-pager >&2 || true
  err "Caddy failed to start. Usually DNS for ${APP_HOST_ARG} is not pointing to this server yet, or port 80/443 is blocked."
}

cat <<EOF

================================================================================
  MailForge installation complete
================================================================================
  App URL:        ${APP_URL}
  Domain:         ${DOMAIN_ARG}
  Mail hostname:  ${MAIL_HOST_ARG}
  Server IP:      ${SERVER_IP}
  Install dir:    ${INSTALL_DIR}
  Data dir:       ${DATA_DIR}
  Config:         ${ETC_DIR}/mailforge.env, ${ETC_DIR}/web.env

  Services (auto-start on boot):
    systemctl status mailforge-engine mailforge-web caddy
    journalctl -u mailforge-engine -u mailforge-web -u caddy -f

  Required DNS for ${DOMAIN_ARG}:
    A     ${MAIL_HOST_ARG}  -> ${SERVER_IP}
    A     ${APP_HOST_ARG}   -> ${SERVER_IP}
    MX    ${DOMAIN_ARG}     -> 10 ${MAIL_HOST_ARG}
    TXT   ${DOMAIN_ARG}     -> "v=spf1 ip4:${SERVER_IP} -all"
    TXT   _dmarc.${DOMAIN_ARG} -> "v=DMARC1; p=quarantine; rua=mailto:${ADMIN_EMAIL_ARG}"
    DKIM: generate in the app Admin -> Domains, then publish the TXT it shows.
    PTR:  ask the VPS provider to set ${SERVER_IP} -> ${MAIL_HOST_ARG}

  Notes:
    - HTTPS is automatic via Caddy after DNS points here and 80/443 are open.
    - Rust API (${API_PORT}) and Next.js (${WEB_PORT}) are localhost-only.
    - Re-running this installer preserves secrets and data.
================================================================================
EOF
