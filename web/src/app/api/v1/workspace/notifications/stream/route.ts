import type mysql from "mysql2/promise";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

export async function GET(req: Request) {
  const access = await requireWorkspaceAccess("notifications");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      const sendSnapshot = async () => {
        try {
          const [rows] = await getPool().query<mysql.RowDataPacket[]>(
            "SELECT COUNT(*) AS cnt FROM workspace_notifications WHERE mailbox_id = ? AND is_read = FALSE",
            [mailbox.id]
          );
          const unread = Number(rows[0]?.cnt ?? 0);
          controller.enqueue(
            encoder.encode(`event: unread\ndata: ${JSON.stringify({ unread_count: unread })}\n\n`)
          );
        } catch {
          // Ignore transient read error on stream
        }
      };

      await sendSnapshot();
      timer = setInterval(sendSnapshot, 5000);

      req.signal.addEventListener("abort", () => {
        if (timer) clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      if (timer) clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
