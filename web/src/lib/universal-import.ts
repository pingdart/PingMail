import crypto from "node:crypto";
import zlib from "node:zlib";

export type DetectedImportFormat =
  | "pingmail_json"
  | "mbox"
  | "eml"
  | "pst"
  | "ost_unsupported"
  | "msg"
  | "zip"
  | "gzip"
  | "tar"
  | "csv"
  | "vcard"
  | "unknown";

export interface CanonicalImportMessage {
  folder: string;
  messageId: string;
  from: string;
  subject: string;
  receivedAt?: string;
  isRead: boolean;
  isStarred: boolean;
  raw: string;
  snippet: string;
  attachmentCount: number;
}

export interface ImportPreviewSummary {
  detected_format: DetectedImportFormat;
  format_label: string;
  supported_for_direct_import: boolean;
  warning?: string;
  folders: { name: string; count: number }[];
  total_messages: number;
  attachments_count: number;
  contacts_count: number;
}

const MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 2000;

/**
 * Detects file format from magic bytes first, falling back to structure inspection.
 * Never trusts file extensions alone.
 */
export function detectImportFormat(buf: Buffer, filename: string): DetectedImportFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".ost")) return "ost_unsupported";

  // Outlook PST magic: "!BDN" (0x21 0x42 0x44 0x4E)
  if (buf.length >= 4 && buf[0] === 0x21 && buf[1] === 0x42 && buf[2] === 0x44 && buf[3] === 0x4e) {
    return "pst";
  }
  // OLE2 Compound Document (Outlook .msg): D0 CF 11 E0 A1 B1 1A E1
  if (
    buf.length >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0
  ) {
    return "msg";
  }
  // ZIP magic: PK\x03\x04
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return "zip";
  }
  // GZIP magic: 1F 8B
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return "gzip";
  }
  // TAR ustar magic at offset 257
  if (buf.length >= 263 && buf.subarray(257, 262).toString("ascii") === "ustar") {
    return "tar";
  }

  const head = buf.subarray(0, 4096).toString("utf8").trimStart();
  if (head.startsWith("{")) {
    try {
      const parsed = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
      if (Array.isArray(parsed.messages)) return "pingmail_json";
    } catch {
      // not valid JSON
    }
  }
  if (/^BEGIN:VCARD/im.test(head)) return "vcard";
  if (/^From\s+\S+/m.test(head)) return "mbox";
  if (/^(From|Return-Path|Delivered-To|Received|Message-ID|Subject|MIME-Version):/im.test(head)) {
    return "eml";
  }
  if (lower.endsWith(".csv") && head.includes(",")) return "csv";
  return "unknown";
}

function parseRfc5322(raw: string, folder = "INBOX"): CanonicalImportMessage {
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerBlock = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const bodyBlock = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, "") : "";

  let from = "imported@external";
  let subject = "(No Subject)";
  let messageId = "";
  let receivedAt: string | undefined;
  let isRead = false;
  let isStarred = false;

  for (const line of headerBlock.split(/\r?\n/)) {
    if (/^From:\s*/i.test(line)) from = line.replace(/^From:\s*/i, "").trim();
    else if (/^Subject:\s*/i.test(line)) {
      subject = line.replace(/^Subject:\s*/i, "").trim();
    } else if (/^Message-ID:\s*/i.test(line)) {
      messageId = line.replace(/^Message-ID:\s*/i, "").trim();
    } else if (/^Date:\s*/i.test(line)) {
      const d = new Date(line.replace(/^Date:\s*/i, "").trim());
      if (!Number.isNaN(d.getTime())) receivedAt = d.toISOString();
    } else if (/^Status:\s*/i.test(line) && line.toUpperCase().includes("R")) {
      isRead = true;
    } else if (/^X-Mozilla-Status:\s*/i.test(line)) {
      const val = parseInt(line.split(":")[1]?.trim() ?? "0", 16);
      if ((val & 0x0001) !== 0) isRead = true;
      if ((val & 0x0004) !== 0) isStarred = true;
    }
  }

  if (!messageId) {
    const fp = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24);
    messageId = `<fp-${fp}@pingmail.import>`;
  }

  const attachmentMatches = raw.match(/Content-Disposition:\s*attachment/gi);
  const attachmentCount = attachmentMatches ? attachmentMatches.length : 0;

  return {
    folder,
    messageId,
    from,
    subject,
    receivedAt,
    isRead,
    isStarred,
    raw,
    snippet: bodyBlock.replace(/\s+/g, " ").trim().slice(0, 240),
    attachmentCount,
  };
}

/**
 * Minimal safe TAR reader (blocks 512 bytes) with path-traversal and size-bomb guards.
 */
function extractTarMessages(tarBuf: Buffer): CanonicalImportMessage[] {
  const messages: CanonicalImportMessage[] = [];
  let offset = 0;
  let entries = 0;
  let totalBytes = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    entries++;
    if (entries > MAX_ARCHIVE_ENTRIES) throw new Error("Archive entry limit exceeded.");

    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const sizeOctal = header.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = parseInt(sizeOctal || "0", 8) || 0;
    const typeFlag = String.fromCharCode(header[156] || 48);
    offset += 512;

    if (name.includes("..") || name.startsWith("/")) {
      throw new Error("Unsafe archive entry path rejected.");
    }
    totalBytes += size;
    if (totalBytes > MAX_EXTRACTED_BYTES) {
      throw new Error("Archive uncompressed size limit exceeded.");
    }

    const content = tarBuf.subarray(offset, offset + size);
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;

    if ((typeFlag === "0" || typeFlag === "\0") && size > 0) {
      const lower = name.toLowerCase();
      const parts = name.split("/").filter(Boolean);
      const folder =
        parts.find((p) => /^(INBOX|Sent|Drafts|Trash|Archive|Spam)$/i.test(p)) ?? "INBOX";
      if (lower.endsWith(".eml") || /\/(cur|new)\//.test(lower)) {
        messages.push(parseRfc5322(content.toString("utf8"), folder));
      } else if (lower.endsWith(".mbox") || lower.endsWith(".mbx")) {
        const chunks = content.toString("utf8").split(/\r?\n(?=From\s+\S+)/);
        for (const ch of chunks) {
          const clean = ch.replace(/^From\s+[^\r\n]+\r?\n/, "").trim();
          if (clean) messages.push(parseRfc5322(clean, folder));
        }
      }
    }
  }
  return messages;
}

/**
 * Minimal safe ZIP reader (Store=0 and Deflate=8) with path-traversal and ZIP-bomb guards.
 */
function extractZipMessages(zipBuf: Buffer): CanonicalImportMessage[] {
  const messages: CanonicalImportMessage[] = [];
  let offset = 0;
  let entries = 0;
  let totalBytes = 0;

  while (offset + 30 <= zipBuf.length) {
    if (zipBuf.readUInt32LE(offset) !== 0x04034b50) break;
    entries++;
    if (entries > MAX_ARCHIVE_ENTRIES) throw new Error("ZIP entry limit exceeded.");

    const compression = zipBuf.readUInt16LE(offset + 8);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const uncompSize = zipBuf.readUInt32LE(offset + 22);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);

    const nameStart = offset + 30;
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    offset = dataEnd;

    if (name.includes("..") || name.startsWith("/")) {
      throw new Error("Unsafe ZIP entry path rejected.");
    }
    totalBytes += uncompSize;
    if (totalBytes > MAX_EXTRACTED_BYTES) {
      throw new Error("ZIP bomb protection: uncompressed size limit exceeded.");
    }
    if (compSize === 0 || name.endsWith("/")) continue;

    const rawSlice = zipBuf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (compression === 0) data = rawSlice;
    else if (compression === 8) data = zlib.inflateRawSync(rawSlice, { maxOutputLength: MAX_EXTRACTED_BYTES });
    else continue;

    const lower = name.toLowerCase();
    const parts = name.split("/").filter(Boolean);
    const folder =
      parts.find((p) => /^(INBOX|Sent|Drafts|Trash|Archive|Spam)$/i.test(p)) ?? "INBOX";

    if (lower.endsWith(".eml") || /\/(cur|new)\//.test(lower)) {
      messages.push(parseRfc5322(data.toString("utf8"), folder));
    } else if (lower.endsWith(".mbox") || lower.endsWith(".mbx")) {
      const chunks = data.toString("utf8").split(/\r?\n(?=From\s+\S+)/);
      for (const ch of chunks) {
        const clean = ch.replace(/^From\s+[^\r\n]+\r?\n/, "").trim();
        if (clean) messages.push(parseRfc5322(clean, folder));
      }
    }
  }
  return messages;
}

export function parseUniversalBackup(
  buf: Buffer,
  filename: string
): { preview: ImportPreviewSummary; messages: CanonicalImportMessage[] } {
  const format = detectImportFormat(buf, filename);
  const messages: CanonicalImportMessage[] = [];
  let contactsCount = 0;

  if (format === "ost_unsupported") {
    return {
      preview: {
        detected_format: format,
        format_label: "Outlook Offline Cache (.ost)",
        supported_for_direct_import: false,
        warning:
          ".ost files are Outlook offline caches and not equivalent to .pst archives. Export to .pst from Outlook before importing.",
        folders: [],
        total_messages: 0,
        attachments_count: 0,
        contacts_count: 0,
      },
      messages: [],
    };
  }

  if (format === "pst" || format === "msg") {
    return {
      preview: {
        detected_format: format,
        format_label: format === "pst" ? "Outlook Personal Folders (.pst)" : "Outlook Message (.msg)",
        supported_for_direct_import: false,
        warning:
          format === "pst"
            ? "PST detected by !BDN magic header. Requires Python/libpff (readpst) worker on the Linux mail server."
            : "MSG OLE2 detected. Requires Python extract-msg worker on the Linux mail server.",
        folders: [],
        total_messages: 0,
        attachments_count: 0,
        contacts_count: 0,
      },
      messages: [],
    };
  }

  if (format === "pingmail_json") {
    const parsed = JSON.parse(buf.toString("utf8")) as {
      messages?: {
        folder?: string;
        message_id_header?: string;
        from_addr?: string;
        subject?: string;
        body?: string;
        snippet?: string;
        is_read?: boolean;
        is_starred?: boolean;
        received_at?: string;
      }[];
      contacts?: unknown[];
    };
    contactsCount = Array.isArray(parsed.contacts) ? parsed.contacts.length : 0;
    for (const m of parsed.messages ?? []) {
      const body = String(m.body ?? m.snippet ?? "");
      messages.push({
        folder: String(m.folder ?? "INBOX"),
        messageId: String(m.message_id_header ?? `<restored-${crypto.randomUUID()}@pingmail>`),
        from: String(m.from_addr ?? "unknown@pingmail"),
        subject: String(m.subject ?? "(No subject)"),
        receivedAt: m.received_at,
        isRead: Boolean(m.is_read),
        isStarred: Boolean(m.is_starred),
        raw: body,
        snippet: body.slice(0, 240),
        attachmentCount: 0,
      });
    }
  } else if (format === "mbox") {
    const chunks = buf.toString("utf8").split(/\r?\n(?=From\s+\S+)/);
    for (const ch of chunks) {
      const clean = ch.replace(/^From\s+[^\r\n]+\r?\n/, "").trim();
      if (clean) messages.push(parseRfc5322(clean, "INBOX"));
    }
  } else if (format === "eml") {
    messages.push(parseRfc5322(buf.toString("utf8"), "INBOX"));
  } else if (format === "zip") {
    messages.push(...extractZipMessages(buf));
  } else if (format === "tar") {
    messages.push(...extractTarMessages(buf));
  } else if (format === "gzip") {
    const gunzipped = zlib.gunzipSync(buf, { maxOutputLength: MAX_EXTRACTED_BYTES });
    if (gunzipped.length >= 263 && gunzipped.subarray(257, 262).toString("ascii") === "ustar") {
      messages.push(...extractTarMessages(gunzipped));
    } else if (/^From\s+\S+/m.test(gunzipped.subarray(0, 1024).toString("utf8"))) {
      const chunks = gunzipped.toString("utf8").split(/\r?\n(?=From\s+\S+)/);
      for (const ch of chunks) {
        const clean = ch.replace(/^From\s+[^\r\n]+\r?\n/, "").trim();
        if (clean) messages.push(parseRfc5322(clean, "INBOX"));
      }
    }
  }

  const folderCounts = new Map<string, number>();
  let attachmentsCount = 0;
  for (const m of messages) {
    folderCounts.set(m.folder, (folderCounts.get(m.folder) ?? 0) + 1);
    attachmentsCount += m.attachmentCount;
  }

  const labels: Record<DetectedImportFormat, string> = {
    pingmail_json: "PingMail JSON Backup",
    mbox: "MBOX Mailbox (.mbox / .mbx)",
    eml: "Email Message (.eml)",
    pst: "Outlook PST",
    ost_unsupported: "Outlook OST (Unsupported)",
    msg: "Outlook MSG",
    zip: "ZIP Archive (Maildir / MBOX / EML)",
    gzip: "GZIP Archive (.tar.gz / .mbox.gz)",
    tar: "TAR Archive (Maildir / MBOX)",
    csv: "CSV Contacts",
    vcard: "vCard Contacts",
    unknown: "Unrecognized Format",
  };

  return {
    preview: {
      detected_format: format,
      format_label: labels[format],
      supported_for_direct_import:
        format !== "unknown" && format !== "csv" && format !== "vcard",
      warning:
        format === "unknown"
          ? "Could not recognize file format from magic bytes."
          : format === "csv" || format === "vcard"
            ? "Contact file detected. Use Contacts → Import CSV / vCard to import contacts."
            : undefined,
      folders: Array.from(folderCounts.entries()).map(([name, count]) => ({ name, count })),
      total_messages: messages.length,
      attachments_count: attachmentsCount,
      contacts_count: contactsCount,
    },
    messages,
  };
}
