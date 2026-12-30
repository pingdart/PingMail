import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";

function parseCsvRows(csv: string): { name: string; email: string; phone?: string; company?: string; job_title?: string; notes?: string }[] {
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ""));
  const out: { name: string; email: string; phone?: string; company?: string; job_title?: string; notes?: string }[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? "";
    });
    const email = (row.email || row["e-mail"] || "").toLowerCase();
    const name = row.name || row["full name"] || email.split("@")[0] || "";
    if (email && email.includes("@")) {
      out.push({
        name,
        email,
        phone: row.phone || row.mobile || undefined,
        company: row.company || row.organization || undefined,
        job_title: row.job_title || row.title || undefined,
        notes: row.notes || undefined,
      });
    }
  }
  return out;
}

function parseVcardRows(vcf: string): { name: string; email: string; phone?: string; company?: string; job_title?: string; notes?: string }[] {
  const cards = vcf.split(/BEGIN:VCARD/i).slice(1);
  const out: { name: string; email: string; phone?: string; company?: string; job_title?: string; notes?: string }[] = [];
  for (const card of cards) {
    const lines = card.split(/\r?\n/);
    let name = "";
    let email = "";
    let phone = "";
    let company = "";
    let job_title = "";
    let notes = "";
    for (const raw of lines) {
      const line = raw.trim();
      if (/^FN:/i.test(line)) name = line.slice(3).trim();
      else if (/^EMAIL[^:]*:/i.test(line)) email = line.split(":").slice(1).join(":").trim().toLowerCase();
      else if (/^TEL[^:]*:/i.test(line)) phone = line.split(":").slice(1).join(":").trim();
      else if (/^ORG:/i.test(line)) company = line.slice(4).trim();
      else if (/^TITLE:/i.test(line)) job_title = line.slice(6).trim();
      else if (/^NOTE:/i.test(line)) notes = line.slice(5).trim();
    }
    if (email && email.includes("@")) {
      out.push({
        name: name || email.split("@")[0],
        email,
        phone: phone || undefined,
        company: company || undefined,
        job_title: job_title || undefined,
        notes: notes || undefined,
      });
    }
  }
  return out;
}

export async function GET(req: Request) {
  const access = await requireWorkspaceAccess("contacts");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

  const [personalRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT c.id, c.mailbox_id, c.name, c.email, c.notes, c.created_at,
            p.phone, p.company, p.job_title, p.secondary_email, p.address, p.birthday, p.is_shared
     FROM contacts c
     LEFT JOIN workspace_contact_profiles p ON p.contact_id = c.id
     WHERE c.mailbox_id = ? OR (p.domain_id = ? AND p.is_shared = TRUE)
     ORDER BY c.name ASC`,
    [mailbox.id, mailbox.domain_id]
  );

  const [directoryRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, email, display_name, status
     FROM mailboxes
     WHERE domain_id = ? AND status = 'active'
     ORDER BY display_name ASC, email ASC`,
    [mailbox.domain_id]
  );

  const [groupRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT g.id, g.name, m.contact_id
     FROM workspace_contact_groups g
     LEFT JOIN workspace_contact_group_members m ON m.group_id = g.id
     WHERE g.mailbox_id = ?
     ORDER BY g.name ASC`,
    [mailbox.id]
  );

  const groupMap = new Map<string, { id: string; name: string; contact_ids: string[] }>();
  const contactGroupMap = new Map<string, string[]>();
  for (const r of groupRows) {
    const gid = String(r.id);
    if (!groupMap.has(gid)) {
      groupMap.set(gid, { id: gid, name: String(r.name), contact_ids: [] });
    }
    if (r.contact_id) {
      const cid = String(r.contact_id);
      groupMap.get(gid)!.contact_ids.push(cid);
      const list = contactGroupMap.get(cid) ?? [];
      list.push(gid);
      contactGroupMap.set(cid, list);
    }
  }

  let contacts = personalRows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    email: String(r.email),
    phone: r.phone ? String(r.phone) : "",
    company: r.company ? String(r.company) : "",
    notes: r.notes ? String(r.notes) : "",
    job_title: r.job_title ? String(r.job_title) : "",
    secondary_email: r.secondary_email ? String(r.secondary_email) : "",
    address: r.address ? String(r.address) : "",
    birthday: r.birthday ? String(r.birthday) : "",
    is_shared: Boolean(r.is_shared),
    is_owner: String(r.mailbox_id) === mailbox.id,
    group_ids: contactGroupMap.get(String(r.id)) ?? [],
  }));

  let directory = directoryRows.map((r) => ({
    id: String(r.id),
    name: String(r.display_name || r.email),
    email: String(r.email),
  }));

  if (q) {
    contacts = contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
    directory = directory.filter(
      (d) => d.name.toLowerCase().includes(q) || d.email.toLowerCase().includes(q)
    );
  }

  return ok({
    contacts,
    directory,
    groups: Array.from(groupMap.values()),
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("contacts");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const action = typeof body.action === "string" ? body.action : "create";

  if (action === "create_group") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return fail("VALIDATION_ERROR", "Group name is required.", 400);
    const id = crypto.randomUUID();
    await getPool().query(
      "INSERT INTO workspace_contact_groups (id, mailbox_id, domain_id, name) VALUES (?, ?, ?, ?)",
      [id, mailbox.id, mailbox.domain_id, name]
    );
    return ok({ id, name }, 201);
  }

  if (action === "assign_group") {
    const groupId = typeof body.group_id === "string" ? body.group_id.trim() : "";
    const contactId = typeof body.contact_id === "string" ? body.contact_id.trim() : "";
    const member = body.member !== false;
    if (!groupId || !contactId) {
      return fail("VALIDATION_ERROR", "group_id and contact_id are required.", 400);
    }
    const [gRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_contact_groups WHERE id = ? AND mailbox_id = ? LIMIT 1",
      [groupId, mailbox.id]
    );
    if (gRows.length === 0) return fail("NOT_FOUND", "Contact group not found.", 404);
    if (member) {
      await getPool().query(
        "INSERT IGNORE INTO workspace_contact_group_members (group_id, contact_id) VALUES (?, ?)",
        [groupId, contactId]
      );
    } else {
      await getPool().query(
        "DELETE FROM workspace_contact_group_members WHERE group_id = ? AND contact_id = ?",
        [groupId, contactId]
      );
    }
    return ok({ group_id: groupId, contact_id: contactId, member });
  }

  if (action === "import") {
    const format = body.format === "vcard" ? "vcard" : "csv";
    const content = typeof body.content === "string" ? body.content : "";
    if (!content.trim()) return fail("VALIDATION_ERROR", "Import content is required.", 400);
    const parsed = format === "vcard" ? parseVcardRows(content) : parseCsvRows(content);
    let imported = 0;
    let skipped = 0;
    for (const item of parsed) {
      const [dup] = await getPool().query<mysql.RowDataPacket[]>(
        "SELECT id FROM contacts WHERE mailbox_id = ? AND email = ? LIMIT 1",
        [mailbox.id, item.email]
      );
      if (dup.length > 0) {
        skipped++;
        continue;
      }
      const id = crypto.randomUUID();
      await getPool().query(
        "INSERT INTO contacts (id, mailbox_id, name, email, group_name, notes) VALUES (?, ?, ?, ?, '', ?)",
        [id, mailbox.id, item.name, item.email, item.notes ?? ""]
      );
      await getPool().query(
        "INSERT INTO workspace_contact_profiles (contact_id, domain_id, phone, company, job_title, is_shared) VALUES (?, ?, ?, ?, ?, FALSE)",
        [id, mailbox.domain_id, item.phone ?? null, item.company ?? null, item.job_title ?? null]
      );
      imported++;
    }
    return ok({ imported, skipped, total_parsed: parsed.length }, 201);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!name || !email || !email.includes("@")) {
    return fail("VALIDATION_ERROR", "Valid name and email are required.", 400);
  }

  const [dup] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM contacts WHERE mailbox_id = ? AND email = ? LIMIT 1",
    [mailbox.id, email]
  );
  if (dup.length > 0) {
    return fail("DUPLICATE_CONTACT", "A contact with this email already exists.", 409);
  }

  const id = crypto.randomUUID();
  await getPool().query(
    "INSERT INTO contacts (id, mailbox_id, name, email, group_name, notes) VALUES (?, ?, ?, ?, '', ?)",
    [
      id,
      mailbox.id,
      name,
      email,
      typeof body.notes === "string" ? body.notes.trim() : "",
    ]
  );

  await getPool().query(
    `INSERT INTO workspace_contact_profiles
      (contact_id, domain_id, phone, company, job_title, secondary_email, address, birthday, is_shared)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      mailbox.domain_id,
      typeof body.phone === "string" ? body.phone.trim() || null : null,
      typeof body.company === "string" ? body.company.trim() || null : null,
      typeof body.job_title === "string" ? body.job_title.trim() || null : null,
      typeof body.secondary_email === "string" ? body.secondary_email.trim().toLowerCase() || null : null,
      typeof body.address === "string" ? body.address.trim() || null : null,
      typeof body.birthday === "string" && body.birthday.trim() ? body.birthday.trim() : null,
      body.is_shared === true,
    ]
  );

  return ok({ id, name, email }, 201);
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("contacts");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return fail("VALIDATION_ERROR", "Contact id is required.", 400);

  const [existing] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM contacts WHERE id = ? AND mailbox_id = ? LIMIT 1",
    [id, mailbox.id]
  );
  if (existing.length === 0) return fail("NOT_FOUND", "Contact not found.", 404);

  await getPool().query(
    "UPDATE contacts SET name = COALESCE(?, name), notes = COALESCE(?, notes) WHERE id = ? AND mailbox_id = ?",
    [
      typeof body.name === "string" && body.name.trim() ? body.name.trim() : null,
      typeof body.notes === "string" ? body.notes.trim() : null,
      id,
      mailbox.id,
    ]
  );

  const [prof] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT contact_id FROM workspace_contact_profiles WHERE contact_id = ? LIMIT 1",
    [id]
  );
  if (prof.length > 0) {
    await getPool().query(
      `UPDATE workspace_contact_profiles
       SET phone = ?, company = ?, job_title = ?, secondary_email = ?, address = ?, birthday = ?, is_shared = ?, updated_at = CURRENT_TIMESTAMP
       WHERE contact_id = ?`,
      [
        typeof body.phone === "string" ? body.phone.trim() || null : null,
        typeof body.company === "string" ? body.company.trim() || null : null,
        typeof body.job_title === "string" ? body.job_title.trim() || null : null,
        typeof body.secondary_email === "string" ? body.secondary_email.trim().toLowerCase() || null : null,
        typeof body.address === "string" ? body.address.trim() || null : null,
        typeof body.birthday === "string" && body.birthday.trim() ? body.birthday.trim() : null,
        body.is_shared === true,
        id,
      ]
    );
  } else {
    await getPool().query(
      `INSERT INTO workspace_contact_profiles
        (contact_id, domain_id, phone, company, job_title, secondary_email, address, birthday, is_shared)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        mailbox.domain_id,
        typeof body.phone === "string" ? body.phone.trim() || null : null,
        typeof body.company === "string" ? body.company.trim() || null : null,
        typeof body.job_title === "string" ? body.job_title.trim() || null : null,
        typeof body.secondary_email === "string" ? body.secondary_email.trim().toLowerCase() || null : null,
        typeof body.address === "string" ? body.address.trim() || null : null,
        typeof body.birthday === "string" && body.birthday.trim() ? body.birthday.trim() : null,
        body.is_shared === true,
      ]
    );
  }

  return ok({ id, updated: true });
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("contacts");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const id = url.searchParams.get("id")?.trim() ?? "";
  const groupId = url.searchParams.get("group_id")?.trim() ?? "";

  if (groupId) {
    await getPool().query("DELETE FROM workspace_contact_group_members WHERE group_id = ?", [groupId]);
    await getPool().query(
      "DELETE FROM workspace_contact_groups WHERE id = ? AND mailbox_id = ?",
      [groupId, mailbox.id]
    );
    return ok({ deleted_group: groupId });
  }

  if (!id) return fail("VALIDATION_ERROR", "Contact id is required.", 400);
  await getPool().query("DELETE FROM workspace_contact_group_members WHERE contact_id = ?", [id]);
  await getPool().query("DELETE FROM workspace_contact_profiles WHERE contact_id = ? AND domain_id = ?", [
    id,
    mailbox.domain_id,
  ]);
  await getPool().query("DELETE FROM contacts WHERE id = ? AND mailbox_id = ?", [id, mailbox.id]);

  return ok({ deleted: id });
}
