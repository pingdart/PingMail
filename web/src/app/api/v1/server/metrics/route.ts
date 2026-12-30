import type mysql from "mysql2/promise";
import { getPool } from "@/lib/db";

export async function GET() {
  const pool = getPool();
  let domainsTotal = 0;
  let mailboxesTotal = 0;
  let queuePending = 0;
  let queueDlq = 0;
  let authFailures24h = 0;

  try {
    const [[d]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS c FROM domains");
    const [[m]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS c FROM mailboxes");
    const [[qp]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS c FROM mail_queue WHERE status IN ('pending', 'delivering')"
    );
    const [[qd]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS c FROM mail_queue WHERE status = 'dlq'"
    );
    const [[af]] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'auth.login.failed' AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)"
    );
    domainsTotal = Number(d?.c ?? 0);
    mailboxesTotal = Number(m?.c ?? 0);
    queuePending = Number(qp?.c ?? 0);
    queueDlq = Number(qd?.c ?? 0);
    authFailures24h = Number(af?.c ?? 0);
  } catch {
    // Emit zeroed gauges if DB is initializing
  }

  const lines = [
    "# HELP pingdart_up PingDart Mail Control Plane availability",
    "# TYPE pingdart_up gauge",
    "pingdart_up 1",
    "# HELP pingdart_domains_total Total configured domains",
    "# TYPE pingdart_domains_total gauge",
    `pingdart_domains_total ${domainsTotal}`,
    "# HELP pingdart_mailboxes_total Total configured mailboxes",
    "# TYPE pingdart_mailboxes_total gauge",
    `pingdart_mailboxes_total ${mailboxesTotal}`,
    "# HELP pingdart_mail_queue_pending Pending and delivering queue jobs",
    "# TYPE pingdart_mail_queue_pending gauge",
    `pingdart_mail_queue_pending ${queuePending}`,
    "# HELP pingdart_mail_queue_dlq Dead-letter queue jobs",
    "# TYPE pingdart_mail_queue_dlq gauge",
    `pingdart_mail_queue_dlq ${queueDlq}`,
    "# HELP pingdart_auth_failures_24h Failed admin logins in the last 24 hours",
    "# TYPE pingdart_auth_failures_24h gauge",
    `pingdart_auth_failures_24h ${authFailures24h}`,
  ];

  return new Response(`${lines.join("\n")}\n`, {
    status: 200,
    headers: { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" },
  });
}
