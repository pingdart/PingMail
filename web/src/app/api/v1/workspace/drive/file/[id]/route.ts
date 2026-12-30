import type mysql from "mysql2/promise";
import { fail } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { getDriveObject } from "@/lib/drive-storage";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const access = await requireWorkspaceAccess("drive");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;
  const { id } = await context.params;

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT f.id, f.name, f.mime_type, f.storage_key
     FROM workspace_drive_files f
     LEFT JOIN workspace_drive_permissions p
       ON p.target_type = 'file' AND p.target_id = f.id AND p.grantee_mailbox_id = ?
     WHERE f.id = ? AND f.domain_id = ? AND (f.owner_mailbox_id = ? OR f.is_shared = TRUE OR p.id IS NOT NULL)
     LIMIT 1`,
    [mailbox.id, id, mailbox.domain_id, mailbox.id]
  );
  const file = rows[0];
  if (!file) return fail("NOT_FOUND", "File not found.", 404);

  const url = new URL(req.url);
  const download = url.searchParams.get("download") === "1";

  try {
    const bytes = await getDriveObject(String(file.storage_key));
    const total = bytes.length;
    const mimeType = String(file.mime_type || "application/octet-stream");
    const disposition = download ? "attachment" : "inline";
    const safeName = String(file.name).replace(/"/g, "");

    const rangeHeader = req.headers.get("range");
    if (rangeHeader && !download) {
      const m = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = Math.min(Number(m[1]), Math.max(0, total - 1));
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        const chunk = bytes.subarray(start, end + 1);
        return new Response(new Uint8Array(chunk), {
          status: 206,
          headers: {
            "Content-Type": mimeType,
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(chunk.length),
            "Content-Disposition": `inline; filename="${safeName}"`,
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
        "Content-Disposition": `${disposition}; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return fail("NOT_FOUND", "Stored file object not found.", 404);
  }
}
