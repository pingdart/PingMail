# PingDart Mail — Complete Engineering PRD

**Document Version:** 1.3 (Implementation Baseline)  
**Date:** 29 December 2026  
**Organization:** webpixels.io  
**Product:** PingDart Mail — Self-Hosted Email Server & Webmail Platform  
**Status:** Architecture Finalized  

---

## Executive Summary

**PingDart Mail** is an open-source, self-hosted email hosting platform designed for deployment on customer-owned VPS or dedicated Linux servers via Docker Compose. It combines an audited, high-performance **Rust mail engine** (SMTP, IMAP, POP3, queue/delivery) with a modern **Next.js (App Router + TypeScript)** Control Plane and Webmail application, backed by **MySQL 8** and **Redis**.

### Core Architectural Decision
Retain and audit the existing **Rust mail engine** rather than rewriting working SMTP, IMAP, or POP3 protocol implementations. New engineering effort focuses on:
- The Next.js Control Plane, Admin Dashboard, and Webmail UI.
- A guided, zero-friction Docker installation wizard.
- Automated DNS record generation and live diagnostics.
- Control Plane ↔ Data Plane service contracts and schema alignment.
- Offline-capable edition licensing (Free, Basic, Pro) with a clean MIT core boundary.
- Production readiness (Rspamd, ClamAV, ACME TLS, Prometheus metrics, backup/restore).

| Attribute | Specification |
| :--- | :--- |
| **Product** | Self-hosted email server and webmail |
| **Deployment** | Docker Compose on customer-owned Linux VPS / dedicated server |
| **Frontend / Control Plane** | Next.js (App Router), TypeScript, Tailwind CSS |
| **Mail Engine (Data Plane)** | Existing Rust implementation (SMTP, Submission, IMAP, POP3, Delivery) |
| **Database** | MySQL 8 (`utf8mb4`) |
| **Cache & Queues** | Redis |
| **Reverse Proxy & TLS** | Nginx + Let's Encrypt (ACME) |
| **Editions** | Free, Basic, Pro |
| **Core License** | MIT (proprietary commercial modules/services separated) |

---

## 1. Product Vision & Target Experience

Customers should be able to install PingDart Mail on a fresh VPS, connect one or multiple domains, verify DNS records, provision mailboxes, and start sending and receiving email through a responsive Webmail UI or standard desktop/mobile mail clients — without requiring deep mail-server administration expertise.

### Primary Customer Workflow
```text
Install (Docker) ─▶ Setup Wizard ─▶ Configure Hostname ─▶ Connect Domain
       ─▶ Generate & Verify DNS ─▶ Create Mailboxes ─▶ Send & Receive via Webmail / IMAP / SMTP
```

### Design Principles
1. **Simple Installation:** Single-command Docker Compose bootstrap with an interactive web setup wizard.
2. **Self-Hosted Sovereignty:** No mandatory external email relay or SaaS dependency.
3. **Preserve Proven Engine:** Audit and retain the existing Rust mail engine; avoid duplicate protocol implementations.
4. **Automated DNS Diagnostics:** Generate exact DNS records (including real DKIM keys) and distinguish DNS propagation from actual mail delivery readiness.
5. **Security by Default:** Argon2id password hashing, sanitized HTML email rendering, private internal Docker networks, and strict open-relay prevention.
6. **Offline-Capable Licensing:** Cryptographically signed license tokens verified locally without constant phone-home requirements.
7. **Open-Source Integrity:** Clear separation between the MIT-licensed core and proprietary paid-edition modules.

---

## 2. System Requirements & Non-Functional Targets

### Minimum & Recommended VPS Specifications
| Profile | vCPU | RAM | Disk (SSD/NVMe) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Minimum (Core / Free)** | 1–2 vCPU | 2 GB | 20 GB | Runs core stack without ClamAV |
| **Recommended (Production)** | 2+ vCPU | 4 GB | 40+ GB | Enables Rspamd + ClamAV malware scanning |
| **High Volume** | 4+ vCPU | 8+ GB | 100+ GB | Dedicated volumes for `/data/mail` & `/data/mysql` |

> **Network Prerequisites:** A static public IPv4 (and optional IPv6) address, configurable PTR (reverse DNS) via the VPS provider, and **unblocked outbound TCP port 25** (or an optional external SMTP smarthost relay if the VPS provider blocks port 25).

### Performance & Reliability Targets
- **Webmail Initial Load:** < 1.5 s (cached), inbox list pagination < 200 ms.
- **SMTP Submission / IMAP Response:** < 100 ms for auth and folder listing under normal load.
- **Default Limits (Configurable):** 25 MB max message size (with attachments), 50 recipients per message, configurable per-mailbox quotas.
- **Zero-Data-Loss Upgrades:** Forward-only versioned database migrations; setup and schema migrations are strictly separated.

---

## 3. Product Architecture

The platform is split into two cleanly decoupled layers communicating via **MySQL 8**, **Redis**, shared persistent storage, and an authenticated **Internal Service API**.

### A. Control Plane (Next.js App + Background Workers)
- Setup wizard and initial system bootstrap
- Administrator dashboard & server monitoring
- Domain & DNS automation/diagnostics engine
- Mailbox, alias, forwarding, and user/RBAC management
- License activation, local verification, and entitlement enforcement
- Webmail UI & REST API (`/api/v1`)
- Realtime WebSocket notifications

### B. Data Plane (Existing Rust Mail Engine)
- SMTP server (port 25) & SMTP submission (ports 465/587)
- IMAP4rev1 (ports 143/993) with IDLE support & POP3 (ports 110/995)
- MIME parsing, header encoding, Message-ID generation, and attachment extraction
- Mail delivery queue, exponential backoff retries, bounce processing, and DKIM signing
- Mailbox storage & quota enforcement

### C. Control Plane ↔ Data Plane Integration Contract
To avoid split-brain state between Next.js and the Rust engine:
1. **Shared Source of Truth (MySQL 8):** Both layers read/write canonical domain, mailbox, DKIM metadata, and message index tables using a single versioned migration pipeline.
2. **Event & Cache Bus (Redis):**
   - Control Plane publishes invalidation/reload events (e.g., `domain:updated`, `mailbox:suspended`, `dkim:rotated`, `license:updated`) so the Rust engine updates in-memory caches immediately without restarts.
   - Rust engine publishes realtime events (e.g., `mail:received`, `mail:delivery_status`) to Redis Pub/Sub for WebSocket push to Webmail clients.
3. **Internal Service API (Port 8080, Private Network Only):** Authenticated via a shared internal HMAC/JWT secret (`INTERNAL_API_SECRET`) for synchronous operations such as queue inspection, manual queue retry, health probes, and Webmail message submission handoff.
4. **Shared Volumes:** Both layers mount `/data/mail`, `/data/attachments`, `/data/dkim`, and `/data/certs` with consistent UID/GID permissions.

### Architecture Diagram
```text
                                 INTERNET
                                    │
                            DNS / MX / PTR
                                    │
                            NGINX / TLS Proxy
                      ┌─────────────┴─────────────┐
                      │                           │
               Next.js App                  Rust Mail Engine
          (Control Plane & Webmail)      (SMTP / IMAP / POP3 / Queue)
                      │                           │
               REST API / WS             Internal API (:8080)
                      └─────────────┬─────────────┘
                                    │
                       Private Docker Network
              ┌─────────────────────┼─────────────────────┐
              │                     │                     │
           MySQL 8                Redis          Persistent Storage
     (Metadata, Users,       (Cache, Pub/Sub,     (/data/mail, /dkim,
      Domains, Licenses)      Job Queues)          /attachments, /certs)

  Optional / External Services:
  ├── Rspamd (Spam filtering)           ├── ACME / Let's Encrypt (TLS)
  ├── ClamAV (Antivirus scanning)       ├── DNS Provider APIs (Cloudflare, etc.)
  ├── Backup Storage (S3 / Local)       └── PingDart License Service
```

---

## 4. Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Next.js (App Router), TypeScript, Tailwind CSS, reusable UI component library |
| **Backend API** | Next.js Route Handlers (`/api/v1`) |
| **Mail Engine** | Existing Rust mail server |
| **Database** | MySQL 8 |
| **Cache & Event Bus** | Redis |
| **Realtime** | WebSockets (via Redis Pub/Sub bridge) |
| **Reverse Proxy & TLS** | Nginx + Let's Encrypt (ACME HTTP-01 / DNS-01) |
| **Spam & Antivirus** | Rspamd, ClamAV (profile-gated) |
| **Containerization** | Docker & Docker Compose (with service profiles) |
| **Observability** | Prometheus-compatible `/metrics`, structured JSON logs |

---

## 5. Installation & Setup Wizard

Installation must be Docker-based and executable via a single bootstrap command on a clean Linux VPS.

### Installation Sequence

1. **Step 1 — Environment Validation**
   - Verify OS compatibility, Docker Engine, Docker Compose, CPU/RAM, and available disk space.
   - Detect public IPv4/IPv6 addresses, check required inbound ports (`25, 80, 443, 465, 587, 993, 995`), and test **outbound port 25** reachability (warning if blocked by the VPS provider and offering smarthost configuration).
   - Validate DNS hostname resolution.

2. **Step 2 — Initial Configuration**
   - Collect server hostname, mail hostname (e.g., `mail.company.com`), administrator email, administrator password, time zone, database configuration, and storage path.

3. **Step 3 — Generate Configuration & Secrets**
   - Generate `.env`, `docker-compose.yml` overrides, database/Redis/Rust engine configs, TLS config, and cryptographically random internal credentials (`MYSQL_PASSWORD`, `REDIS_PASSWORD`, `INTERNAL_API_SECRET`, `SESSION_SECRET`).
   - **Security Rule:** Generated secrets must never be printed to stdout or public logs.

4. **Step 4 — Database Initialization**
   - Verify MySQL connectivity, create initial schema, execute forward-only versioned migrations, create the first administrator user, and seed system settings.
   - **Database Safety Rule:** Initial installation SQL must **never** execute destructive `DROP TABLE` statements against an existing database. Setup and schema migrations must remain strictly separate operations.

5. **Step 5 — Start & Verify Services**
   - Start `pingdart-mysql`, `pingdart-redis`, `pingdart-mail-engine`, `pingdart-web`, `pingdart-worker`, `pingdart-nginx`, and enabled optional profiles; verify `/api/v1/server/health`.

6. **Step 6 — Installation Complete**
   - Display Admin Login URL, Webmail URL, server hostname, service health summary, and next-step DNS setup instructions.
   - Lock the Setup Wizard permanently once initialized (re-accessible only via CLI recovery flag).

---

## 6. Domain Management & DNS Automation Engine

### Domain Management Capabilities
- Add, suspend, and delete domains (subject to active license domain limits).
- Set default domain; enable or disable inbound/outbound mail per domain.
- Verify domain ownership via TXT token or DNS check.
- View generated DNS records, domain health, mailbox count, and storage usage.

### Domain Readiness Workflow
```text
Add Domain ─▶ Validate Format ─▶ Generate DNS Records & DKIM Keypair
    ─▶ Check Public DNS ─▶ Verify Ownership ─▶ Validate MX / SPF / DKIM / DMARC
    ─▶ Check PTR (FCrDNS) & TLS ─▶ Domain Ready
```
> **Readiness Distinction:** The UI must clearly separate **DNS Propagation** (records visible in public resolvers) from **Email Delivery Readiness** (valid MX resolution, matching PTR/FCrDNS, valid TLS certificate, and active DKIM key).

### Supported DNS Records
| Record | Purpose | Example (`company.com` / `mail.company.com`) |
| :--- | :--- | :--- |
| **A** | Mail hostname IPv4 | `mail.company.com -> SERVER_IPv4` |
| **AAAA** | Mail hostname IPv6 (if enabled) | `mail.company.com -> SERVER_IPv6` |
| **MX** | Incoming mail routing | `company.com -> 10 mail.company.com` |
| **SPF** | Sending authorization | `v=spf1 mx ip4:SERVER_IPv4 -all` |
| **DKIM** | Cryptographic email signing | `default._domainkey.company.com -> v=DKIM1; k=rsa; p=<ACTUAL_PUBKEY>` |
| **DMARC** | Authentication & reporting policy | `_dmarc.company.com -> v=DMARC1; p=quarantine; rua=mailto:dmarc@company.com` |
| **PTR** | Reverse DNS (configured at VPS host) | `SERVER_IPv4 -> mail.company.com` |
| **SRV** | Optional client autodiscovery | `_imaps._tcp.company.com`, `_submission._tcp.company.com` |
| **CAA** | Certificate authority restriction | `company.com -> 0 issue "letsencrypt.org"` |

### DNS Checker & Automation Rules
- **DKIM Generation:** Generate real RSA-2048 (or Ed25519) keypairs on the server; store private keys securely in `/data/dkim` (referenced in `dkim_keys`); never display placeholder values.
- **DNS Diagnostics:** Query authoritative/public resolvers, validate SPF syntax, detect multiple SPF records (RFC 7208 violation), validate DKIM public keys, validate DMARC syntax, verify MX target A/AAAA resolution, check PTR forward-confirmation, and surface actionable remediation steps with manual recheck.
- **DNS Checking vs. Modification:** V1 automatically generates and verifies records. Automated DNS record *modification* requires an authorized DNS provider API integration (e.g., Cloudflare, Route53, DigitalOcean). PTR records must be configured through the customer's VPS provider.

---

## 7. Mailbox Management

### Supported Operations
- Create, update, suspend, activate, and delete mailboxes.
- Reset passwords, adjust storage quotas, and view real-time usage (used/available MB, message count, last login, status).
- Configure aliases, catch-all rules, forwarding addresses, autoresponders (vacation replies), and delegated mailbox permissions.

### Mailbox Payload & Credential Security
```json
{
  "email": "admin@company.com",
  "display_name": "Company Administrator",
  "password": "secure-password",
  "domain_id": "domain-uuid",
  "quota_mb": 5120,
  "status": "active"
}
```
- Passwords must only be accepted over TLS, hashed with **Argon2id**, and **never** returned by any API endpoint.
- The Rust mail engine (SMTP/IMAP/POP3) and Webmail login must authenticate against the same hashed credential store.

---

## 8. Webmail Application

The Webmail client is the primary end-user interface, designed for speed, accessibility, and security.

### Core Modules
1. **Folders:** Inbox, Sent, Drafts, Archive, Spam, Trash, Starred, Important, and custom user folders.
2. **Composer:** To/CC/BCC, Subject, rich-text (HTML + plain-text fallback), attachments, inline images, signatures, draft autosave, Reply / Reply All / Forward, and Schedule Send (future).
3. **Message Viewer:**
   - **Strict HTML Sanitization:** Render HTML emails inside a sandboxed/isolated container with DOM sanitization, stripping scripts/event handlers and blocking remote tracking pixels/images by default (with explicit user opt-in).
   - Attachment preview & download, raw header inspection, mark read/unread, move to folder, and report spam (feeds Rspamd learning).
4. **Search, Contacts & Settings:**
   - Full-text and header search (sender, subject, date range, has attachment).
   - Contacts management.
   - User settings: profile, password, MFA, signatures, display name, language, time zone, light/dark theme, inbox density, forwarding, sieve-like filters, and active sessions.
   - Calendar integration (future).

### Webmail Layout Reference
```text
┌─────────────────────────────────────────────────────────────┐
│ PingDart Mail          [ Search Mail... ]         [Profile] │
├──────────────┬──────────────────────┬───────────────────────┤
│ + Compose    │ Inbox (12)           │ Subject Line          │
│              │                      │ From: sender@ex.com   │
│ • Inbox      │ [ ] Sender A   10:42 │ To: you@company.com   │
│ • Sent       │     Subject preview… │                       │
│ • Drafts     │ [ ] Sender B   09:15 │ Sanitized Email Body  │
│ • Archive    │     Subject preview… │                       │
│ • Spam       │                      │ [Attachments]         │
│ • Trash      │                      │ [Reply] [Fwd] [Move]  │
└──────────────┴──────────────────────┴───────────────────────┘
```

### UX & Accessibility Requirements
- Responsive desktop and mobile layouts, light and dark themes, keyboard shortcuts, WCAG-accessible components, cursor-based pagination, and WebSocket-driven realtime updates.

---

## 9. Mail Engine Requirements (Rust Data Plane)

The existing Rust mail engine is the core data-plane foundation. **Do not rewrite working SMTP, IMAP, or POP3 implementations.** Begin with a structured compatibility and security audit.

### Protocol & Processing Audit Checklist
- **SMTP / Submission:** ESMTP, AUTH (PLAIN/LOGIN), STARTTLS, implicit TLS (465), open-relay prevention, message size enforcement, DKIM signing.
- **IMAP:** AUTH, folder CRUD, message flags (`\Seen`, `\Flagged`, `\Deleted`, `\Draft`), `UIDVALIDITY` / `UIDNEXT` persistence, `IMAP IDLE` push notifications.
- **POP3:** AUTH, `STAT`, `LIST`, `RETR`, `DELE`, TLS/STARTTLS.
- **MIME & Storage:** Multipart MIME parsing, RFC 2047 header encoding/decoding, `Message-ID` generation, attachment storage integrity.

### Delivery Queue & Reliability Requirements
- **Delivery Semantics:** External SMTP delivery is explicitly **at-least-once** (if a remote MTA accepts `DATA` and the connection drops before `250 OK`, a retry may occur). Internal queue processing enforces strict duplicate-dispatch prevention.
- **Retry & Exponential Backoff:** Persistent delivery queue with configurable retry schedule (e.g., `1m → 5m → 15m → 1h → 4h → 12h`), configurable max attempts/TTL (e.g., 72 hours), and automatic transition to a **Dead-Letter Queue (DLQ)** for inspection and manual retry.
- **Queue Leases & Fencing:** In-flight jobs use bounded leases (`locked_at`, `lock_expires_at`, `worker_id`, and a monotonic `lease_epoch` fencing token) with periodic heartbeat renewal for slow/large transfers. Every state transition (`UPDATE mail_queue ... WHERE id = ? AND lease_epoch = ?`) checks the fencing token so a stalled worker resuming after lease expiry cannot overwrite a newer worker's state.
- **DB-Enforced Idempotency:** Enforce a database `UNIQUE` constraint on `(message_id, recipient)` in `mail_queue` (not just application logic) combined with atomic state transitions (`pending → delivering → delivered | failed`).
- **Bounce Processing:** Automated DSN (Delivery Status Notification) generation for permanent failures (`5xx`) and structured parsing/classification of inbound bounces.
- **Message Trace IDs:** Every inbound, submitted, and queued message is assigned a correlation `trace_id` propagated across SMTP logs, queue attempts, Webmail status, and `/api/v1/server/logs`.

### External Service Integrations
- **Rspamd:** Milter/HTTP integration for spam scoring, greylisting, and ham/spam training.
- **ClamAV:** Optional malware scanning on inbound/outbound attachments (profile-gated due to RAM footprint).
- **ACME / Let's Encrypt:** Automated certificate issuance and renewal shared across Nginx and Rust TLS listeners (SMTP/IMAP/POP3) with zero-downtime reload.
- **Prometheus:** `/metrics` endpoint exposing protocol, queue, and delivery telemetry.

---

## 10. Administration Dashboard

The Admin Dashboard provides single-pane operational visibility and control:
- **KPIs:** Total domains, total mailboxes (active/suspended), storage usage, inbound/outbound message volume, delivery failures, SMTP queue depth.
- **System Health:** CPU, memory, disk usage, container/service health, TLS certificate expiry, and license status.
- **Admin Modules:** Overview, Domains, DNS Checker, Mailboxes, Aliases, Distribution Lists, Shared Mailboxes, Mail Queues (inspect/retry/purge), Mail Logs, Security, Server Settings, Backups, Users & Roles, Licensing, and Audit Logs.

---

## 11. Editions & License Management

### Edition Feature Matrix
| Capability | Free | Basic | Pro |
| :--- | :---: | :---: | :---: |
| **Domains** | 1 | Configurable (e.g. 10) | High / Configurable (e.g. 50+) |
| **Mailboxes** | Basic limit | Configurable | High / Configurable |
| **Webmail & SMTP/IMAP/POP3** | ✓ | ✓ | ✓ |
| **DNS Checker & Basic DKIM/SPF/DMARC** | ✓ | ✓ | ✓ |
| **Aliases & Forwarding** | — | ✓ | ✓ |
| **Email Migration Tools** | — | ✓ | ✓ |
| **REST API Access** | — | ✓ | ✓ |
| **Backup & Restore Management** | — | ✓ | Advanced + Automated |
| **Monitoring & Audit Logs** | Basic | Extended | Advanced + Detailed Audit |
| **Advanced Queue Management & Support** | — | — | ✓ |

> **Configuration Rule:** Exact numerical limits (domains, mailboxes) and pricing must be centrally configured via signed license entitlements rather than hardcoded.

### Licensing Architecture & Security
```text
Customer Instance ─▶ Activation Request ─▶ PingDart License API
       │                                           │
       ◀────────── Signed License Token (Ed25519) ─┘
       │
       ▼
Local Public-Key Verification ─▶ Edition + Entitlements ─▶ Feature Access Control
```
- **Offline Verification:** Tokens are signed with an Ed25519 private key (retained on the PingDart License Server) and verified locally using the embedded public key.
- **Lifecycle:** Supports activation limits, installation fingerprinting, expiry, revocation, upgrades/downgrades, and a configurable **offline grace period** (e.g., 14 days) during license-service outages.

### License Token Data Model
```json
{
  "license_id": "license-uuid",
  "license_key": "PD-XXXX-XXXX",
  "edition": "pro",
  "status": "active",
  "max_domains": 50,
  "max_mailboxes": 1000,
  "expires_at": null,
  "features": [
    "multi_domain",
    "backup",
    "advanced_monitoring",
    "api_access"
  ]
}
```

### Open-Source Licensing Boundary
The core platform is **MIT-licensed**. Because MIT grants broad commercial and modification rights over MIT-licensed code, paid editions (**Basic**, **Pro**) must not restrict rights already granted on the MIT core. Instead, paid editions deliver value through clearly separated proprietary modules, commercial integrations, automated migration/backup plugins, hosted services, and priority support under separate commercial terms.

---

## 12. REST API Specification

**Base URL:** `/api/v1`  
All management endpoints enforce authentication, RBAC authorization, schema validation, rate limiting, and audit logging. List endpoints support cursor/page pagination (`limit`, `cursor`) and filtering.

### Endpoint Summary

#### Authentication
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `POST` | `/auth/login` | Authenticate user and issue session |
| `POST` | `/auth/logout` | Revoke current session |
| `POST` | `/auth/refresh` | Refresh session token |
| `GET` | `/auth/me` | Get authenticated user & permissions |
| `POST` | `/auth/forgot-password` | Initiate password reset |
| `POST` | `/auth/reset-password` | Complete password reset |

#### Domains & DNS
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/domains` | List domains |
| `POST` | `/domains` | Create domain |
| `GET` | `/domains/:id` | Get domain details |
| `PATCH` | `/domains/:id` | Update domain settings |
| `DELETE` | `/domains/:id` | Delete domain |
| `POST` | `/domains/:id/dns/generate` | Generate expected DNS records & DKIM key |
| `GET` | `/domains/:id/dns` | Get expected DNS records |
| `POST` | `/domains/:id/dns/check` | Trigger live DNS verification |
| `GET` | `/domains/:id/dns/status` | Get latest DNS verification status |

#### Mailboxes
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/mailboxes` | List mailboxes |
| `POST` | `/mailboxes` | Create mailbox |
| `GET` | `/mailboxes/:id` | Get mailbox details |
| `PATCH` | `/mailboxes/:id` | Update mailbox (display name, quota, etc.) |
| `DELETE` | `/mailboxes/:id` | Delete mailbox |
| `POST` | `/mailboxes/:id/suspend` | Suspend mailbox |
| `POST` | `/mailboxes/:id/activate` | Activate mailbox |
| `POST` | `/mailboxes/:id/reset-password` | Reset mailbox password |
| `GET` | `/mailboxes/:id/usage` | Get mailbox storage & message usage |

#### Webmail
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/mail/folders` | List folders & unread counts |
| `GET` | `/mail/messages` | List messages (paginated by folder) |
| `GET` | `/mail/messages/:id` | Read full message & metadata |
| `POST` | `/mail/send` | Send email (supports `Idempotency-Key`) |
| `POST` | `/mail/drafts` | Save new draft |
| `PATCH` | `/mail/drafts/:id` | Update existing draft |
| `DELETE` | `/mail/messages/:id` | Move to trash or permanently delete |
| `POST` | `/mail/messages/:id/read` | Mark read / unread |
| `POST` | `/mail/messages/:id/star` | Star / unstar message |
| `POST` | `/mail/messages/:id/move` | Move message to target folder |
| `GET` | `/mail/search` | Search messages |
| `POST` | `/mail/attachments` | Upload attachment |

#### Server & Operations
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/server/health` | Aggregate service health |
| `GET` | `/server/metrics` | Prometheus / JSON metrics |
| `GET` | `/server/services` | Individual container/daemon status |
| `GET` | `/server/queues` | Inspect outbound mail queue |
| `POST` | `/server/queues/:id/retry` | Retry queued message delivery |
| `GET` | `/server/logs` | Query structured mail & system logs |
| `GET` | `/server/storage` | Volume and storage breakdown |

#### Licensing
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `POST` | `/license/activate` | Activate license key |
| `GET` | `/license/status` | Get current license state |
| `POST` | `/license/refresh` | Refresh signed token |
| `POST` | `/license/deactivate` | Deactivate installation |
| `GET` | `/license/features` | List active edition entitlements |

---

## 13. API Schemas & Error Standard

### Create Domain
**Request (`POST /api/v1/domains`):**
```json
{
  "domain": "company.com",
  "verify_ownership": true
}
```
**Response (`201 Created`):**
```json
{
  "success": true,
  "data": {
    "id": "domain-uuid",
    "domain": "company.com",
    "status": "pending_dns",
    "dns_status": "not_verified"
  }
}
```

### Create Mailbox
**Request (`POST /api/v1/mailboxes`):**
```json
{
  "domain_id": "domain-uuid",
  "email": "sales@company.com",
  "display_name": "Sales Team",
  "password": "secure-password",
  "quota_mb": 5120
}
```
**Response (`201 Created`):**
```json
{
  "success": true,
  "data": {
    "id": "mailbox-uuid",
    "email": "sales@company.com",
    "status": "active",
    "quota_mb": 5120
  }
}
```

### DNS Verification Response (`GET /api/v1/domains/:id/dns/status`)
```json
{
  "success": true,
  "data": {
    "domain": "company.com",
    "checks": {
      "a": "pass",
      "mx": "pass",
      "spf": "pass",
      "dkim": "pending",
      "dmarc": "pass",
      "ptr": "fail"
    },
    "overall_status": "incomplete"
  }
}
```

### Standardized Error Response
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid mailbox quota specified.",
    "details": [
      { "field": "quota_mb", "reason": "Must be a positive integer within license limits." }
    ],
    "request_id": "req-9f8e7d6c-5b4a"
  }
}
```

---

## 14. Database Architecture

Use **MySQL 8** with `utf8mb4_unicode_ci` collation, UUID identifiers, and forward-only versioned migrations (`schema_migrations`).

### Core Tables by Domain
- **Authentication & RBAC:** `users`, `user_sessions`, `roles`, `permissions`, `role_permissions`, `user_roles`, `password_reset_tokens`, `mfa_credentials`
- **Domain & DNS:** `domains`, `domain_dns_records`, `domain_verifications`, `domain_settings`, `dkim_keys`
- **Mailbox Management:** `mailboxes`, `mailbox_aliases`, `mailbox_forwarding`, `mailbox_quotas`, `mailbox_permissions`, `mailbox_usage`
- **Email & Webmail:** `mail_folders` (with IMAP `uid_validity`, `uid_next`), `messages`, `message_flags`, `message_attachments`, `message_recipients`, `contacts`, `email_signatures`, `email_filters`
- **Mail Processing:** `mail_queue`, `mail_delivery_attempts`, `mail_bounces`, `mail_events`
- **Licensing:** `licenses`, `license_activations`, `license_entitlements`, `license_audit_logs`
- **Infrastructure:** `server_settings`, `service_health`, `backup_jobs`, `audit_logs`, `system_notifications`, `schema_migrations`

### Storage Architecture
- **Metadata vs. Blobs:** Store structured metadata, search indices, ownership, and IMAP UIDs in MySQL 8. Store raw RFC 5322 message bodies and large attachments in persistent filesystem storage (`/data/mail`, `/data/attachments`) referenced by content hash or storage key.
- **Boundary Enforcement:** Every mailbox and message query must enforce `user_id` / `mailbox_id` and `domain_id` ownership boundaries.

### Database Table Ownership & Write Boundaries
To prevent uncontrolled dual-writer race conditions between the Control Plane (Next.js) and Data Plane (Rust), every table has a strict single-writer or coordinated-write contract:

| Ownership | Tables | Write & Transaction Rules |
| :--- | :--- | :--- |
| **Next.js Control Plane (Authoritative Writer)** | `users`, `user_sessions`, `roles`, `permissions`, `role_permissions`, `user_roles`, `password_reset_tokens`, `mfa_credentials`, `domains`, `domain_dns_records`, `domain_verifications`, `domain_settings`, `dkim_keys`, `mailboxes`, `mailbox_aliases`, `mailbox_forwarding`, `mailbox_quotas`, `mailbox_permissions`, `contacts`, `email_signatures`, `email_filters`, `licenses`, `license_activations`, `license_entitlements`, `license_audit_logs`, `server_settings`, `backup_jobs`, `audit_logs`, `system_notifications`, `schema_migrations` | Rust reads these tables (or caches via Redis invalidation) and never mutates them. |
| **Rust Mail Engine (Authoritative Writer)** | `mail_queue`, `mail_delivery_attempts`, `mail_bounces`, `mail_events`, `mailbox_usage`, `service_health` | Rust owns queue state transitions, delivery attempts, and authoritative quota/usage counters. Next.js reads for display and triggers actions (e.g., queue retry) via the Internal Service API (`:8080`). |
| **Coordinated Shared Tables** | `mail_folders`, `messages`, `message_flags`, `message_attachments`, `message_recipients` | **Authoritative writer:** Rust Mail Engine owns `mail_folders` (`uid_validity`, `uid_next`), `messages`, `message_attachments`, and `message_recipients`. Webmail mutations (drafts, flag updates, folder moves) route through the Rust Internal Service API (`:8080`) or execute inside scoped transactions that respect Rust's `uid_next` lock order, preventing dual-writer races. |

---

## 15. Security Requirements

- **Authentication:** Argon2id password hashing, HTTP-only `Secure` `SameSite` session cookies (or short-lived JWT + refresh rotation), TOTP MFA with recovery codes, login rate limiting, account lockout, and session revocation.
- **API Security:** RBAC enforcement on every route, CSRF protection for cookie-authenticated endpoints, strict CORS allowlists, Zod/schema request validation, per-IP/user/mailbox rate limiting (authentication and outbound sending), and immutable security audit logging.
- **SSRF Protection:** All outbound network fetches performed by the server—including DNS diagnostics, webhook/provider calls, and any Webmail remote-image proxy—must validate resolved IPs and block private/reserved ranges (RFC 1918, `127.0.0.0/8`, `169.254.0.0/16`, IPv6 ULA/link-local, and **IPv4-mapped IPv6 `::ffff:0:0/96`**), block non-HTTP/DNS schemes, **re-validate HTTP redirect targets**, and **connect directly to the validated IP** (preventing DNS rebinding and TOCTOU races between validation and connection).
- **Mail Security:** Mandatory TLS for submission/IMAP/POP3, strict open-relay prevention (verified via automated SMTP open-relay tests), DKIM signing, SPF/DMARC verification, Rspamd spam filtering, ClamAV malware scanning, message size & attachment type limits, and outbound abuse/rate detection.
- **HTML & Webmail Security:** Strict DOM sanitization and CSP isolation for rendered emails; block remote images/tracking by default.
- **Infrastructure & Secrets Rotation:** Private Docker bridge networks (MySQL, Redis, and Rust internal API `:8080` are never bound to public interfaces), encrypted backups, zero secret logging, and zero-downtime rotation for `INTERNAL_API_SECRET`, `SESSION_SECRET`, DB/Redis credentials, and DKIM keys using **key identifiers (`kid`)**, **overlapping key validity windows**, graceful config/signal reload, and documented rollback to the previous active `kid` if rotation fails.

---

## 16. Backup, Recovery & Upgrade Safety

### Consistent Backup & Recovery
- **Snapshot Coordination Protocol:** Because `mysqldump --single-transaction` does not atomically snapshot external filesystem blobs, backups must coordinate database and storage snapshots using a **quiescence or snapshot protocol** (briefly pausing new queue/storage writes or taking atomic filesystem snapshots alongside the DB dump, with content-addressed immutable mail blobs) across MySQL 8, `/data/mail`, `/data/attachments`, `/data/dkim` (private keys), `.env`/config, and license state.
- **Capabilities:** Scheduled and manual backups, configurable retention policies, encryption at rest, checksum/integrity verification, and a guided Restore Wizard.
- **Release Gate:** Full end-to-end backup-to-restore verification on a clean VPS must pass prior to production release—explicitly verifying restored messages, attachments, DKIM keys, `mailbox_usage` counters, and IMAP `UIDVALIDITY`/`UIDNEXT` state (not merely DB import success).

### Upgrade & Migration Safety
- **Versioned Images:** Production deployments must pin explicit semantic version tags (e.g., `pingdart/web:1.2.0`), never mutable `:latest` tags.
- **Database Migration Policy:**
  - **Forward-only versioned migrations** (`schema_migrations`); **no automatic destructive `DOWN` migrations**.
  - Pre-flight migration compatibility checks verify schema version before starting new application containers.
- **Pre-Upgrade Snapshots & Rollback:** Every upgrade workflow automatically creates a coordinated pre-upgrade MySQL + mail storage snapshot. Rollback is performed via the verified **restore-based rollback procedure** (restoring the pre-upgrade snapshot and previous pinned image tag).
- **Storage & Config Compatibility:** Changes to `.env` keys or `/data/mail` layout must remain backward-compatible across minor releases or include an explicit, idempotent upgrade step.

---

## 17. In-App Automatic Updates & Minimal-Downtime Deployment

### 17.1 Objective
PingDart Mail must support application updates directly from the Admin Dashboard without requiring administrators to manually restart the server or execute Docker commands. The update system must minimize service interruption, preserve mail delivery reliability, and protect existing customer data.

> **Deployment Limitation:** A single-instance installation cannot guarantee zero-downtime service while replacing its only running process; strict zero-downtime requires redundant service instances and load-balanced traffic routing. Single-server installations provide **controlled container replacement** and **graceful connection draining** for minimal-downtime upgrades.

### 17.2 Update Management UI
**Admin Dashboard → System → Updates** must provide:
- Current installed version and latest available version
- Update availability status, release notes/changelog, and security update indicators
- Component and Docker image version breakdown
- Database migration compatibility check
- Live update download progress and installation progress
- Update history, failure diagnostics, and previous version recovery information

### 17.3 Update Lifecycle & State Persistence
1. Check the official signed update manifest over HTTPS. The manifest must specify release version, **immutable image digests (`sha256:...`)**, supported upgrade paths, minimum compatible version, and expected migration range.
2. Validate the release signature against the embedded trusted public key, version ordering, and edition/license compatibility.
3. Download Docker images **pinned by immutable digest** in the background and verify image signatures and checksums.
4. Run pre-upgrade system resource, disk space, Docker health, and migration compatibility checks.
5. Create automatic coordinated pre-upgrade backups (MySQL + mail storage + DKIM + config).
6. Acquire a **database migration lock** (ensuring only a single migration runner can execute) and run forward-only, backward-compatible migrations.
7. Start updated containers and run health and readiness probes before switching traffic.
8. Switch traffic (Nginx graceful reload) and drain old service connections.
9. Verify application and mail-engine functionality (Webmail, SMTP, IMAP, POP3).
10. Retain previous images and recovery snapshot; mark the update successful.

> **Interrupted Update Recovery:** Persist every update state transition (`checking → downloading → backed_up → migrating → switching → verifying → completed | failed`) to persistent storage so the update manager can safely resume or recover after a VPS reboot.

### 17.4 Minimal-Downtime Requirements & Component Behavior
- Do not restart the entire Docker Compose stack unnecessarily; do not restart **MySQL** or **Redis** when their configuration and version do not require it.
- Preserve existing authenticated Webmail sessions where compatible.
- Never remove previous working Docker images before post-upgrade verification passes.

| Component | Update Behavior |
| :--- | :--- |
| **Next.js Web Application** | Replace container after readiness probe passes; minimal session interruption |
| **Rust Mail Engine** | Graceful shutdown and connection draining |
| **SMTP** | Finish in-flight transactions or safely recover queued delivery via leases |
| **IMAP / POP3** | Gracefully drain connections; clients reconnect automatically |
| **Background Workers** | Finish active tasks or release `lease_epoch` jobs safely |
| **MySQL 8** | Avoid unnecessary restarts |
| **Redis** | Avoid unnecessary restarts |
| **Nginx** | Reload configuration gracefully without dropping active connections |

### 17.5 Update Failure & Recovery Boundaries
If an update fails at any stage:
- Prevent traffic from reaching unhealthy updated containers.
- Preserve diagnostic logs, update state, and migration status.
- **Distinguish application-image rollback from full snapshot restoration:**
  - **Application-Image Rollback:** Restore the previous verified Docker image digest automatically where schema-compatible.
  - **Database & Mail-Storage Restoration:** **Never automatically restore an old pre-upgrade snapshot if the new version has already accepted emails**, as doing so would silently discard newly received mail. Snapshot restoration requires explicit administrator confirmation and/or post-snapshot mail reconciliation.
- Never execute destructive automatic database `DOWN` migrations.
- Surface a clear failure reason and guided recovery action in the Admin Dashboard.

### 17.6 Update Security
- Communicate with the update manifest service exclusively over HTTPS.
- Verify signed release manifests and immutable Docker image digests/signatures against a trusted public key; reject untrusted update sources.
- Protect all update operations with administrator authentication and MFA, record actions in the audit log, and enforce a concurrency lock so two update jobs cannot run simultaneously.
- Never expose release or license signing private keys in customer installations.

### 17.7 Update APIs
All update endpoints require administrator authentication + MFA, audit logging, and update-job locking:
- `GET /api/v1/system/updates` — Current version and available update summary
- `GET /api/v1/system/updates/check` — Trigger manifest check
- `POST /api/v1/system/updates/download` — Pull and verify versioned images
- `POST /api/v1/system/updates/install` — Execute pre-upgrade backup, migrations, and container replacement
- `GET /api/v1/system/updates/status` — Live download/install progress
- `GET /api/v1/system/updates/history` — Past update attempts and diagnostics
- `POST /api/v1/system/updates/recovery` — Roll back to previous verified image/snapshot

### 17.8 Update Acceptance Criteria
1. Administrators can check for and initiate updates from the dashboard without manual server/Docker restarts.
2. Docker images are downloaded and signature/checksum-verified before installation.
3. Database migrations are forward-only and compatibility-checked.
4. Existing mail queues survive updates, and workers recover leased jobs safely.
5. Readiness checks prevent traffic from routing to unhealthy containers.
6. Failures preserve diagnostics, retain previous images, and allow recovery without destructive `DOWN` migrations.
7. Post-upgrade SMTP, IMAP, POP3, and Webmail health are verified automatically.
8. Update operations are authenticated (with MFA), audited, and lock-protected; upgrade downtime is measured during release testing.

---

## 18. Monitoring & Logging

### Prometheus Metrics
- **Protocols:** Active SMTP/IMAP/POP3 connections, auth failures, messages received/sent.
- **Queue:** Queue depth, delivery latency, retry rate, DLQ count, bounce rate.
- **System:** CPU, memory, disk usage, and storage growth rate.

### Alert Conditions
- SMTP or IMAP service unavailable
- Disk usage > 85% or rapid mail queue growth
- DNS/PTR regression or TLS certificate expiry (< 14 days)
- Backup failure, license expiry, or suspicious login activity

### Structured Logging
- JSON logs filterable by `domain`, `mailbox`, `message_id`, and time range.
- **PII/Secret Redaction:** Never log passwords, session tokens, DKIM private keys, or complete private email bodies.

---

## 19. Docker Deployment Architecture

### Containers & Compose Profiles
| Container | Role | Profile |
| :--- | :--- | :--- |
| `pingdart-web` | Next.js Control Plane & Webmail | Core (always) |
| `pingdart-mail-engine` | Rust SMTP / IMAP / POP3 / Delivery | Core (always) |
| `pingdart-worker` | Background DNS, backup & queue jobs | Core (always) |
| `pingdart-mysql` | MySQL 8 database | Core (always) |
| `pingdart-redis` | Cache, Pub/Sub & job queue | Core (always) |
| `pingdart-nginx` | Reverse proxy & ACME TLS termination | Core (always) |
| `pingdart-rspamd` | Spam filtering | `security` (recommended) |
| `pingdart-clamav` | Antivirus scanning (requires ~1.5 GB RAM) | `security` (optional) |
| `pingdart-backup` | Scheduled backup runner | `backup` (optional) |

### Persistent Volumes
`/data/mysql`, `/data/mail`, `/data/attachments`, `/data/redis`, `/data/dkim`, `/data/certs`, `/data/backups`, `/data/logs`

### Exposed Network Ports
| Port | Protocol / Service | Exposure |
| :--- | :--- | :--- |
| `25` | SMTP (Inbound / Relay) | Public |
| `465` | SMTPS (Submission over TLS) | Public |
| `587` | SMTP Submission (STARTTLS) | Public |
| `143` / `993` | IMAP (STARTTLS) / IMAPS | Public |
| `110` / `995` | POP3 (STARTTLS) / POP3S | Public |
| `80` / `443` | HTTP (ACME) / HTTPS (Webmail & Admin) | Public |
| `8080` | Internal Control Plane ↔ Rust API | **Private Docker Network Only** |

---

## 20. UI / UX Pages

- **Public:** Login, Installation Wizard, Password Recovery.
- **Administrator:** Overview, Domains, Domain DNS, Mailboxes, Aliases, Distribution Lists, Mail Queue, Server Monitoring, Logs, Backups, System Updates, Users & Roles, License Management, Settings.
- **Webmail:** Inbox, Sent, Drafts, Spam, Trash, Archive, Compose, Message View, Search, Contacts, Profile, Settings.

---

## 21. Implementation Roadmap

### P0 — Foundation
- [ ] Audit existing Rust mail engine (protocols, storage, security).
- [ ] Audit existing database schema and define forward-only migration baseline.
- [ ] Define Control Plane ↔ Data Plane service contracts (MySQL, Redis, `:8080`).
- [ ] Finalize Docker Compose architecture & profiles.
- [ ] Build installation wizard & safe database initialization.
- [ ] Implement administrator authentication (Argon2id + MFA), RBAC, and internal service auth.
- [ ] Build the update framework: signed version manifest client, image signature/checksum verification, and migration compatibility checks.

### P1 — Domain & DNS
- [ ] Domain management UI and CRUD API.
- [ ] DNS record generator (including real DKIM keypair generation).
- [ ] Public DNS lookup & diagnostics engine (MX, SPF, DKIM, DMARC, PTR, TLS).
- [ ] Domain readiness dashboard.

### P2 — Mailbox Management
- [ ] Mailbox CRUD, password management, quota enforcement, and suspension.
- [ ] Alias management, forwarding, autoresponders, and usage reports.

### P3 — Webmail
- [ ] Folder views (Inbox, Sent, Drafts, Trash, Spam, Archive).
- [ ] Composer (rich text, attachments, inline images, drafts, reply/forward).
- [ ] Sanitized HTML message viewer, contacts, signatures, search, and realtime WebSocket updates.

### P4 — Rust Engine Integration & Verification
- [ ] SMTP, IMAP, POP3, and shared auth integration tests.
- [ ] MIME, attachment, queue retry, bounce processing, and delivery log verification.
- [ ] External delivery & interoperability testing.

### P5 — Licensing
- [ ] License server API, activation, Ed25519 signed token generation, and offline verification.
- [ ] Edition entitlements, domain/mailbox limit enforcement, upgrades/downgrades, revocation, and activation dashboard.

### P6 — Production Readiness
- [ ] Rspamd & ClamAV integration.
- [ ] Backup/restore wizard & recovery testing.
- [ ] In-app dashboard updates, controlled container replacement, graceful connection draining, recovery workflow, and minimal-downtime upgrade testing.
- [ ] Prometheus monitoring, alerts, security audit, and load testing.
- [ ] Docker fresh-install & upgrade testing.
- [ ] External Gmail & Outlook deliverability verification.
- [ ] Documentation & open-source MIT core release.

---

## 22. Testing & Verification Strategy

| Test Layer | Scope |
| :--- | :--- |
| **Unit Tests** | DNS record parsers/validators, license signature verification, RBAC guards, HTML sanitizer. |
| **Protocol & Integration Tests** | Automated SMTP/IMAP/POP3 compliance suite against `pingdart-mail-engine` (auth, STARTTLS, IDLE, MIME, open-relay rejection). |
| **E2E Browser Tests** | Playwright suite covering Setup Wizard, Domain + DNS flow, Mailbox CRUD, and Webmail compose/receive. |
| **Deliverability & Ops Tests** | Gmail/Outlook round-trip tests (SPF/DKIM/DMARC pass), backup-and-restore verification, and zero-data-loss migration tests. |

---

## 23. Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Cloud VPS blocks outbound Port 25** | Outbound mail fails silently | Detect port 25 block in Setup Wizard; support optional SMTP smarthost relay. |
| **ClamAV OOM on 2 GB VPS** | Container crashes | Gate ClamAV behind optional `security` Docker profile; document 4 GB RAM requirement. |
| **Split-brain state between Next.js & Rust** | Stale auth/quotas/mailboxes | Single MySQL source of truth + Redis Pub/Sub cache invalidation. |
| **XSS via malicious HTML email** | Session hijacking in Webmail | Strict server/client HTML sanitization, CSP sandboxing, remote-image blocking. |
| **MIT vs. Commercial boundary ambiguity** | Licensing compliance risk | Keep MIT core in a clean workspace/package; isolate Pro/Basic modules in separate packages. |

---

## 24. Acceptance Criteria

The first production release must satisfy all of the following:
1. A customer can install PingDart Mail using Docker Compose.
2. An administrator can log in securely.
3. An administrator can add a domain.
4. The application generates valid DNS records (including real DKIM keys).
5. The application verifies public DNS records and distinguishes propagation from delivery readiness.
6. An administrator can create a mailbox.
7. The mailbox can receive external emails.
8. The mailbox can send external emails.
9. Webmail displays received emails safely (sanitized HTML).
10. Webmail can compose and send emails with attachments.
11. External IMAP clients can access mailboxes.
12. External SMTP clients can submit messages securely.
13. Mailbox quotas are enforced.
14. Free, Basic, and Pro editions enforce their entitlements (including offline verification).
15. Database upgrades do not destroy existing data.
16. Backup and restore are successfully tested end-to-end (including coordinated MySQL, mail storage, DKIM keys, and config).
17. Open-relay prevention and authentication tests pass.
18. Gmail and Outlook interoperability (SPF/DKIM/DMARC pass) is verified.
19. No uncontrolled dual-writer database operations exist between Next.js and Rust.
20. Queue crash/restart recovery enforces lease fencing (`lease_epoch`) and DB `UNIQUE(message_id, recipient)` constraints without duplicate internal queue dispatch (with external SMTP at-least-once semantics documented).
21. No automatic destructive database rollback (`DOWN` migrations) is used; pre-upgrade snapshots and restore-based rollback are verified.
22. SSRF protections are tested and verified for DNS and remote-image fetching.
23. Docker versioned upgrade and recovery procedures are tested end-to-end.

---

## 25. Release Strategy

- **Release 1 — MVP (Free Edition):** Docker installation, single domain, DNS checker, mailbox management, SMTP/IMAP/POP3, basic Webmail.
- **Release 2 — Business (Basic Edition):** Multi-domain, aliases, forwarding, email migration, advanced DNS, REST API access, backup management.
- **Release 3 — Professional (Pro Edition):** Advanced monitoring & audit logs, Rspamd/ClamAV security integrations, advanced queue management, priority support.
