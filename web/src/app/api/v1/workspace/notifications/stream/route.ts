import type mysql from "mysql2/promise";
import { getPool } from "@/lib/db";
import { getAuthenticatedMailbox } from "@/lib/mailbox-auth";
import { subscribeDomainEvents, subscribeMailboxEvents } from "@/lib/realtime-bus";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

export async function GET(req: Request) {
  const access = await requireWorkspaceAccess("notifications");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const encoder = new TextEncoder();
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let unsubMailbox: (() => void) | null = null;
  let unsubDomain: (() => void) | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      const cleanup = () => {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (unsubMailbox) unsubMailbox();
        if (unsubDomain) unsubDomain();
        heartbeatTimer = null;
        unsubMailbox = null;
        unsubDomain = null;
      };

      const sendInitialUnread = async () => {
        try {
          const current = await getAuthenticatedMailbox();
          if (!current || current.id !== mailbox.id || current.domain_id !== mailbox.domain_id) {
            controller.enqueue(encoder.encode("event: unauthorized\ndata: {}\n\n"));
            cleanup();
            try {
              controller.close();
            } catch {
              // already closed
            }
            return;
          }

          const [rows] = await getPool().query<mysql.RowDataPacket[]>(
            "SELECT COUNT(*) AS cnt FROM workspace_notifications WHERE mailbox_id = ? AND is_read = FALSE",
            [current.id]
          );
          const unread = Number(rows[0]?.cnt ?? 0);
          controller.enqueue(
            encoder.encode(`event: unread\ndata: ${JSON.stringify({ unread_count: unread })}\n\n`)
          );
        } catch {
          // Ignore transient read error on stream
        }
      };

      await sendInitialUnread();

      const pushEvent = (ev: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: notification\ndata: ${JSON.stringify(ev)}\n\n`));
        } catch {
          cleanup();
        }
      };

      unsubMailbox = subscribeMailboxEvents(mailbox.id, pushEvent);
      unsubDomain = subscribeDomainEvents(mailbox.domain_id, pushEvent);

      heartbeatTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": heartbeat\n\n"));
        } catch {
          cleanup();
        }
      }, 25000);

      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (unsubMailbox) unsubMailbox();
      if (unsubDomain) unsubDomain();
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
