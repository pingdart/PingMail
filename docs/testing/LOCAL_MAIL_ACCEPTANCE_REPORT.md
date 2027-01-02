# PingMail Local Mail-Flow Acceptance Report (M1 Complete)

- **Date:** 2027-01-02
- **Release Binary:** `/Volumes/Development/PingDart/Email/target/release/mailforge` (`v1.0.6`)
- **Installer Artifact:** `/Volumes/Development/PingMail/mailforge-installer/source/mailforge`
- **SHA-256 (verified identical):** `f8f790ec24d2d4ba5ed5dac1f71e81c0a26bca80b05a9240224dc0f428fca89b`
- **Environment:** macOS (Apple Silicon), completely empty MySQL 8 DB (`mailforge_acceptance_test`, zero manual SQL patches), Redis (`127.0.0.1:6379/15`), Next.js (`next start -p 3198`).

---

## Final Integration & Header Fixes Applied
1. **Next.js Draft `PATCH`/`DELETE` Adapter Boundary (`web/src/app/api/v1/mail/drafts/[id]/route.ts`):**
   - Removed legacy `getPool()` / `requireMailbox()` direct DB operations.
   - Migrated both `PATCH` and `DELETE` to `getMailforgeMailSession()` + `mailforgeFetch("/mail/" + encodeURIComponent(id))`, preserving tenant isolation, returning `400`/`403`/`404` consistently, and keeping `uid = NULL` on draft updates.
2. **`List-Unsubscribe` + `X-*` Header Preservation (`src/servers/smtp_server.rs`, `src/servers/imap_server.rs`):**
   - Extended `smtp_server.rs` header extraction to handle `HeaderValue::Address` (`List-Unsubscribe: <mailto:...>`) alongside `HeaderValue::Text` and `HeaderValue::TextList`, while blocking transport/spoofable headers (`Received`, `Return-Path`, `Authentication-Results`).

---

## Complete Regression Results (Release Binary + Next.js API on Empty MySQL 8 DB)

| Test | Status | Observed Evidence |
|---|---|---|
| Fresh MySQL 8 auto-migrations | **PASS** | `target/release/mailforge` bound `:8000` with 14 migrations applied automatically |
| Concurrent bootstrap (2 simultaneous calls) | **PASS** | `[201, 409]` |
| Duplicate `Message-ID` across mailboxes | **PASS** | `receiver_inbox=1` (duplicate deduplicated), `sender_inbox=1` (delivered to second mailbox) |
| Custom `X-*`, `List-Unsubscribe`, `In-Reply-To`, `References` | **PASS** | `X-PingMail-Test=preserve-me`, `List-Unsubscribe=<mailto:unsub@example.org>`, `In-Reply-To` & `References` preserved in IMAPS `FETCH RFC822` |
| Next.js `POST /api/v1/mail/drafts` | **PASS** | `HTTP 201`, `uid=NULL` in MySQL |
| Next.js `PATCH /api/v1/mail/drafts/[id]` | **PASS** | `HTTP 200`, `uid=NULL` preserved |
| Draft update preserved after engine restart | **PASS** | `SIGTERM` + restart -> `GET /api/v1/mail/drafts` `200`, updated subject preserved |
| Next.js `DELETE /api/v1/mail/drafts/[id]` | **PASS** | `HTTP 200` on owned draft, `HTTP 404` on non-existent/other-tenant ID |
| Draft deletion persisted after engine restart | **PASS** | `SIGTERM` + restart -> `GET /api/v1/mail/drafts` `200`, deleted draft absent |
| Next.js `tsc --noEmit`, `npm test`, `npm run build` | **PASS** | `tsc` 0 errors, `npm test` 52 passed / 0 failed / 1 skipped, `next build` 100/100 routes |
