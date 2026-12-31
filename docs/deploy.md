# PingMail Native VPS Deployment Guide (No Docker)

## Requirements
- **Ubuntu 22.04/24.04 or Debian 12** VPS with root/sudo access (2+ GB RAM, 10+ GB disk).
- **Shared / cPanel hosting will NOT work** — PingMail requires systemd, native services, and mail ports (`25`, `465`, `587`, `143`, `993`).
- A domain name (e.g. `example.com`) and mail hostname (e.g. `mail.example.com`).

---

## One-Command Native VPS Install

Download the signed release tarball (`pingmail-<version>-linux-x64.tar.gz`) and its `.sha256` checksum, verify, extract, and run `install.sh`:

```bash
sha256sum -c pingmail-0.1.0-linux-x64.tar.gz.sha256 && mkdir -p /tmp/pingmail-setup && tar -xzf pingmail-0.1.0-linux-x64.tar.gz -C /tmp/pingmail-setup && sudo bash /tmp/pingmail-setup/install.sh
```

To preview preflight checks without making any system changes:
```bash
bash /tmp/pingmail-setup/install.sh --dry-run
```

Database modes:
- `--db-mode local-mysql` (default): installs native `mysql-server` via apt.
- `--db-mode external-mysql`: connects to your external MySQL server.
- `--db-mode sqlite`: single-server SQLite mode (`/var/lib/pingmail/pingmail.sqlite`).

---

## Systemd Services & Paths
- **Install root**: `/opt/pingmail/current` (symlink to `/opt/pingmail/releases/<version>`)
- **Config (secrets, `chmod 600`)**: `/etc/pingmail/pingmail.env`
- **Data**: `/var/lib/pingmail/{mail,attachments,drive,dkim,certs,backups}`
- **Systemd units**:
  - `pingmail-engine.service` (runs as user `pingmail` with `AmbientCapabilities=CAP_NET_BIND_SERVICE` for ports `25/465/587/110/143/993/995`)
  - `pingmail-web.service` (runs Next.js standalone `server.js` as user `pingmail` on `127.0.0.1:3000`)
  - `caddy.service` (automatic Let's Encrypt HTTPS on `80/443` → `127.0.0.1:3000`)
  - `mysql.service` & `redis-server.service`
- **Logs**: `journalctl -u pingmail-web -u pingmail-engine -f` (configure `/etc/systemd/journald.conf` `SystemMaxUse=500M` for rotation).

---

## Required DNS Records

| Type | Name / Host | Value | Notes |
|---|---|---|---|
| `A` | `mail.example.com` | `<VPS_PUBLIC_IP>` | Points mail hostname to your VPS |
| `MX` | `example.com` (or `@`) | `10 mail.example.com` | Inbound mail routing |
| `TXT` (SPF) | `example.com` (or `@`) | `v=spf1 mx a:mail.example.com -all` | Authorizes your server to send |
| `TXT` (DKIM) | `<selector>._domainkey.example.com` | Shown in `/setup` Wizard / Admin → Domains | Cryptographic email signing |
| `TXT` (DMARC) | `_dmarc.example.com` | `v=DMARC1; p=quarantine; rua=mailto:postmaster@example.com` | Policy & reporting |
| `PTR` | `<VPS_PUBLIC_IP>` | `mail.example.com` | **Must be set in your VPS provider's control panel** |

---

## Cloud Provider Notes & Security
- **Outbound Port 25**: AWS EC2, GCP, Azure, DigitalOcean, Vultr, and Hetzner often block outbound port `25` by default. Open a support ticket to unblock port `25` or configure an SMTP smarthost in Admin → System Settings.
- **Reverse DNS (PTR)**: Set your IPv4/IPv6 PTR record to `mail.example.com` in your VPS provider dashboard.
- **Firewall (`ufw`)**: Allow `22, 80, 443, 25, 465, 587, 143, 993` (and optionally `110, 995`). Keep `3306` (MySQL), `6379` (Redis), `3000` (Web), and `8080` (Rust Internal API) bound to `127.0.0.1` only.
- **Fail2ban**: Install `fail2ban` (`sudo apt install fail2ban`) to protect SSH and SMTP/IMAP authentication from brute-force abuse.

---

## Operations Commands

- **Health & Diagnostics (`doctor`)**:
  ```bash
  sudo bash /opt/pingmail/current/scripts/doctor.sh
  ```
- **Backup & Restore**:
  ```bash
  sudo bash /opt/pingmail/current/scripts/backup.sh
  sudo bash /opt/pingmail/current/scripts/backup.sh restore /var/lib/pingmail/backups/pingmail-backup-<timestamp>.tar.gz
  ```
- **Update with Automatic Rollback**:
  ```bash
  sudo bash /opt/pingmail/current/scripts/update.sh /path/to/pingmail-<version>-linux-x64.tar.gz
  ```
- **Uninstall (preserves `/var/lib/pingmail` & `/etc/pingmail` unless `--purge`)**:
  ```bash
  sudo bash /opt/pingmail/current/scripts/uninstall.sh
  ```

---

## Release Packaging Without Source Code
- `scripts/release.sh <version>` builds a native `.tar.gz` containing only Next.js `.next/standalone` + `.next/static` + `public` and the stripped `pingdart-mail-engine` binary, and fails if any `*.ts`, `*.tsx`, `*.rs`, `*.map`, `src/`, or `.git` paths exist.
- **Browser JS Limitation**: Client-side JavaScript delivered to browsers is always downloadable by nature; it ships minified with `productionBrowserSourceMaps: false` (no `.map` files, no original TypeScript), and all secrets, licensing, and mail engine logic stay strictly server-side.
- `docker-compose.yml`, `web/Dockerfile`, and `engine/Dockerfile` in the repository are **dev-only** and are not used in customer deployments.
