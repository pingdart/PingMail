import type mysql from "mysql2/promise";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

export function sanitizeCsvCell(val: unknown): string {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export async function GET(req: Request) {
  const access = await requireWorkspaceAccess("contacts");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const format = url.searchParams.get("format") === "vcard" ? "vcard" : "csv";

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT c.name, c.email, c.phone, c.company, c.notes, p.job_title
     FROM contacts c
     LEFT JOIN workspace_contact_profiles p ON p.contact_id = c.id
     WHERE c.mailbox_id = ?
     ORDER BY c.name ASC`,
    [mailbox.id]
  );

  if (format === "vcard") {
    const vcf = rows
      .map((r) =>
        [
          "BEGIN:VCARD",
          "VERSION:3.0",
          `FN:${String(r.name ?? "")}`,
          `EMAIL;TYPE=INTERNET:${String(r.email ?? "")}`,
          r.phone ? `TEL;TYPE=CELL:${String(r.phone)}` : "",
          r.company ? `ORG:${String(r.company)}` : "",
          r.job_title ? `TITLE:${String(r.job_title)}` : "",
          r.notes ? `NOTE:${String(r.notes)}` : "",
          "END:VCARD",
        ]
          .filter(Boolean)
          .join("\r\n")
      )
      .join("\r\n");

    return new Response(vcf, {
      headers: {
        "Content-Type": "text/vcard; charset=utf-8",
        "Content-Disposition": 'attachment; filename="pingmail-contacts.vcf"',
      },
    });
  }

  const header = "Name,Email,Phone,Company,Job Title,Notes";
  const lines = rows.map((r) =>
    [r.name, r.email, r.phone, r.company, r.job_title, r.notes]
      .map(sanitizeCsvCell)
      .join(",")
  );
  const csv = [header, ...lines].join("\r\n");

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="pingmail-contacts.csv"',
    },
  });
}
