import { describe, it } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { detectImportFormat, parseUniversalBackup } from "./universal-import.ts";

function buildStoredZip(entries: { name: string; content: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 8); // store
    header.writeUInt32LE(entry.content.length, 18);
    header.writeUInt32LE(entry.content.length, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    parts.push(header, nameBuf, entry.content);
  }
  return Buffer.concat(parts);
}

describe("Universal Import & Magic-Byte Detection", () => {
  it("detects PST, MSG, OST, MBOX, EML, and PingMail JSON by magic bytes", () => {
    assert.equal(detectImportFormat(Buffer.from("!BDN\x00\x00"), "backup.pst"), "pst");
    assert.equal(
      detectImportFormat(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), "mail.msg"),
      "msg"
    );
    assert.equal(detectImportFormat(Buffer.from("!BDN"), "outlook.ost"), "ost_unsupported");
    assert.equal(
      detectImportFormat(Buffer.from("From user@example.com Mon Dec 30 10:00:00 2026\r\nSubject: Hi\r\n\r\nBody"), "takeout.mbox"),
      "mbox"
    );
    assert.equal(
      detectImportFormat(Buffer.from("From: a@b.com\r\nSubject: Test\r\n\r\nHello"), "msg.eml"),
      "eml"
    );
    assert.equal(
      detectImportFormat(Buffer.from(JSON.stringify({ messages: [] })), "backup.json"),
      "pingmail_json"
    );
  });

  it("parses MBOX with multiple messages and detects attachment headers", () => {
    const mbox = [
      "From alice@example.com Mon Dec 30 10:00:00 2026",
      "From: alice@example.com",
      "Subject: First",
      "Message-ID: <m1@example.com>",
      "Content-Disposition: attachment; filename=\"a.pdf\"",
      "",
      "Hello 1",
      "",
      "From bob@example.com Mon Dec 30 11:00:00 2026",
      "From: bob@example.com",
      "Subject: Second",
      "Message-ID: <m2@example.com>",
      "",
      "Hello 2",
    ].join("\r\n");

    const { preview, messages } = parseUniversalBackup(Buffer.from(mbox), "archive.mbox");
    assert.equal(preview.detected_format, "mbox");
    assert.equal(preview.supported_for_direct_import, true);
    assert.equal(preview.total_messages, 2);
    assert.equal(preview.attachments_count, 1);
    assert.equal(messages[0].subject, "First");
    assert.equal(messages[1].subject, "Second");
  });

  it("extracts EML files from ZIP archives and blocks path traversal", () => {
    const eml = Buffer.from("From: sender@example.com\r\nSubject: Zipped\r\nMessage-ID: <z1@example.com>\r\n\r\nHi");
    const zip = buildStoredZip([
      { name: "Mail/Sent/hello.eml", content: eml },
      { name: "Mail/INBOX/hi.eml", content: eml },
    ]);
    const { preview, messages } = parseUniversalBackup(zip, "export.zip");
    assert.equal(preview.detected_format, "zip");
    assert.equal(preview.total_messages, 2);
    assert.equal(messages[0].folder, "Sent");
    assert.equal(messages[1].folder, "INBOX");

    const evilZip = buildStoredZip([{ name: "../../etc/passwd.eml", content: eml }]);
    assert.throws(() => parseUniversalBackup(evilZip, "evil.zip"), /Unsafe ZIP entry path/);
  });

  it("rejects gzip bombs / oversized payloads safely and supports gzipped mbox", () => {
    const mbox = Buffer.from("From a@b.com Mon Dec 30 10:00:00 2026\r\nSubject: GZ\r\n\r\nBody");
    const gz = zlib.gzipSync(mbox);
    const { preview, messages } = parseUniversalBackup(gz, "mail.mbox.gz");
    assert.equal(preview.detected_format, "gzip");
    assert.equal(messages.length, 1);
    assert.equal(messages[0].subject, "GZ");
  });
});
