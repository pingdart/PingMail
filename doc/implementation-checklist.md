# PingDart Mail — Engineering Implementation Checklist

**Baseline:** [prd.md](file:///Volumes/Development/PingMail/doc/prd.md) (`Version 1.3 — Implementation Baseline`)  
**Scope:** P0–P6 tasks, dependencies, verification test cases, and release gates.

---

## Phase Overview & Dependencies

```text
P0 (Foundation, Contracts & Update Core)
 ├──▶ P1 (Domain & DNS)
 ├──▶ P2 (Mailbox Management) ──▶ P3 (Next.js Webmail)
 ├──▶ P4 (Rust Mail Engine Integration)
 └──▶ P5 (Licensing & Entitlements)
         └──▶ P6 (Production Hardening, In-App Updates & Release)
```

---

## P0 — Foundation, Service Contracts & Update Core
**Depends on:** None (Start here)

### Tasks
- [ ] **Rust Engine Audit:** Audit existing SMTP, Submission, IMAP, POP3, MIME, storage, and queue code; document gaps vs. PRD Section 9.
- [ ] **Database Schema & Ownership:** Define initial forward-only `schema_migrations` baseline (`utf8mb4_unicode_ci`, UUIDs) and enforce single-writer ownership boundaries (PRD Section 14) with `UNIQUE(message_id, recipient)` on `mail_queue`.
- [ ] **Migration Lock:** Implement single-runner DB migration lock so concurrent containers cannot race on migrations.
- [ ] **Control Plane ↔ Data Plane Contract:** Implement Redis Pub/Sub invalidation/event channels and authenticated Rust Internal Service API (`:8080`, `INTERNAL_API_SECRET` with `kid` rotation support).
- [ ] **Docker Compose & Profiles:** Finalize `docker-compose.yml` with `core`, `security` (Rspamd + optional ClamAV), and `backup` profiles; isolate MySQL, Redis, and `:8080` on private bridge network.
- [ ] **Setup Wizard:** Build 6-step installation wizard (env check, outbound port 25 probe + smarthost option, secret generation, safe DB init, service health check, permanent wizard lock).
- [ ] **Auth & RBAC:** Implement Argon2id password hashing, HTTP-only `Secure` sessions, TOTP MFA + recovery codes, RBAC, and immutable audit logging.
- [ ] **Update Framework Core:** Implement signed update manifest client (digest-pinned images, upgrade path/migration range validation), trusted public-key verification, and persisted update state machine (`checking → downloading → backed_up → migrating → switching → verifying → completed | failed`).

### P0 Verification & Release Gates
> **Evidence Retention:** For every P0 gate, retain test logs, database migration results, pinned Docker image digests, and recovery verification evidence.
- [ ] **Gate P0-1 (Clean Install):** A clean Docker installation + Setup Wizard succeeds on a fresh supported VPS with zero `DROP TABLE` statements and zero leaked secrets in logs.
- [ ] **Gate P0-2 (Versioned Upgrade):** An existing installation upgrades cleanly using digest-pinned versioned images and forward-only migrations (with DB migration lock preventing concurrent runners and `UNIQUE(message_id, recipient)` enforced on `mail_queue`).
- [ ] **Gate P0-3 (Interrupted Update Recovery):** An interrupted update recovers cleanly after a VPS reboot without losing queued or accepted email, and manifest verification rejects tampered manifests, untrusted keys, and invalid migration ranges.

---

## P1 — Domain & DNS Automation
**Depends on:** P0 (DB schema, auth, SSRF-safe network client)

### Tasks
- [ ] **Domain CRUD & UI:** Implement `/api/v1/domains*` endpoints and Admin Domain management views.
- [ ] **DKIM Key Generation:** Generate real RSA-2048/Ed25519 keypairs in `/data/dkim` with `kid` metadata in `dkim_keys`.
- [ ] **DNS Record Generator:** Generate A, AAAA, MX, SPF, DKIM, DMARC, PTR, SRV, and CAA records.
- [ ] **Live DNS Diagnostics Engine:** Validate public DNS propagation, SPF syntax/duplicate SPF detection, DKIM key match, DMARC syntax, MX resolution, PTR/FCrDNS, and TLS status.
- [ ] **Domain Readiness Dashboard:** Separate DNS propagation status from actual delivery readiness.

### P1 Verification
- [ ] **Test P1-1:** DNS parser/validator unit tests pass (including malformed SPF and duplicate SPF detection).
- [ ] **Test P1-2:** SSRF tests confirm DNS/HTTP diagnostic clients block RFC 1918, `127.0.0.0/8`, `169.254.0.0/16`, `::ffff:0:0/96`, DNS rebinding, and private redirects.

---

## P2 — Mailbox Management
**Depends on:** P0 (Auth/RBAC), P1 (Domains)

### Tasks
- [ ] **Mailbox CRUD & UI:** Implement `/api/v1/mailboxes*` endpoints and Admin Mailbox views.
- [ ] **Shared Credential Auth:** Ensure Rust SMTP/IMAP/POP3 and Next.js Webmail authenticate against the same Argon2id credential store.
- [ ] **Quotas & Usage:** Enforce `quota_mb` limits and display `mailbox_usage` (used/available, message count, last login).
- [ ] **Aliases, Forwarding & Autoresponders:** Implement alias CRUD, forwarding rules, vacation autoresponders, and suspension/activation.

### P2 Verification
- [ ] **Test P2-1:** Suspended mailboxes reject both Webmail login and SMTP/IMAP/POP3 auth immediately (via Redis invalidation).
- [ ] **Test P2-2:** Quota enforcement rejects/bounces inbound or outbound mail exceeding configured `quota_mb`.

---

## P3 — Next.js Webmail
**Depends on:** P0 (Internal API `:8080`, WebSockets), P2 (Mailboxes)

### Tasks
- [ ] **Folder & Message Views:** Implement Inbox, Sent, Drafts, Archive, Spam, Trash, Starred, and Important with cursor-based pagination.
- [ ] **Composer & Attachments:** Rich-text + plain-text composer, attachment upload/download, inline images, draft autosave, Reply/Reply All/Forward, and `Idempotency-Key` on `/api/v1/mail/send`.
- [ ] **Sanitized Message Viewer:** Server/client HTML sanitization, CSP sandboxing, remote-image blocking by default, and SSRF-safe image proxy (if enabled).
- [ ] **Search, Contacts & Settings:** Full-text/header search, contacts CRUD, signatures, filters, light/dark themes, and WebSocket realtime updates.

### P3 Verification
- [ ] **Test P3-1:** XSS payload test suite confirms `<script>`, event handlers, and tracking pixels are neutralized in the Webmail viewer.
- [ ] **Test P3-2:** Playwright E2E suite passes for compose, send, receive, reply, forward, and folder moves.

---

## P4 — Rust Mail Engine Integration & Verification
**Depends on:** P0 (Contracts), P2 (Mailboxes), P3 (Webmail)

### Tasks
- [ ] **Protocol Compliance:** Verify SMTP (`25`), SMTPS (`465`), Submission (`587`), IMAP/IMAPS (`143`/`993` + `IDLE`), and POP3/POP3S (`110`/`995`).
- [ ] **Queue Leases & Fencing:** Implement bounded leases (`locked_at`, `lock_expires_at`, `worker_id`), heartbeat renewal, `lease_epoch` fencing checks, exponential backoff, DLQ, and `trace_id` logging.
- [ ] **MIME & Bounces:** Verify multipart MIME, RFC 2047 headers, DSN generation, and inbound bounce parsing.

### P4 Verification
- [ ] **Test P4-1:** Automated SMTP open-relay tests fail/reject all unauthorized relay attempts.
- [ ] **Test P4-2:** Worker crash-recovery test kills an active worker mid-delivery and verifies lease recovery without duplicate internal queue dispatch.
- [ ] **Test P4-3:** External IMAP/SMTP desktop client compatibility verified.

---

## P5 — Licensing & Edition Entitlements
**Depends on:** P0 (Core), P1–P2 (Domain/Mailbox limits)

### Tasks
- [ ] **License Token & Offline Verification:** Implement Ed25519 signature verification, installation fingerprinting, offline grace period (14 days), and `/api/v1/license/*` endpoints.
- [ ] **Edition Enforcement:** Gate Free, Basic, and Pro domain/mailbox limits and feature flags centrally.
- [ ] **MIT Core Boundary:** Verify MIT core packages are cleanly separated from proprietary Basic/Pro modules.

### P5 Verification
- [ ] **Test P5-1:** License verification succeeds offline within the grace period and rejects tampered/expired tokens.
- [ ] **Test P5-2:** Edition limits block creating domains/mailboxes beyond active entitlements.

---

## P6 — Production Hardening, In-App Updates & Release
**Depends on:** P0–P5

### Tasks
- [ ] **Spam & Antivirus:** Integrate `pingdart-rspamd` and profile-gated `pingdart-clamav`.
- [ ] **Coordinated Backup & Restore:** Implement quiescence/snapshot-coordinated backups (MySQL + `/data/mail` + `/data/attachments` + `/data/dkim` + config + license) and Restore Wizard.
- [ ] **In-App Update UI & Lifecycle:** Implement `Admin Dashboard → System → Updates`, `/api/v1/system/updates*`, container replacement, Nginx graceful reload, connection draining, and recovery boundaries (never auto-restoring an old snapshot over newly received mail).
- [ ] **Observability & Alerts:** Expose Prometheus `/metrics`, configure alerts, and verify PII/secret redaction in JSON logs.
- [ ] **Interoperability & Load Testing:** Verify Gmail and Outlook round-trip delivery (SPF/DKIM/DMARC pass) and run load/upgrade/recovery tests.

### Final Release-Blocking Gates
- [ ] **Gate R-1:** Full backup-to-restore on a clean VPS restores messages, attachments, DKIM keys, `mailbox_usage` counters, and IMAP `UIDVALIDITY`/`UIDNEXT` state.
- [ ] **Gate R-2:** In-app update completes with minimal downtime, preserves mail queues, recovers cleanly from simulated failure/reboot, and respects snapshot-over-new-mail recovery boundaries.
- [ ] **Gate R-3:** Gmail and Outlook interoperability, open-relay prevention, SSRF tests, and zero-dual-writer checks all pass.
