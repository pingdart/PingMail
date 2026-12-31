import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireMailbox } from "@/lib/mailbox-auth";
import { getRuntimeConfig } from "@/lib/runtime-config";
import { emitWorkspaceNotification } from "@/lib/workspace-notifications";

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const MAIL_DATA_ROOT = path.resolve(
  process.env.MAIL_DATA_DIR ?? path.join(process.cwd(), "data", "mail")
);
const ATTACHMENTS_ROOT = path.resolve(
  process.env.ATTACHMENTS_DIR ?? path.join(process.cwd(), "data", "attachments")
);

interface UploadedFile {
  filename: string;
  contentType: string;
  bytes: Buffer;
}

function buildEmlContent(opts: {
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  messageId: string;
  inReplyTo?: string | null;
  textBody: string;
  htmlBody: string;
}): string {
  const headers = [
    `From: ${opts.from}`,
    `To: ${opts.to.join(", ")}`,
    ...(opts.cc.length > 0 ? [`Cc: ${opts.cc.join(", ")}`] : []),
    `Subject: ${opts.subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${opts.messageId}`,
    ...(opts.inReplyTo ? [`In-Reply-To: ${opts.inReplyTo}`] : []),
    `MIME-Version: 1.0`,
    opts.htmlBody
      ? `Content-Type: text/html; charset=utf-8`
      : `Content-Type: text/plain; charset=utf-8`,
  ];
  return `${headers.join("\r\n")}\r\n\r\n${opts.htmlBody || opts.textBody}`;
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) return fail("CSRF_REJECTED", "Cross-origin rejected.", 403);
  const auth = await requireMailbox();
  if (auth.response) return auth.response;

  let toList: string[] = [];
  let ccList: string[] = [];
  let bccList: string[] = [];
  let subject = "";
  let textBody = "";
  let htmlBody = "";
  let inReplyTo: string | null = null;
  const uploadedFiles: UploadedFile[] = [];

  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return fail("INVALID_FORM", "Failed to parse multipart form data.", 400);
    }
    const splitAddrs = (val: FormDataEntryValue | null) =>
      String(val ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.includes("@"));
    toList = splitAddrs(formData.get("to"));
    ccList = splitAddrs(formData.get("cc"));
    bccList = splitAddrs(formData.get("bcc"));
    subject = String(formData.get("subject") ?? "").slice(0, 998);
    textBody = String(formData.get("text_body") ?? "");
    htmlBody = String(formData.get("html_body") ?? "");
    const rawReply = formData.get("in_reply_to");
    inReplyTo = rawReply ? String(rawReply).trim() || null : null;

    for (const entry of formData.getAll("files")) {
      if (entry instanceof File && entry.size > 0) {
        const buf = Buffer.from(await entry.arrayBuffer());
        uploadedFiles.push({
          filename: path.basename(entry.name || "attachment.bin").slice(0, 255),
          contentType: entry.type || "application/octet-stream",
          bytes: buf,
        });
      }
    }
  } else {
    let body: {
      to?: string[];
      cc?: string[];
      bcc?: string[];
      subject?: string;
      text_body?: string;
      html_body?: string;
      in_reply_to?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
    }
    const clean = (arr?: string[]) =>
      (Array.isArray(arr) ? arr : [])
        .map((r) => String(r).trim().toLowerCase())
        .filter((r) => r.includes("@"));
    toList = clean(body.to);
    ccList = clean(body.cc);
    bccList = clean(body.bcc);
    subject = String(body.subject ?? "").slice(0, 998);
    textBody = String(body.text_body ?? "");
    htmlBody = String(body.html_body ?? "");
    inReplyTo = body.in_reply_to ? String(body.in_reply_to).trim() || null : null;
  }

  const recipients = Array.from(new Set([...toList, ...ccList, ...bccList]));
  if (recipients.length === 0) {
    return fail("VALIDATION_ERROR", "At least one valid recipient is required.", 400);
  }
  if (recipients.length > 50) {
    return fail("VALIDATION_ERROR", "Maximum 50 recipients per message.", 400);
  }

  const attachmentsBytes = uploadedFiles.reduce((sum, f) => sum + f.bytes.length, 0);
  const approxBytes = Buffer.byteLength(subject + textBody + htmlBody, "utf8") + attachmentsBytes;
  if (approxBytes > MAX_MESSAGE_BYTES) {
    return fail("MESSAGE_TOO_LARGE", "Message and attachments exceed 25 MB limit.", 413);
  }

  const idempotencyKey = req.headers.get("idempotency-key")?.trim();
  const messageId = idempotencyKey
    ? crypto
        .createHash("sha256")
        .update(`${auth.mailbox.id}:${idempotencyKey}`)
        .digest("hex")
        .slice(0, 36)
    : crypto.randomUUID();
  const traceId = `tr-${crypto.randomUUID().slice(0, 12)}`;
  const domain = auth.mailbox.email.split("@")[1];
  const rfcMessageId = `<${messageId}@${domain}>`;
  const emlContent = buildEmlContent({
    from: auth.mailbox.email,
    to: toList.length > 0 ? toList : recipients,
    cc: ccList,
    subject,
    messageId: rfcMessageId,
    inReplyTo,
    textBody,
    htmlBody,
  });

  const sentBlobPath = path.join(MAIL_DATA_ROOT, auth.mailbox.id, `${messageId}.eml`);
  const emlTargets: Array<{ mailboxId: string; messageId: string; blobPath: string }> = [
    { mailboxId: auth.mailbox.id, messageId, blobPath: sentBlobPath },
  ];

  // Store each uploaded attachment once per trace and reuse safe file path for recipients.
  const storedAttachments: Array<{
    filename: string;
    contentType: string;
    sizeBytes: number;
    storagePath: string;
  }> = [];
  for (const file of uploadedFiles) {
    const safeName = file.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const attPath = path.join(ATTACHMENTS_ROOT, traceId, `${crypto.randomUUID()}-${safeName}`);
    await fs.mkdir(path.dirname(attPath), { recursive: true });
    await fs.writeFile(attPath, file.bytes);
    storedAttachments.push({
      filename: file.filename,
      contentType: file.contentType,
      sizeBytes: file.bytes.length,
      storagePath: attPath,
    });
  }

  const pool = getPool();
  const conn = await pool.getConnection();
  let localDelivered = 0;
  let queuedExternal = 0;
  const notifyQueue: Array<{ mailboxId: string; domainId: string }> = [];

  try {
    await conn.beginTransaction();

    const [[sentFolder]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, uid_next FROM mail_folders WHERE mailbox_id = ? AND name = 'Sent' LIMIT 1 FOR UPDATE",
      [auth.mailbox.id]
    );
    if (!sentFolder) {
      await conn.rollback();
      return fail("SENT_FOLDER_MISSING", "Sent folder not initialized.", 500);
    }

    const nextUid = Number(sentFolder.uid_next);
    await conn.query(
      "UPDATE mail_folders SET uid_next = uid_next + 1, sync_cursor = sync_cursor + 1 WHERE id = ?",
      [sentFolder.id]
    );

    const snippet = (textBody || htmlBody.replace(/<[^>]+>/g, " ")).trim().slice(0, 200);
    await conn.query(
      `INSERT IGNORE INTO messages
       (id, mailbox_id, folder_id, imap_uid, message_id_header, in_reply_to, trace_id, from_addr, subject, snippet, blob_path, size_bytes, is_read)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        messageId,
        auth.mailbox.id,
        sentFolder.id,
        nextUid,
        rfcMessageId,
        inReplyTo,
        traceId,
        auth.mailbox.email,
        subject,
        snippet,
        sentBlobPath,
        approxBytes,
      ]
    );

    for (const att of storedAttachments) {
      await conn.query(
        `INSERT INTO message_attachments (id, message_id, mailbox_id, filename, content_type, size_bytes, storage_path)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          messageId,
          auth.mailbox.id,
          att.filename,
          att.contentType,
          att.sizeBytes,
          att.storagePath,
        ]
      );
    }

    for (const rcpt of recipients) {
      const [[localBox]] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT id, domain_id, status FROM mailboxes WHERE LOWER(email) = ? LIMIT 1",
        [rcpt]
      );

      if (localBox && String(localBox.status) === "active") {
        const [[inboxFolder]] = await conn.query<mysql.RowDataPacket[]>(
          "SELECT id, uid_next FROM mail_folders WHERE mailbox_id = ? AND name = 'INBOX' LIMIT 1 FOR UPDATE",
          [localBox.id]
        );
        if (inboxFolder) {
          const rcptMsgId = crypto.randomUUID();
          const rcptUid = Number(inboxFolder.uid_next);
          const rcptBlobPath = path.join(MAIL_DATA_ROOT, String(localBox.id), `${rcptMsgId}.eml`);
          emlTargets.push({
            mailboxId: String(localBox.id),
            messageId: rcptMsgId,
            blobPath: rcptBlobPath,
          });

          await conn.query(
            "UPDATE mail_folders SET uid_next = uid_next + 1, sync_cursor = sync_cursor + 1 WHERE id = ?",
            [inboxFolder.id]
          );

          await conn.query(
            `INSERT INTO messages
             (id, mailbox_id, folder_id, imap_uid, message_id_header, in_reply_to, trace_id, from_addr, subject, snippet, blob_path, size_bytes, is_read)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
            [
              rcptMsgId,
              localBox.id,
              inboxFolder.id,
              rcptUid,
              rfcMessageId,
              inReplyTo,
              traceId,
              auth.mailbox.email,
              subject,
              snippet,
              rcptBlobPath,
              approxBytes,
            ]
          );

          for (const att of storedAttachments) {
            await conn.query(
              `INSERT INTO message_attachments (id, message_id, mailbox_id, filename, content_type, size_bytes, storage_path)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                crypto.randomUUID(),
                rcptMsgId,
                localBox.id,
                att.filename,
                att.contentType,
                att.sizeBytes,
                att.storagePath,
              ]
            );
          }

          await conn.query(
            `INSERT INTO mailbox_usage (mailbox_id, used_bytes, message_count) VALUES (?, ?, 1)
             ON DUPLICATE KEY UPDATE used_bytes = used_bytes + VALUES(used_bytes), message_count = message_count + 1`,
            [localBox.id, approxBytes]
          );

          await conn.query(
            `INSERT IGNORE INTO mail_queue (id, message_id, recipient, trace_id, status)
             VALUES (?, ?, ?, ?, 'sent')`,
            [crypto.randomUUID(), messageId, rcpt, traceId]
          );

          localDelivered += 1;
          notifyQueue.push({
            mailboxId: String(localBox.id),
            domainId: String(localBox.domain_id),
          });
          continue;
        }
      }

      await conn.query(
        `INSERT IGNORE INTO mail_queue (id, message_id, recipient, trace_id, status)
         VALUES (?, ?, ?, ?, 'pending')`,
        [crypto.randomUUID(), messageId, rcpt, traceId]
      );
      queuedExternal += 1;
    }

    let deliveryEngine: "rust" | "nextjs-fallback" = "rust";
    const rt = getRuntimeConfig();
    const isLocalEngine =
      rt.internal_api_url.includes("127.0.0.1") || rt.internal_api_url.includes("localhost");
    let internalSecret = rt.internal_api_secret || process.env.INTERNAL_API_SECRET || "";
    if (!internalSecret && isLocalEngine) {
      internalSecret = "pingmail-dev-internal-secret";
      console.warn(
        "[mail/send] INTERNAL_API_SECRET is not set; using dev-only localhost fallback secret."
      );
    }

    const allowDevFallback = process.env.ALLOW_NEXTJS_MAIL_FALLBACK === "true";
    let rustDelivered = false;
    let rustFailureReason = "";

    if (!internalSecret) {
      rustFailureReason = "INTERNAL_API_SECRET is not configured for non-local Rust engine.";
    } else {
      try {
        const rustRes = await fetch(`${rt.internal_api_url.replace(/\/+$/, "")}/internal/mail/deliver`, {
          method: "POST",
          signal: AbortSignal.timeout(2500),
          headers: {
            "Content-Type": "message/rfc822",
            "X-Internal-Secret": internalSecret,
            "X-Mail-Root": MAIL_DATA_ROOT,
            "X-Targets": emlTargets.map((t) => `${t.mailboxId}:${t.messageId}`).join(","),
            "X-Subject": subject.replace(/[\r\n]+/g, " "),
            "X-Trace-Id": traceId,
            "X-External-Count": String(queuedExternal),
          },
          body: emlContent,
        });
        if (rustRes.status === 422) {
          await conn.rollback();
          return fail("SPAM_REJECTED", "Message rejected by Rust mail engine security filter.", 422);
        }
        if (rustRes.ok) {
          const rustData = (await rustRes.json().catch(() => null)) as {
            success?: boolean;
            data?: { eml_written?: number };
          } | null;
          if (rustData?.success && Number(rustData.data?.eml_written ?? 0) === emlTargets.length) {
            rustDelivered = true;
          } else {
            rustFailureReason = `Rust engine short-wrote ${Number(rustData?.data?.eml_written ?? 0)}/${emlTargets.length} .eml files.`;
          }
        } else {
          rustFailureReason = `Rust engine returned HTTP ${rustRes.status}.`;
        }
      } catch (err) {
        rustFailureReason = err instanceof Error ? err.message : "Rust engine unreachable.";
      }
    }

    if (!rustDelivered) {
      if (!allowDevFallback) {
        await conn.rollback();
        for (const att of storedAttachments) {
          await fs.unlink(att.storagePath).catch(() => {});
        }
        await pool
          .query(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mail.send.engine_unavailable', 'mail_queue', ?, ?)",
            [
              crypto.randomUUID(),
              auth.mailbox.id,
              traceId,
              JSON.stringify({
                trace_id: traceId,
                message_id: messageId,
                reason: rustFailureReason,
                internal_api_url: rt.internal_api_url,
              }),
            ]
          )
          .catch(() => {});
        return fail(
          "RUST_ENGINE_UNAVAILABLE",
          `Rust mail engine is unavailable (${rustFailureReason}). Message was not sent.`,
          503
        );
      }

      deliveryEngine = "nextjs-fallback";
      console.warn(
        `[mail/send] ALLOW_NEXTJS_MAIL_FALLBACK=true: delivering trace ${traceId} via nextjs-fallback (${rustFailureReason})`
      );
      for (const target of emlTargets) {
        await fs.mkdir(path.dirname(target.blobPath), { recursive: true });
        await fs.writeFile(target.blobPath, emlContent, "utf8");
      }
    }

    await conn.query(
      "UPDATE mail_queue SET delivery_engine = ? WHERE trace_id = ?",
      [deliveryEngine, traceId]
    );
    await conn.query(
      "UPDATE messages SET delivery_engine = ? WHERE trace_id = ?",
      [deliveryEngine, traceId]
    );
    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, 'mail.send', 'mail_queue', ?, ?)",
      [
        crypto.randomUUID(),
        auth.mailbox.id,
        traceId,
        JSON.stringify({
          trace_id: traceId,
          message_id: messageId,
          delivery_engine: deliveryEngine,
          local_delivered: localDelivered,
          queued_external: queuedExternal,
        }),
      ]
    );

    await conn.commit();

    for (const n of notifyQueue) {
      await emitWorkspaceNotification({
        mailboxId: n.mailboxId,
        domainId: n.domainId,
        appKey: "mail",
        eventType: "new_mail",
        title: `New email from ${auth.mailbox.email}`,
        body: subject || "(No subject)",
        linkUrl: "/webmail",
      }).catch(() => {});
    }

    return ok(
      {
        message_id: messageId,
        trace_id: traceId,
        delivery_engine: deliveryEngine,
        queued_recipients: recipients.length,
        local_delivered: localDelivered,
        queued_external: queuedExternal,
        attachments_count: storedAttachments.length,
      },
      202
    );
  } catch (err) {
    await conn.rollback().catch(() => {});
    const message = err instanceof Error ? err.message : "Failed to send message";
    return fail("SEND_FAILED", message, 500);
  } finally {
    conn.release();
  }
}
