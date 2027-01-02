# PingMail P0 Changes — MailForge API Integration

## Summary
PingMail (`web/`) has been decoupled from the removed local `engine/` crate and wired directly to the standalone **MailForge** Rust gateway (`MAILFORGE_API_URL`, default `http://localhost:8000/api/v1`) while preserving the existing UI and features.

## 1. Local Engine Removal & Dev Launcher
- Removed `engine/` and `web/scripts/dev-with-engine.mjs`.
- Added [`web/scripts/dev-mailforge.mjs`](../web/scripts/dev-mailforge.mjs) and updated [`web/package.json`](../web/package.json) (`"dev": "node scripts/dev-mailforge.mjs"`) to launch `./mailforge-installer/source/mailforge` + Next.js in dev mode using `web/.env.local`.

## 2. MailForge HTTP Client & JWT Session
- [`web/src/lib/mailforge-client.ts`](../web/src/lib/mailforge-client.ts):
  - `mailforgeFetch()` with `Authorization: Bearer <token>` and `X-Tenant-ID` headers.
  - `httpOnly` cookie session helpers (`pingdart_mf_admin_token`, `pingdart_mf_mail_token`).
  - Dynamic `next/headers` import so unit tests run cleanly under `node --test`.

## 3. Next.js `/api/v1/*` Adapters (Zero Direct Access to Rust-Owned Tables)
- **Setup & Bootstrap:** [`web/src/app/api/v1/setup/route.ts`](../web/src/app/api/v1/setup/route.ts) (`GET /system/bootstrap-status`, `POST /system/bootstrap` with `409 SETUP_LOCKED`).
- **Health & Overview:** [`web/src/app/api/v1/server/health/route.ts`](../web/src/app/api/v1/server/health/route.ts), [`web/src/app/api/v1/admin/overview/route.ts`](../web/src/app/api/v1/admin/overview/route.ts).
- **Auth & API Keys:** [`auth/login`](../web/src/app/api/v1/auth/login/route.ts), [`auth/me`](../web/src/app/api/v1/auth/me/route.ts), [`auth/logout`](../web/src/app/api/v1/auth/logout/route.ts), [`system/api-keys`](../web/src/app/api/v1/system/api-keys/route.ts), [`system/api-keys/[id]`](../web/src/app/api/v1/system/api-keys/[id]/route.ts).
- **Domains & DKIM:** [`domains`](../web/src/app/api/v1/domains/route.ts), [`domains/[id]`](../web/src/app/api/v1/domains/[id]/route.ts), [`verify`](../web/src/app/api/v1/domains/[id]/verify/route.ts), [`dns-check`](../web/src/app/api/v1/domains/[id]/dns-check/route.ts), [`dns-records`](../web/src/app/api/v1/domains/[id]/dns-records/route.ts), [`dkim`](../web/src/app/api/v1/domains/[id]/dkim/route.ts), [`dkim/generate`](../web/src/app/api/v1/domains/[id]/dkim/generate/route.ts), [`dkim/rotate`](../web/src/app/api/v1/domains/[id]/dkim/rotate/route.ts) (`retain_previous: true`).
- **Mailboxes & Webmail:** [`mailboxes`](../web/src/app/api/v1/mailboxes/route.ts), [`mailboxes/[id]`](../web/src/app/api/v1/mailboxes/[id]/route.ts), [`mail/auth/login`](../web/src/app/api/v1/mail/auth/login/route.ts), [`mail/folders`](../web/src/app/api/v1/mail/folders/route.ts), [`mail/messages`](../web/src/app/api/v1/mail/messages/route.ts), [`mail/send`](../web/src/app/api/v1/mail/send/route.ts), [`mail/search`](../web/src/app/api/v1/mail/search/route.ts), [`mail/drafts`](../web/src/app/api/v1/mail/drafts/route.ts), [`mail/queue`](../web/src/app/api/v1/mail/queue/route.ts), [`mail/profile`](../web/src/app/api/v1/mail/profile/route.ts).
- **Security & Audit:** [`security/rules`](../web/src/app/api/v1/security/rules/route.ts), [`system/logs`](../web/src/app/api/v1/system/logs/route.ts).

## 4. Installer Updates
- [`mailforge-installer/install.sh`](../mailforge-installer/install.sh): interactive one-by-one prompts, opens all web & mail ports (`80,443,25,465,587,143,993,110,995`), configures Caddy protocol routing (`/autodiscover`, `/carddav`), and sets `MAILFORGE_API_URL` in `/etc/mailforge/web.env`.

## 5. Verification
- `cd web && npm test`: **47 passed, 0 failed** (`1` skipped live MySQL migration test).
- `cd web && npx tsc --noEmit`: **passed**.
- `cd web && npm run build`: **passed** (standalone build).
