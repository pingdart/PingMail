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
    `SELECT id, name, mime_type, storage_key
     FROM workspace_drive_files
     WHERE id = ? AND domain_id = ? AND (owner_mailbox_id = ? OR is_shared = TRUE)
     LIMIT 1`,
    [id, mailbox.domain_id, mailbox.id]
  );
  const file = rows[0];
  if (!file) return fail("NOT_FOUND", "File not found.", 404);

  const url = new URL(req.url);
  const download = url.searchParams.get("download") === "1";

  try {
    const bytes = await getDriveObject(String(file.storage_key));
    const disposition = download ? "attachment" : "inline";
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": String(file.mime_type || "application/octet-stream"),
        "Content-Disposition": `${disposition}; filename="${String(file.name).replace(/"/g, "")}"`,
      },
    });
  } catch {
    return fail("NOT_FOUND", "Stored file object not found.", 404);
  }
}
