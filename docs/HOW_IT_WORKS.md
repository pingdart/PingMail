# How PingMail Works

PingMail is a native (no-Docker) email & workspace platform split into two cooperating applications:
1. **PingMail Web (`web/`)** — Next.js 15 control plane, setup wizard, admin console, and webmail UI.
2. **MailForge (`mailforge`)** — High-performance Rust mail engine handling SMTP, IMAP, POP3, DKIM/SPF/DMARC, outbound delivery, and mailbox storage.

---

## 1. System Architecture

```mermaid
flowchart LR
    Browser["Browser (/setup, /admin, /webmail)"] --> Caddy["Caddy (HTTP/HTTPS 80/443)"]
    Caddy --> Next["PingMail Web (Next.js :3000)"]
    Next -->|"HTTP REST + JWT + X-Tenant-ID"| MailForge["MailForge Rust Engine (:8000)"]
    Next -->|"Unix Socket IPC (0660 + Token)"| Helper["Restricted Setup Helper (root)"]
    Next --> WebDB[("MySQL: pingmail_web")]
    MailForge --> MailDB[("MySQL: mailforge_db")]
    MailForge --> Redis[("Redis Streams & Cache :6379")]
    MailForge -->|"SMTP 25 / 465 / 587"| Internet["External Mail Servers (MX)"]
    MailForge -->|"IMAPS 993 / POP3S 995"| Clients["Mail Clients"]
```

### Strict Ownership Boundaries
- **`mailforge_db` (owned by MailForge Rust):** tenants, users/mailboxes, domains, DKIM keys, emails, attachments, delivery queue, and API keys. Next.js never writes directly to Rust-owned tables; all mail/domain/bootstrap calls go through [mailforge-client.ts](file:///Volumes/Development/PingMail/web/src/lib/mailforge-client.ts).
- **`pingmail_web` (owned by Next.js):** web-tier workspace, quotas, backups, update tracking, and setup state.
- **Privileged Root Helper ([pingmail-setup-helper.mjs](file:///Volumes/Development/PingMail/scripts/pingmail-setup-helper.mjs)):** runs only when `SETUP_HELPER_ENABLED=true` and `SETUP_HELPER_TOKEN` (>= 32 chars) are set, listening on `/run/pingmail/setup-helper.sock` (`0660`). Browser requests never execute shell commands or see the helper token; all privileged calls go through [setup-helper-client.ts](file:///Volumes/Development/PingMail/web/src/lib/setup-helper-client.ts).

---

## 2. First-Time Server Setup (`/setup`)

Implemented by [ServerSetupWizard.tsx](file:///Volumes/Development/PingMail/web/src/components/ServerSetupWizard.tsx) and `/api/v1/setup/server` ([route.ts](file:///Volumes/Development/PingMail/web/src/app/api/v1/setup/server/route.ts)):

1. **System Preflight:** Inspects OS, CPU, RAM, free disk, SSH port, and listening ports (`22, 80, 443, 25, 465, 587, 143, 993, 110, 995`) + existing MySQL/Redis/ClamAV/Caddy/Firewall services.
2. **MySQL Configuration:** Detects or installs MySQL (with explicit confirmation), then creates two isolated databases and users (`mailforge_db` and `pingmail_web`) using `CREATE DATABASE IF NOT EXISTS` so existing databases are never overwritten.
3. **Required Services & SSH-Safe Firewall:** Installs missing Redis, ClamAV, Firewall (`ufw`/`firewalld`), or Caddy after confirmation, and opens mail/web ports while always allowing the detected SSH port first.
4. **MailForge Configuration:** Writes `/etc/mailforge/mailforge.env` and `/etc/pingmail/web.env` (`0600`, owned by the `mailforge` service user), starts `mailforge-engine` only after MySQL + firewall + env checks pass, and verifies `GET /health`.
5. **Administrator Bootstrap:** Calls `POST /api/v1/setup` → MailForge `POST /api/v1/system/bootstrap`, which uses a single-connection MySQL advisory lock (`GET_LOCK` / `RELEASE_LOCK`) and atomic transaction to create the first organization, tenant, admin user, default folders, and primary domain. Subsequent bootstrap attempts return `409 SETUP_LOCKED`.

Setup state is persisted in `setup-state.json` for reboot recovery, and [setup-session-lock.ts](file:///Volumes/Development/PingMail/web/src/lib/setup-session-lock.ts) prevents concurrent setup sessions.

---

## 3. Admin & Domain Management (`/admin`)

- **Authentication:** `POST /api/v1/auth/login` exchanges credentials with MailForge and stores an `httpOnly` session cookie.
- **Domains & DNS:** `/admin/domains` calls MailForge to generate verification TXT, MX, SPF, DMARC, and DKIM records. DKIM rotation retains the previous public key during DNS propagation.
- **Mailboxes:** `/admin/mailboxes` creates and manages mailboxes on verified domains via `/api/v1/mailboxes`.

---

## 4. Email Flow (`/webmail`, SMTP, IMAP)

- **Outbound Sending:**
  - Webmail (`POST /api/v1/mail/send`) or SMTP Submission (`587` STARTTLS / `465` TLS) authenticates the sender, signs with the domain's DKIM key, enqueues into Redis/MySQL, and delivers via remote MX over SMTP+STARTTLS.
- **Inbound Receiving:**
  - MailForge listens on SMTP (`25` / `2525` in dev), rejects open relays (`550 5.7.1`) and unknown recipients (`550 5.1.1`), deduplicates per-mailbox by `Message-ID`, preserves `In-Reply-To`, `References`, `List-Unsubscribe`, and validated `X-*` headers, allocates an atomic mailbox `uid` (`SELECT next_uid ... FOR UPDATE`), and stores message + attachments.
- **IMAP / POP3 & Webmail:**
  - Mail clients connect via IMAPS (`993`) / POP3S (`995`); Webmail reads folders, inbox, search, and attachments through `/api/v1/mail/*`.
  - **Drafts:** Saved via `POST /api/v1/mail/drafts`, updated via `PATCH /api/v1/mail/drafts/[id]`, and deleted via `DELETE /api/v1/mail/drafts/[id]` with `uid = NULL` until delivery.

---

## 5. Key Commands

### Local Development & Tests (macOS)
```bash
# Run Next.js unit & helper IPC tests
cd web && npm test && npx tsc --noEmit

# Start MailForge + Next.js in local dev mode
cd web && npm run dev
```

### Linux Staging Verification
```bash
sudo bash scripts/verify-p2-staging.sh
sudo systemctl status pingmail-setup-helper mailforge-engine pingmail-web --no-pager
sudo stat -c '%a %U %G %n' /etc/mailforge/mailforge.env /etc/pingmail/web.env
```
