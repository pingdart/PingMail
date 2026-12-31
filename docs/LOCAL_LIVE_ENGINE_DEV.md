# Local Webapp -> Live Rust Engine (SSH Tunnel Dev Mode)

This dev mode connects your local Next.js webapp (`http://localhost:3001`) to:
- **Live MySQL** on the VPS (`77.216.237.209:3306`, database `pingmail`)
- **Live Rust Mail Engine** internal API via an SSH port-forward (`127.0.0.1:18081` -> VPS `127.0.0.1:8081`), keeping port `8081` bound strictly to VPS localhost.

## 1. Start & Verify the SSH Tunnel

```bash
./scripts/tunnel-live-engine.sh start
```

Or run manually:
```bash
ssh -f -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18081:127.0.0.1:8081 root@77.216.237.209
curl -s http://127.0.0.1:18081/internal/health
```

To check or stop the tunnel later:
```bash
./scripts/tunnel-live-engine.sh status
./scripts/tunnel-live-engine.sh stop
```

## 2. Local Webapp Environment

Ensure `web/.env.local` and `web/data/runtime-config.json` point to the tunneled engine:
- `INTERNAL_API_URL=http://127.0.0.1:18081`
- `INTERNAL_API_SECRET=<matching secret from /etc/pingmail/engine.env on VPS>`
- `DKIM_MASTER_KEY=<matching key from /etc/pingmail/engine.env on VPS>`
- `MAIL_DATA_DIR=/var/www/emailserver/data/mail` (so `messages.blob_path` and `X-Mail-Root` match the live VPS Rust engine's `.eml` storage directory)

(Never commit `.env.local` or `web/data/runtime-config.json`.)

## 3. Start Local Webapp Only (No Local Rust Engine Needed)

```bash
cd web
npm run dev:web -- -p 3001
```

Open `http://localhost:3001/admin` or `http://localhost:3001/webmail`:
- Health check will report `mail_engine: "healthy"` via `127.0.0.1:18081/internal/health`.
- Outbound emails sent from local webmail insert a `pending` row into live MySQL `mail_queue` and notify the live Rust engine over the tunnel; the live Rust outbound worker claims the row, resolves MX, connects via SMTP+STARTTLS, DKIM-signs, and updates `mail_queue` + `messages`.
