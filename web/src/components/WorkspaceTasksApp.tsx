"use client";

import { useCallback, useEffect, useState } from "react";
import { Calendar, CheckSquare, Kanban, List, Mail, Plus, Search, Trash2 } from "lucide-react";
import { formatLocalDateTime } from "@/lib/date-utils";

interface TaskList {
  id: string;
  name: string;
  is_shared: boolean;
}

interface Subtask {
  id: string;
  title: string;
  is_done: boolean;
}

interface TaskItem {
  id: string;
  list_id: string;
  assignee_mailbox_id: string | null;
  assignee_email: string | null;
  title: string;
  description: string;
  status: "todo" | "in_progress" | "completed";
  priority: "low" | "normal" | "high" | "urgent";
  due_date: string;
  version: number;
  subtasks: Subtask[];
}

interface TeamMember {
  id: string;
  email: string;
  name: string;
}

export function WorkspaceTasksApp() {
  const [lists, setLists] = useState<TaskList[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [blockedMsg, setBlockedMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"kanban" | "list">("kanban");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [filterList, setFilterList] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [newListName, setNewListName] = useState("");
  const [subtaskDraft, setSubtaskDraft] = useState<Record<string, string>>({});
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  const [form, setForm] = useState({
    list_id: "",
    title: "",
    priority: "normal",
    due_date: "",
    assignee_mailbox_id: "",
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/workspace/tasks").then((r) => r.json());
      if (res?.success) {
        setBlockedMsg(null);
        setLists(res.data.lists);
        setTasks(res.data.tasks);
        setMembers(res.data.team_members);
        setForm((prev) => ({
          ...prev,
          list_id: prev.list_id || res.data.lists[0]?.id || "",
        }));
      } else if (res?.error?.code === "PLAN_ENTITLEMENT_REQUIRED" || res?.error?.code === "APP_DISABLED_BY_ADMIN") {
        setBlockedMsg(res.error.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const updateTaskStatus = async (task: TaskItem, nextStatus: TaskItem["status"]) => {
    const res = await fetch("/api/v1/workspace/tasks", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: task.id, status: nextStatus, version: task.version }),
    }).then((r) => r.json());
    if (!res?.success) {
      setStatusMsg(res?.error?.message ?? "Failed to update task.");
    }
    await load();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-xs font-semibold text-slate-500 dark:text-slate-400">
        <span className="mr-2.5 h-4 w-4 animate-spin rounded-full border-2 border-[#0891b2] border-t-transparent" />
        Loading Tasks...
      </div>
    );
  }

  if (blockedMsg) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="rounded-[12px] border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[12px] bg-[#06122E] text-[#67F5FF]">
            <CheckSquare className="h-7 w-7" />
          </div>
          <span className="mt-4 inline-block rounded-full bg-cyan-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]">
            Basic &amp; Enterprise Feature
          </span>
          <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            Unlock PingMail Tasks
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {blockedMsg}
          </p>
          <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            Administrators can activate a <strong>7-Day Free Trial</strong> or upgrade in{" "}
            <span className="font-semibold text-[#0891b2] dark:text-[#67F5FF]">
              Admin → Licensing &amp; Plans
            </span>.
          </p>
        </div>
      </div>
    );
  }

  const columns: { key: TaskItem["status"]; label: string }[] = [
    { key: "todo", label: "To Do" },
    { key: "in_progress", label: "In Progress" },
    { key: "completed", label: "Completed" },
  ];

  const visibleTasks = tasks.filter((t) => {
    if (filterList !== "all" && t.list_id !== filterList) return false;
    if (query.trim() && !t.title.toLowerCase().includes(query.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  const priorityClass = (p: TaskItem["priority"]) => {
    switch (p) {
      case "urgent":
        return "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300";
      case "high":
        return "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300";
      case "low":
        return "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300";
      default:
        return "bg-cyan-50 text-[#0891b2] dark:bg-cyan-500/15 dark:text-[#67F5FF]";
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Tasks & Team Boards
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Kanban and list task management with team assignments, subtasks, and mail-to-task linking.
          </p>
        </div>
        <div className="flex rounded-full border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0b1d29]">
          <button
            type="button"
            onClick={() => setView("kanban")}
            className={`flex items-center gap-1.5 px-3.5 py-1 text-xs font-semibold ${
              view === "kanban" ? "bg-[#06122E] text-[#67F5FF]" : "text-slate-600 dark:text-slate-300"
            }`}
          >
            <Kanban className="h-3.5 w-3.5" /> Kanban
          </button>
          <button
            type="button"
            onClick={() => setView("list")}
            className={`flex items-center gap-1.5 px-3.5 py-1 text-xs font-semibold ${
              view === "list" ? "bg-[#06122E] text-[#67F5FF]" : "text-slate-600 dark:text-slate-300"
            }`}
          >
            <List className="h-3.5 w-3.5" /> List
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700">
          {statusMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterList}
            onChange={(e) => setFilterList(e.target.value)}
            className="border border-slate-200 bg-white px-3 text-xs font-semibold dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
          >
            <option value="all">All Lists ({tasks.length})</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <div className="flex gap-1.5">
            <input
              placeholder="New task list..."
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              className="w-40 border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newListName.trim()) return;
                const res = await fetch("/api/v1/workspace/tasks", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "create_list", name: newListName, is_shared: true }),
                }).then((r) => r.json());
                if (res?.success) {
                  setNewListName("");
                  setStatusMsg("Task list created.");
                  await load();
                }
              }}
              className="bg-[#0891b2] px-3 text-xs font-semibold text-white"
            >
              + List
            </button>
          </div>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tasks..."
            className="w-full border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
          />
        </div>
      </div>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setStatusMsg(null);
          const res = await fetch("/api/v1/workspace/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(form),
          }).then((r) => r.json());
          if (res?.success) {
            setForm((prev) => ({ ...prev, title: "", due_date: "" }));
            setStatusMsg("Task created.");
            await load();
          } else {
            setStatusMsg(res?.error?.message ?? "Failed to create task.");
          }
        }}
        className="grid gap-3 rounded-[10px] border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-7 dark:border-white/10 dark:bg-[#0b1d29]"
      >
        <input
          required
          placeholder="New task title..."
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          className="border border-slate-200 bg-slate-50 px-3 text-xs sm:col-span-2 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <select
          value={form.list_id}
          onChange={(e) => setForm({ ...form, list_id: e.target.value })}
          className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        >
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select
          value={form.priority}
          onChange={(e) => setForm({ ...form, priority: e.target.value })}
          className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        >
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
          <option value="urgent">Urgent</option>
        </select>
        <input
          type="date"
          value={form.due_date}
          onChange={(e) => setForm({ ...form, due_date: e.target.value })}
          className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <select
          value={form.assignee_mailbox_id}
          onChange={(e) => setForm({ ...form, assignee_mailbox_id: e.target.value })}
          className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        >
          <option value="">Unassigned</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.email}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="flex items-center justify-center gap-1.5 bg-[#06122E] px-4 text-xs font-semibold text-[#67F5FF]"
        >
          <Plus className="h-4 w-4" /> Add Task
        </button>
      </form>

      {view === "kanban" ? (
        <div className="grid gap-4 md:grid-cols-3">
          {columns.map((col) => {
            const colTasks = visibleTasks.filter((t) => t.status === col.key);
            return (
              <div
                key={col.key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={async () => {
                  if (!dragTaskId) return;
                  const t = tasks.find((item) => item.id === dragTaskId);
                  setDragTaskId(null);
                  if (t && t.status !== col.key) {
                    await updateTaskStatus(t, col.key);
                  }
                }}
                className="rounded-[10px] border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#0b1d29]"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-cyan-200">
                    {col.label}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-white/10 dark:text-white">
                    {colTasks.length}
                  </span>
                </div>
                <div className="space-y-3">
                  {colTasks.map((t) => {
                    const doneSubs = t.subtasks.filter((s) => s.is_done).length;
                    return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={() => setDragTaskId(t.id)}
                      className="cursor-grab rounded-[8px] border border-slate-200 bg-slate-50/70 p-3.5 transition hover:border-[#0891b2]/50 dark:border-white/10 dark:bg-[#06131c]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {t.title}
                        </span>
                        <button
                          type="button"
                          data-icon-btn
                          onClick={async () => {
                            await fetch(`/api/v1/workspace/tasks?id=${encodeURIComponent(t.id)}`, {
                              method: "DELETE",
                            });
                            await load();
                          }}
                          className="flex !h-7 !w-7 !min-h-0 items-center justify-center !rounded-[6px] border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className={`rounded-full px-2 py-0.5 font-bold uppercase ${priorityClass(t.priority)}`}>
                          {t.priority}
                        </span>
                        {t.due_date && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/70 px-2 py-0.5 font-medium text-slate-700 dark:bg-white/10 dark:text-slate-200">
                            <Calendar className="h-2.5 w-2.5" />{" "}
                            {t.due_date.includes("T") || t.due_date.includes(" ")
                              ? formatLocalDateTime(t.due_date)
                              : t.due_date}
                          </span>
                        )}
                        {t.assignee_email && (
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-700 dark:bg-white/10 dark:text-slate-200">
                            {t.assignee_email}
                          </span>
                        )}
                      </div>

                      {/* Subtasks */}
                      <div className="mt-2.5 space-y-1 border-t border-slate-200/70 pt-2 dark:border-white/10">
                        {t.subtasks.length > 0 && (
                          <div className="text-[10px] font-semibold text-slate-500">
                            Subtasks ({doneSubs}/{t.subtasks.length})
                          </div>
                        )}
                        {t.subtasks.map((s) => (
                          <label key={s.id} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={s.is_done}
                              onChange={async (e) => {
                                await fetch("/api/v1/workspace/tasks", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    action: "toggle_subtask",
                                    subtask_id: s.id,
                                    is_done: e.target.checked,
                                  }),
                                });
                                await load();
                              }}
                              className="h-3.5 w-3.5 accent-[#0891b2]"
                            />
                            <span className={s.is_done ? "line-through opacity-60" : ""}>{s.title}</span>
                          </label>
                        ))}
                        <div className="flex items-center gap-1.5 pt-1">
                          <input
                            placeholder="Add subtask..."
                            value={subtaskDraft[t.id] ?? ""}
                            onChange={(e) =>
                              setSubtaskDraft({ ...subtaskDraft, [t.id]: e.target.value })
                            }
                            className="!h-8 !min-h-0 flex-1 !rounded-[6px] border border-slate-200 bg-white px-2.5 text-[11px] dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
                          />
                          <button
                            type="button"
                            data-card-btn
                            onClick={async () => {
                              const title = (subtaskDraft[t.id] ?? "").trim();
                              if (!title) return;
                              await fetch("/api/v1/workspace/tasks", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  action: "add_subtask",
                                  task_id: t.id,
                                  title,
                                }),
                              });
                              setSubtaskDraft({ ...subtaskDraft, [t.id]: "" });
                              await load();
                            }}
                            className="flex !h-8 !min-h-0 items-center justify-center !rounded-[6px] bg-[#06122E] px-3 text-xs font-bold text-[#67F5FF] hover:bg-[#0c214e]"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {columns
                          .filter((c) => c.key !== t.status)
                          .map((next) => (
                            <button
                              key={next.key}
                              type="button"
                              data-card-btn
                              onClick={() => updateTaskStatus(t, next.key)}
                              className="!h-7 !min-h-0 !rounded-[6px] border border-slate-200 bg-white px-2.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
                            >
                              → {next.label}
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="divide-y divide-slate-100 dark:divide-white/10">
            {visibleTasks.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {t.title}
                  </span>
                  <p className="text-[11px] text-slate-500">
                    Status: {t.status} · Priority: {t.priority}
                    {t.assignee_email ? ` · Assigned: ${t.assignee_email}` : ""}
                  </p>
                </div>
                <select
                  value={t.status}
                  onChange={(e) =>
                    updateTaskStatus(t, e.target.value as TaskItem["status"])
                  }
                  className="border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                >
                  <option value="todo">To Do</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
