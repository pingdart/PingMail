import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";

export async function GET() {
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT signature_html, default_reply_mode, block_remote_images, theme FROM mailbox_preferences WHERE mailbox_id = ? LIMIT 1",
    [auth.mailbox.id]
  );

  return ok({
    preferences: rows[0] ?? {
      signature_html: "",
      default_reply_mode: "reply",
      block_remote_images: true,
      theme: "system",
    },
  });
}

export async function PUT(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let body: {
    signature_html?: string;
    default_reply_mode?: "reply" | "reply_all";
    block_remote_images?: boolean;
    theme?: "system" | "light" | "dark";
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const replyMode = body.default_reply_mode === "reply_all" ? "reply_all" : "reply";
  const blockImages = body.block_remote_images !== false;
  const theme = body.theme === "light" || body.theme === "dark" ? body.theme : "system";

  await getPool().query(
    `INSERT INTO mailbox_preferences (mailbox_id, signature_html, default_reply_mode, block_remote_images, theme)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       signature_html = VALUES(signature_html),
       default_reply_mode = VALUES(default_reply_mode),
       block_remote_images = VALUES(block_remote_images),
       theme = VALUES(theme)`,
    [auth.mailbox.id, String(body.signature_html ?? ""), replyMode, blockImages, theme]
  );

  return ok({ updated: true });
}
