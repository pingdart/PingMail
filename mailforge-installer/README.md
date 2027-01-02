# MailForge universal Linux installer

Works on systemd Linux servers: Ubuntu, Debian, RHEL, CentOS, Rocky,
AlmaLinux, Fedora, Oracle Linux, Amazon Linux and openSUSE/SLES.

You give only built artifacts — no source code on the customer server:

```text
mailforge-release/
  install.sh
  bin/
    mailforge            # Rust binary built for Linux x86_64 or arm64
  web/
    server.js            # Next.js standalone output
    .next/static/        # copy from .next/static
    public/              # optional
    node_modules/        # included by Next standalone output
  runtime/
    node                 # optional; downloaded if missing
```

## Build the bundle

```bash
# Rust (on Linux, or cross-compile for the target CPU)
cargo build --release --bin mailforge
mkdir -p mailforge-release/bin mailforge-release/web
cp target/release/mailforge mailforge-release/bin/mailforge
strip mailforge-release/bin/mailforge

# Next.js (next.config must have output: "standalone")
npm run build
cp -a .next/standalone/. mailforge-release/web/
mkdir -p mailforge-release/web/.next
cp -a .next/static mailforge-release/web/.next/static
cp -a public mailforge-release/web/public 2>/dev/null || true

cp install.sh mailforge-release/
tar -czf mailforge-release.tar.gz mailforge-release
```

## Install on any Linux server

Point DNS first: `mail.example.com` A record to the server IP.

```bash
tar -xzf mailforge-release.tar.gz
cd mailforge-release
sudo bash install.sh \
  --domain example.com \
  --mail-host mail.example.com \
  --app-host mail.example.com \
  --email admin@example.com \
  --yes
```

Open `https://mail.example.com`.

The installer sets up MySQL/MariaDB, Redis, optional ClamAV, firewall,
the Rust binary, Next.js standalone, Caddy automatic HTTPS, and systemd
services that auto-start on boot:

- `mailforge-engine` — Rust mail/API, API on `127.0.0.1:8000`
- `mailforge-web` — Next.js on `127.0.0.1:3000`
- `caddy` — public HTTPS reverse proxy on 80/443

Public ports: 80, 443, 25, 465, 587, 143, 993, 110, 995.
Internal ports 3000/8000 are not opened in the firewall.

## Check before installing

```bash
bash install.sh --domain example.com --dry-run
```

## Useful commands

```bash
systemctl status mailforge-engine mailforge-web caddy
journalctl -u mailforge-engine -u mailforge-web -u caddy -f
sudo bash install.sh --domain example.com --yes   # upgrade / re-run, keeps secrets+data
```

Options: `--skip-clamav`, `--skip-firewall`, `--no-https` (testing only),
`--binary PATH`, `--web-dir PATH`, `--node-bin PATH`.
