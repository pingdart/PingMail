# PingMail  



## Rust Mail Engine: Ports, TLS, DNS & Local Testing

### Ports & Protocol Mapping
| Protocol | Docker / Production Port | Local Dev Default (Unprivileged) | Env Override |
|---|---|---|---|
| Internal HTTP API | `8080` (`0.0.0.0:8080`) | `127.0.0.1:8080` | `INTERNAL_API_ADDR` |
| Inbound SMTP | `25` | `127.0.0.1:2525` | `SMTP_INBOUND_ADDR` |
| Submission (STARTTLS + AUTH) | `587` | `127.0.0.1:2587` | `SMTP_SUBMISSION_ADDR` |
| Submission (Implicit TLS) | `465` | `127.0.0.1:2465` | `SMTPS_ADDR` |
| IMAP4rev1 (+ STARTTLS) | `143` | `127.0.0.1:2143` | `IMAP_ADDR` |
| IMAPS (Implicit TLS) | `993` | `127.0.0.1:2993` | `IMAPS_ADDR` |
| POP3 (+ STLS) | `110` | `127.0.0.1:2110` | `POP3_ADDR` |
| POP3S (Implicit TLS) | `995` | `127.0.0.1:2995` | `POP3S_ADDR` |

### TLS Certificates
Mount or place PEM-encoded certificates at `TLS_CERT_PATH` (`/data/certs/fullchain.pem`) and `TLS_KEY_PATH` (`/data/certs/privkey.pem`). Implicit TLS ports (`465`, `993`, `995`) only start when valid cert & key files are present.

### Required DNS Records for a Real Domain (`example.com`)
- **A / AAAA**: `mail.example.com` → `<server-public-ip>`
- **PTR (Reverse DNS)**: `<server-public-ip>` → `mail.example.com` (set with your VPS/cloud provider)
- **MX**: `example.com` → `10 mail.example.com`
- **SPF (TXT)**: `example.com` → `v=spf1 mx a:mail.example.com -all`
- **DKIM (TXT)**: `<selector>._domainkey.example.com` → generated in Admin → Domains → DKIM Keys
- **DMARC (TXT)**: `_dmarc.example.com` → `v=DMARC1; p=quarantine; rua=mailto:postmaster@example.com`

### Exact Local Test Commands
```bash
# Run Rust engine unit & live protocol integration tests (Fake SMTP, DKIM, Retry, Bounce, Inbound, Submission, IMAP, POP3)
cd engine && cargo test

# Run web TypeScript check, production build, and unit tests
cd web && ./node_modules/.bin/tsc --noEmit && node --test src/lib/*.test.ts

# Start both Rust engine (:8080 + dev mail ports) and Next.js (:3000)
cd web && npm run dev
```


## Easy Native VPS Deploy (No Docker)

Deploy PingMail natively on Ubuntu/Debian using systemd + Caddy + MySQL + Redis from a release tarball (no source code, no Docker):

```bash
sha256sum -c pingmail-0.1.0-linux-x64.tar.gz.sha256 && mkdir -p /tmp/pingmail-setup && tar -xzf pingmail-0.1.0-linux-x64.tar.gz -C /tmp/pingmail-setup && sudo bash /tmp/pingmail-setup/install.sh
```

See [docs/deploy.md](docs/deploy.md) for `--dry-run`, `--db-mode` (`local-mysql` | `external-mysql` | `sqlite`), systemd hardening, DNS/PTR/port-25 guidance, and `scripts/doctor.sh` / `backup.sh` / `update.sh` / `uninstall.sh`.
