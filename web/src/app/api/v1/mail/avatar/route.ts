import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";
import { isPublicIp } from "@/lib/ssrf";

const AVATARS_ROOT = path.resolve(
  process.env.AVATARS_DIR ?? path.join(process.cwd(), "data", "avatars")
);
const MAIL_DATA_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);

async function fetchSafeExternalImage(rawUrl: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!parsed.hostname || parsed.hostname.endsWith(".local")) return null;

  try {
    const resolved = await dns.lookup(parsed.hostname, { all: true });
    if (resolved.length === 0 || resolved.some((r) => !isPublicIp(r.address))) {
      return null;
    }
  } catch {
    return null;
  }

  try {
    const res = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(1500),
      headers: { Accept: "image/png,image/jpeg,image/webp,image/gif" },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!ct.startsWith("image/") || ct === "image/svg+xml") return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 2 * 1024 * 1024) return null;
    return { bytes: buf, contentType: ct };
  } catch {
    return null;
  }
}

async function resolveBimiUrl(domain: string): Promise<string | null> {
  if (!domain || domain.endsWith(".local")) return null;
  try {
    const records = await Promise.race([
      dns.resolveTxt(`default._bimi.${domain}`),
      new Promise<string[][]>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1200)),
    ]);
    const joined = records.flat().join(" ");
    const match = joined.match(/\bl=(https:\/\/[^\s;]+)/i);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
  const messageId = (url.searchParams.get("message_id") ?? "").trim();
  if (!email || !email.includes("@")) {
    return fail("VALIDATION_ERROR", "Valid email is required.", 400);
  }

  const pool = getPool();

  // 1. Check local PingMail mailbox DP first
  const [mbRows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT id FROM mailboxes WHERE LOWER(email) = ? LIMIT 1",
    [email]
  );
  if (mbRows[0]?.id) {
    const [avatarRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT setting_value FROM server_settings WHERE setting_key = ? LIMIT 1",
      [`mailbox_avatar:${String(mbRows[0].id)}`]
    );
    if (avatarRows[0]?.setting_value) {
      try {
        const meta = JSON.parse(String(avatarRows[0].setting_value)) as {
          filePath?: string;
          contentType?: string;
        };
        const resolved = meta.filePath ? path.resolve(meta.filePath) : "";
        if (resolved && resolved.startsWith(`${AVATARS_ROOT}${path.sep}`)) {
          const bytes = await fs.readFile(resolved);
          return new Response(bytes, {
            status: 200,
            headers: {
              "Content-Type": meta.contentType || "image/png",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
      } catch {
        // Fall through if missing
      }
    }
    return fail("NOT_FOUND", "No local avatar set.", 404);
  }

  // 2. For external senders, check BIMI-Location / X-Avatar-URL header in .eml if message_id given
  const domain = email.split("@")[1] ?? "";
  if (messageId) {
    const [msgRows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT blob_path FROM messages WHERE id = ? AND mailbox_id = ? LIMIT 1",
      [messageId, auth.mailbox.id]
    );
    const blobPath = msgRows[0]?.blob_path ? path.resolve(String(msgRows[0].blob_path)) : "";
    if (blobPath && blobPath.startsWith(`${MAIL_DATA_ROOT}${path.sep}`)) {
      try {
        const raw = await fs.readFile(blobPath, "utf8");
        const headerPart = raw.split(/\r?\n\r?\n/, 1)[0] ?? "";
        const avatarHeader =
          headerPart.match(/^(?:X-Avatar-URL|BIMI-Location):\s*(https:\/\/\S+)/im)?.[1]?.trim() ??
          null;
        if (avatarHeader) {
          const img = await fetchSafeExternalImage(avatarHeader);
          if (img) {
            return new Response(new Uint8Array(img.bytes), {
              status: 200,
              headers: {
                "Content-Type": img.contentType,
                "Cache-Control": "public, max-age=3600",
                "X-Content-Type-Options": "nosniff",
              },
            });
          }
        }
      } catch {
        // ignore missing .eml
      }
    }
  }

  // 3. Check BIMI DNS record (default._bimi.<domain>)
  const bimiUrl = await resolveBimiUrl(domain);
  if (bimiUrl) {
    const img = await fetchSafeExternalImage(bimiUrl);
    if (img) {
      return new Response(new Uint8Array(img.bytes), {
        status: 200,
        headers: {
          "Content-Type": img.contentType,
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }

  // 4. Fallback to Gravatar (d=404 returns 404 if user has no Gravatar)
  const md5 = crypto.createHash("md5").update(email).digest("hex");
  const gravatar = await fetchSafeExternalImage(
    `https://www.gravatar.com/avatar/${md5}?s=80&d=404`
  );
  if (gravatar) {
    return new Response(new Uint8Array(gravatar.bytes), {
      status: 200,
      headers: {
        "Content-Type": gravatar.contentType,
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return fail("NOT_FOUND", "No avatar found for sender.", 404);
}
