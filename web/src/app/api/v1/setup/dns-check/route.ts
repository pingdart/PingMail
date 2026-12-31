import dns from "node:dns/promises";
import net from "node:net";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPool } from "@/lib/db";

function probeTcpPort(host: string, port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export async function GET(req: Request) {
  const pool = getPool();
  let setupCompleted = false;
  let storedHostname = "mail.example.com";
  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT setting_key, setting_value FROM server_settings WHERE setting_key IN ('setup_completed', 'mail_hostname')"
    );
    for (const r of rows) {
      if (r.setting_key === "setup_completed" && r.setting_value === "true") {
        setupCompleted = true;
      }
      if (r.setting_key === "mail_hostname" && r.setting_value) {
        storedHostname = String(r.setting_value);
      }
    }
  } catch {
    // Allow pre-migration check
  }

  // After setup completes, require admin auth unless called immediately with matching domain
  if (setupCompleted) {
    const user = await getAuthenticatedUser();
    if (!user || !user.roles.includes("admin")) {
      return fail("FORBIDDEN", "Administrator role required to inspect DNS/port diagnostics after setup.", 403);
    }
  }

  const url = new URL(req.url);
  const hostname = (url.searchParams.get("hostname") ?? storedHostname).trim().toLowerCase();
  const domain = (
    url.searchParams.get("domain") ??
    (hostname.startsWith("mail.") ? hostname.slice(5) : hostname)
  )
    .trim()
    .toLowerCase();
  const selector = (url.searchParams.get("selector") ?? "").trim();

  const aRecords = await dns.resolve4(hostname).catch(() => [] as string[]);
  const mxRecords = await dns.resolveMx(domain).catch(() => [] as { exchange: string; priority: number }[]);
  const txtRecords = await dns.resolveTxt(domain).catch(() => [] as string[][]);
  const dmarcRecords = await dns.resolveTxt(`_dmarc.${domain}`).catch(() => [] as string[][]);
  const dkimRecords = selector
    ? await dns.resolveTxt(`${selector}._domainkey.${domain}`).catch(() => [] as string[][])
    : [];
  const ptrRecords =
    aRecords.length > 0 ? await dns.reverse(aRecords[0]).catch(() => [] as string[]) : [];

  const spfFound = txtRecords.flat().some((v) => v.toLowerCase().includes("v=spf1"));
  const dmarcFound = dmarcRecords.flat().some((v) => v.toLowerCase().includes("v=dmarc1"));
  const dkimFound = dkimRecords.flat().some((v) => v.toLowerCase().includes("v=dkim1"));
  const mxFound = mxRecords.some((m) => m.exchange.toLowerCase().includes(hostname));

  const portsToProbe = [
    { port: 8080, label: "Rust Engine Internal API" },
    { port: Number(process.env.SMTP_INBOUND_PORT ?? 25), label: "Inbound SMTP (25)" },
    { port: Number(process.env.SMTP_SUBMISSION_PORT ?? 587), label: "Submission (587)" },
    { port: Number(process.env.IMAP_PORT ?? 143), label: "IMAP (143)" },
    { port: Number(process.env.IMAPS_PORT ?? 993), label: "IMAPS (993)" },
  ];

  const ports = await Promise.all(
    portsToProbe.map(async (p) => ({
      ...p,
      reachable: await probeTcpPort("127.0.0.1", p.port),
    }))
  );

  return ok({
    hostname,
    domain,
    dns: {
      a: { status: aRecords.length > 0 ? "verified" : "pending", values: aRecords },
      mx: { status: mxFound ? "verified" : "pending", values: mxRecords.map((m) => `${m.priority} ${m.exchange}`) },
      spf: { status: spfFound ? "verified" : "pending" },
      dkim: { status: dkimFound ? "verified" : "pending" },
      dmarc: { status: dmarcFound ? "verified" : "pending" },
      ptr: { status: ptrRecords.length > 0 ? "verified" : "pending", values: ptrRecords },
    },
    ports,
  });
}
