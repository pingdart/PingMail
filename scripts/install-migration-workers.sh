#!/usr/bin/env bash
set -euo pipefail

# PingMail Universal Migration Worker Installer
# Installs readpst (libpst / pst-utils) and Python extract-msg across Linux distributions.

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Please run as root (e.g. sudo bash $0)" >&2
  exit 1
fi

echo "[pingmail] Detecting Linux distribution..."
DISTRO="unknown"
if [[ -f /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
  DISTRO="${ID:-unknown}"
fi

install_debian_ubuntu() {
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y pst-utils python3 python3-venv python3-pip
}

install_rhel_fedora() {
  if command -v dnf >/dev/null 2>&1; then
    if [[ "$DISTRO" != "fedora" ]]; then
      dnf install -y epel-release || true
    fi
    dnf install -y libpst python3 python3-pip
  else
    yum install -y epel-release || true
    yum install -y libpst python3 python3-pip
  fi
}

install_alpine() {
  apk update
  apk add --no-cache libpst python3 py3-pip py3-virtualenv
}

install_arch() {
  pacman -Sy --noconfirm --needed libpst python python-pip
}

case "$DISTRO" in
  ubuntu|debian|linuxmint|pop)
    install_debian_ubuntu
    ;;
  rhel|centos|rocky|almalinux|ol|fedora)
    install_rhel_fedora
    ;;
  alpine)
    install_alpine
    ;;
  arch|manjaro)
    install_arch
    ;;
  *)
    if command -v apt-get >/dev/null 2>&1; then
      install_debian_ubuntu
    elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then
      install_rhel_fedora
    elif command -v apk >/dev/null 2>&1; then
      install_alpine
    elif command -v pacman >/dev/null 2>&1; then
      install_arch
    else
      echo "[pingmail] Unsupported Linux distribution: $DISTRO" >&2
      exit 1
    fi
    ;;
esac

echo "[pingmail] Installing Python extract-msg in /opt/pingmail/migration-venv..."
mkdir -p /opt/pingmail
python3 -m venv /opt/pingmail/migration-venv
/opt/pingmail/migration-venv/bin/pip install --upgrade pip
/opt/pingmail/migration-venv/bin/pip install --upgrade extract-msg

cat <<'EOF' >/usr/local/bin/pingmail-extract-msg
#!/usr/bin/env bash
exec /opt/pingmail/migration-venv/bin/extract_msg "$@"
EOF
chmod +x /usr/local/bin/pingmail-extract-msg

echo "[pingmail] Verifying installed tools..."
readpst -V
/opt/pingmail/migration-venv/bin/python -c "import extract_msg; print('extract-msg', extract_msg.__version__)"
echo "[pingmail] Done! readpst and extract-msg are ready."
