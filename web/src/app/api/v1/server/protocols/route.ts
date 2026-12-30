import net from "node:net";
import tls from "node:tls";
import { ok } from "@/lib/api-response";
import { requireAdmin } from "@/lib/rbac";
import { getInternalApiUrl } from "@/lib/runtime-config";

function probeTcp(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: timeoutMs });
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function probeTlsCert(
  host: string,
  port: number,
  timeoutMs = 1200
): Promise<{
  active: boolean;
  subject?: string;
  issuer?: string;
  valid_to?: string;
  days_remaining?: number;
}> {
  return new Promise((resolve) => {
    try {
      const socket = tls.connect(
        { host, port, servername: host, rejectUnauthorized: false, timeout: timeoutMs },
        () => {
          const cert = socket.getPeerCertificate();
          socket.destroy();
          if (cert && cert.valid_to) {
            const expMs = Date.parse(cert.valid_to);
            const days = Number.isNaN(expMs)
              ? undefined
              : Math.floor((expMs - Date.now()) / 86400000);
            const pickStr = (v: string | string[] | undefined, fallback: string) =>
              Array.isArray(v) ? (v[0] ?? fallback) : (v ?? fallback);
            resolve({
              active: true,
              subject: pickStr(cert.subject?.CN, host),
              issuer: pickStr(cert.issuer?.O ?? cert.issuer?.CN, "Unknown"),
              valid_to: cert.valid_to,
              days_remaining: days,
            });
          } else {
            resolve({ active: false });
          }
        }
      );
      socket.on("timeout", () => {
        socket.destroy();
        resolve({ active: false });
      });
      socket.on("error", () => {
        socket.destroy();
        resolve({ active: false });
      });
    } catch {
      resolve({ active: false });
    }
  });
}

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const hostnameParam = (url.searchParams.get("hostname") ?? "").trim();

  const internalUrl = getInternalApiUrl();
  let engineHost = "127.0.0.1";
  try {
    engineHost = new URL(internalUrl).hostname || "127.0.0.1";
  } catch {
    engineHost = "127.0.0.1";
  }

  const mailHost = process.env.MAIL_ENGINE_HOST ?? engineHost;
  const rspamdHost = process.env.RSPAMD_HOST ?? mailHost;
  const rspamdPort = Number(process.env.RSPAMD_PORT ?? "11333");
  const clamavHost = process.env.CLAMAV_HOST ?? mailHost;
  const clamavPort = Number(process.env.CLAMAV_PORT ?? "3310");

  const [smtp25, smtp465, smtp587, imap993, pop995, rspamdUp, clamavUp, tlsInfo] =
    await Promise.all([
      probeTcp(mailHost, 25),
      probeTcp(mailHost, 465),
      probeTcp(mailHost, 587),
      probeTcp(mailHost, 993),
      probeTcp(mailHost, 995),
      probeTcp(rspamdHost, rspamdPort),
      probeTcp(clamavHost, clamavPort),
      probeTlsCert(hostnameParam || mailHost, 443),
    ]);

  return ok({
    host: mailHost,
    protocols: {
      smtp_inbound: { port: 25, listening: smtp25 },
      smtp_submission: { ports: [465, 587], listening: smtp465 || smtp587, port_465: smtp465, port_587: smtp587 },
      imap: { port: 993, listening: imap993 },
      pop3: { port: 995, listening: pop995 },
    },
    security_daemons: {
      rspamd: { host: rspamdHost, port: rspamdPort, listening: rspamdUp },
      clamav: { host: clamavHost, port: clamavPort, listening: clamavUp },
    },
    tls: tlsInfo,
  });
}
