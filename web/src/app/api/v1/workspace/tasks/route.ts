import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { getPool } from "@/lib/db";
import { requireWorkspaceAccess } from "@/lib/workspace-auth";
import { emitWorkspaceNotification } from "@/lib/workspace-notifications";

export async function GET() {
  const access = await requireWorkspaceAccess("tasks");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const [existingLists] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id FROM workspace_task_lists WHERE owner_mailbox_id = ? LIMIT 1",
    [mailbox.id]
  );
  if (existingLists.length === 0) {
    await getPool().query(
      `INSERT INTO workspace_task_lists (id, domain_id, owner_mailbox_id, name, color, is_shared)
       VALUES (?, ?, ?, 'My Tasks', '#06122E', FALSE)`,
      [crypto.randomUUID(), mailbox.domain_id, mailbox.id]
    );
  }

  const [listRows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, owner_mailbox_id, name, color, is_shared
     FROM workspace_task_lists
     WHERE owner_mailbox_id = ? OR (domain_id = ? AND is_shared = TRUE)
     ORDER BY name ASC`,
    [mailbox.id, mailbox.domain_id]
  );

  const lists = listRows.map((l) => ({
    id: String(l.id),
    name: String(l.name),
    color: String(l.color),
    is_shared: Boolean(l.is_shared),
    is_owner: String(l.owner_mailbox_id) === mailbox.id,
  }));

  const [memberRows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, email, display_name FROM mailboxes WHERE domain_id = ? AND status = 'active' ORDER BY display_name ASC",
    [mailbox.domain_id]
  );
  const memberEmailMap = new Map<string, string>();
  const team_members = memberRows.map((m) => {
    const id = String(m.id);
    const email = String(m.email);
    memberEmailMap.set(id, email);
    return { id, email, name: String(m.display_name || email) };
  });

  const listIds = lists.map((l) => l.id);
  let taskRows: mysql.RowDataPacket[] = [];
  if (listIds.length > 0) {
    const placeholders = listIds.map(() => "?").join(",");
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, list_id, creator_mailbox_id, assignee_mailbox_id, title, description,
              status, priority, start_date, due_date, reminder_at, rrule, source_message_id,
              labels_json, version, completed_at, created_at
       FROM workspace_tasks
       WHERE domain_id = ? AND (list_id IN (${placeholders}) OR assignee_mailbox_id = ?)
       ORDER BY created_at DESC
       LIMIT 500`,
      [mailbox.domain_id, ...listIds, mailbox.id]
    );
    taskRows = rows;
  }

  const taskIds = taskRows.map((t) => String(t.id));
  const subtaskMap = new Map<string, { id: string; title: string; is_done: boolean }[]>();
  if (taskIds.length > 0) {
    const placeholders = taskIds.map(() => "?").join(",");
    const [subRows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, task_id, title, is_done FROM workspace_task_subtasks WHERE task_id IN (${placeholders}) ORDER BY sort_order ASC, created_at ASC`,
      taskIds
    );
    for (const s of subRows) {
      const tid = String(s.task_id);
      const arr = subtaskMap.get(tid) ?? [];
      arr.push({ id: String(s.id), title: String(s.title), is_done: Boolean(s.is_done) });
      subtaskMap.set(tid, arr);
    }
  }

  const tasks = taskRows.map((t) => ({
    id: String(t.id),
    list_id: String(t.list_id),
    creator_mailbox_id: String(t.creator_mailbox_id),
    assignee_mailbox_id: t.assignee_mailbox_id ? String(t.assignee_mailbox_id) : null,
    assignee_email: t.assignee_mailbox_id
      ? memberEmailMap.get(String(t.assignee_mailbox_id)) ?? null
      : null,
    title: String(t.title),
    description: t.description ? String(t.description) : "",
    status: String(t.status) as "todo" | "in_progress" | "completed",
    priority: String(t.priority) as "low" | "normal" | "high" | "urgent",
    start_date: t.start_date ? String(t.start_date) : "",
    due_date: t.due_date ? String(t.due_date) : "",
    reminder_at: t.reminder_at ? String(t.reminder_at) : "",
    rrule: t.rrule ? String(t.rrule) : "",
    source_message_id: t.source_message_id ? String(t.source_message_id) : null,
    version: Number(t.version ?? 1),
    completed_at: t.completed_at ? String(t.completed_at) : null,
    subtasks: subtaskMap.get(String(t.id)) ?? [],
  }));

  return ok({ lists, tasks, team_members });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("tasks");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const action = typeof body.action === "string" ? body.action : "create_task";

  if (action === "create_list") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return fail("VALIDATION_ERROR", "List name is required.", 400);
    const id = crypto.randomUUID();
    await getPool().query(
      "INSERT INTO workspace_task_lists (id, domain_id, owner_mailbox_id, name, color, is_shared) VALUES (?, ?, ?, ?, ?, ?)",
      [
        id,
        mailbox.domain_id,
        mailbox.id,
        name,
        typeof body.color === "string" && body.color.trim() ? body.color.trim() : "#06122E",
        body.is_shared === true,
      ]
    );
    return ok({ id, name }, 201);
  }

  if (action === "add_subtask") {
    const taskId = typeof body.task_id === "string" ? body.task_id.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!taskId || !title) {
      return fail("VALIDATION_ERROR", "task_id and title are required.", 400);
    }
    const [tRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_tasks WHERE id = ? AND domain_id = ? LIMIT 1",
      [taskId, mailbox.domain_id]
    );
    if (tRows.length === 0) return fail("NOT_FOUND", "Task not found.", 404);
    const id = crypto.randomUUID();
    await getPool().query(
      "INSERT INTO workspace_task_subtasks (id, task_id, title, is_done) VALUES (?, ?, ?, FALSE)",
      [id, taskId, title]
    );
    return ok({ id, task_id: taskId, title, is_done: false }, 201);
  }

  if (action === "toggle_subtask") {
    const subtaskId = typeof body.subtask_id === "string" ? body.subtask_id.trim() : "";
    const isDone = body.is_done === true;
    if (!subtaskId) return fail("VALIDATION_ERROR", "subtask_id is required.", 400);
    await getPool().query(
      `UPDATE workspace_task_subtasks SET is_done = ?
       WHERE id = ? AND task_id IN (SELECT id FROM workspace_tasks WHERE domain_id = ?)`,
      [isDone, subtaskId, mailbox.domain_id]
    );
    return ok({ subtask_id: subtaskId, is_done: isDone });
  }

  // Create task (supports mail-to-task via source_message_id)
  let listId = typeof body.list_id === "string" ? body.list_id.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return fail("VALIDATION_ERROR", "Task title is required.", 400);

  if (!listId) {
    const [lists] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_task_lists WHERE owner_mailbox_id = ? LIMIT 1",
      [mailbox.id]
    );
    if (lists.length > 0) {
      listId = String(lists[0].id);
    } else {
      listId = crypto.randomUUID();
      await getPool().query(
        "INSERT INTO workspace_task_lists (id, domain_id, owner_mailbox_id, name, color, is_shared) VALUES (?, ?, ?, 'My Tasks', '#06122E', FALSE)",
        [listId, mailbox.domain_id, mailbox.id]
      );
    }
  } else {
    const [lRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM workspace_task_lists WHERE id = ? AND domain_id = ? LIMIT 1",
      [listId, mailbox.domain_id]
    );
    if (lRows.length === 0) return fail("NOT_FOUND", "Task list not found.", 404);
  }

  const priority =
    body.priority === "low" ||
    body.priority === "normal" ||
    body.priority === "high" ||
    body.priority === "urgent"
      ? body.priority
      : "normal";

  let assigneeId: string | null = null;
  if (typeof body.assignee_mailbox_id === "string" && body.assignee_mailbox_id.trim()) {
    const [mRows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT id FROM mailboxes WHERE id = ? AND domain_id = ? AND status = 'active' LIMIT 1",
      [body.assignee_mailbox_id.trim(), mailbox.domain_id]
    );
    if (mRows.length === 0) {
      return fail("CROSS_ORG_FORBIDDEN", "Assignee must belong to your organization.", 403);
    }
    assigneeId = String(mRows[0].id);
  }

  const taskId = crypto.randomUUID();
  await getPool().query(
    `INSERT INTO workspace_tasks
      (id, list_id, domain_id, creator_mailbox_id, assignee_mailbox_id, title, description, status, priority, start_date, due_date, reminder_at, rrule, source_message_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?, ?, ?, ?)`,
    [
      taskId,
      listId,
      mailbox.domain_id,
      mailbox.id,
      assigneeId,
      title,
      typeof body.description === "string" ? body.description.trim() || null : null,
      priority,
      typeof body.start_date === "string" && body.start_date.trim() ? body.start_date.trim() : null,
      typeof body.due_date === "string" && body.due_date.trim() ? body.due_date.trim() : null,
      typeof body.reminder_at === "string" && body.reminder_at.trim() ? body.reminder_at.trim() : null,
      typeof body.rrule === "string" ? body.rrule.trim() || null : null,
      typeof body.source_message_id === "string" && body.source_message_id.trim()
        ? body.source_message_id.trim()
        : null,
    ]
  );

  await getPool().query(
    "INSERT INTO workspace_task_activity (id, task_id, actor_mailbox_id, action, details_json) VALUES (?, ?, ?, 'created', ?)",
    [crypto.randomUUID(), taskId, mailbox.id, JSON.stringify({ title, priority })]
  );

  if (assigneeId && assigneeId !== mailbox.id) {
    await emitWorkspaceNotification({
      mailboxId: assigneeId,
      domainId: mailbox.domain_id,
      appKey: "tasks",
      eventType: "task.assigned",
      title: `Task assigned: ${title}`,
      body: `Assigned by ${mailbox.email}`,
      linkUrl: "/workspace/tasks",
    });
  }

  return ok({ id: taskId, list_id: listId, title, status: "todo", priority }, 201);
}

export async function PATCH(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("tasks");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return fail("VALIDATION_ERROR", "Task id is required.", 400);

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    "SELECT id, version, status FROM workspace_tasks WHERE id = ? AND domain_id = ? LIMIT 1",
    [id, mailbox.domain_id]
  );
  if (rows.length === 0) return fail("NOT_FOUND", "Task not found.", 404);

  const expectedVersion = typeof body.version === "number" ? body.version : null;
  if (expectedVersion !== null && Number(rows[0].version) !== expectedVersion) {
    return fail("CONFLICT", "Task was updated by another session.", 409);
  }

  const nextStatus =
    body.status === "todo" || body.status === "in_progress" || body.status === "completed"
      ? body.status
      : null;

  await getPool().query(
    `UPDATE workspace_tasks
     SET status = COALESCE(?, status),
         priority = COALESCE(?, priority),
         title = COALESCE(?, title),
         due_date = COALESCE(?, due_date),
         completed_at = CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE completed_at END,
         version = version + 1,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND domain_id = ?`,
    [
      nextStatus,
      body.priority === "low" ||
      body.priority === "normal" ||
      body.priority === "high" ||
      body.priority === "urgent"
        ? body.priority
        : null,
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : null,
      typeof body.due_date === "string" ? body.due_date.trim() || null : null,
      nextStatus,
      id,
      mailbox.domain_id,
    ]
  );

  await getPool().query(
    "INSERT INTO workspace_task_activity (id, task_id, actor_mailbox_id, action, details_json) VALUES (?, ?, ?, 'updated', ?)",
    [crypto.randomUUID(), id, mailbox.id, JSON.stringify({ status: nextStatus })]
  );

  return ok({ id, updated: true });
}

export async function DELETE(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const access = await requireWorkspaceAccess("tasks");
  if (access.response) return access.response;
  const { mailbox } = access.ctx;

  const url = new URL(req.url);
  const id = url.searchParams.get("id")?.trim() ?? "";
  if (!id) return fail("VALIDATION_ERROR", "Task id is required.", 400);

  await getPool().query("DELETE FROM workspace_task_subtasks WHERE task_id = ?", [id]);
  await getPool().query("DELETE FROM workspace_task_activity WHERE task_id = ?", [id]);
  await getPool().query("DELETE FROM workspace_tasks WHERE id = ? AND domain_id = ?", [
    id,
    mailbox.domain_id,
  ]);

  return ok({ deleted: id });
}
