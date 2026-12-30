"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plus, Shield, UserCheck } from "lucide-react";

interface AdminRow {
  id: string;
  email: string;
  display_name: string;
  status: "active" | "suspended";
  roles: string | null;
  created_at: string;
}

interface SessionRow {
  id: string;
  email: string;
  expires_at: string;
  created_at: string;
}

export function AdminsPanel() {
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [form, setForm] = useState({
    email: "",
    display_name: "",
    password: "",
    role: "admin",
  });
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/admin/users").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setAdmins(res.data.admins);
      setSessions(res.data.sessions);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
          Administrators, Roles &amp; Sessions
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Create control-plane administrators, change roles, reset passwords, suspend accounts, and revoke active sessions.
        </p>
      </div>

      <form
        autoComplete="off"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          setMsg(null);
          const res = await fetch("/api/v1/admin/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "create", ...form }),
          }).then((r) => r.json());
          if (res?.success) {
            setForm({ email: "", display_name: "", password: "", role: "admin" });
            setMsg(`Created administrator ${res.data.created.email}.`);
            await load();
          } else {
            setErr(res?.error?.message ?? "Failed to create administrator.");
          }
        }}
        className="grid gap-3 rounded-[8px] border border-slate-200 bg-white p-4 text-xs shadow-xs sm:grid-cols-5 dark:border-white/10 dark:bg-[#0b1d29]"
      >
        <input
          type="email"
          name="new_admin_email"
          autoComplete="off"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder="admin2@company.com"
          className="border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <input
          type="text"
          name="new_admin_name"
          autoComplete="off"
          required
          value={form.display_name}
          onChange={(e) => setForm({ ...form, display_name: e.target.value })}
          placeholder="Display Name"
          className="border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <input
          type="password"
          name="new_admin_password"
          autoComplete="new-password"
          required
          minLength={12}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          placeholder="Password (min 12 chars)"
          className="border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <select
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value })}
          className="border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        >
          <option value="admin">Super Admin</option>
          <option value="domain_admin">Domain Admin</option>
          <option value="readonly">Read-Only Monitor</option>
        </select>
        <button
          type="submit"
          className="flex items-center justify-center gap-1.5 bg-[#06122E] px-4 py-2 font-semibold text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
        >
          <Plus className="h-3.5 w-3.5" /> Add Admin
        </button>
      </form>

      {err && (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {err}
        </div>
      )}
      {msg && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">
          {msg}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-3 flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <Shield className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            Administrators ({admins.length})
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {admins.map((a) => (
              <li key={a.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{a.email}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          a.status === "active"
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                            : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                        }`}
                      >
                        {a.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {a.display_name} · Created {a.created_at}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={a.roles?.split(",")[0] ?? "admin"}
                      onChange={async (e) => {
                        setErr(null);
                        setMsg(null);
                        const res = await fetch("/api/v1/admin/users", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "change_role",
                            user_id: a.id,
                            role: e.target.value,
                          }),
                        }).then((r) => r.json());
                        if (res?.success) {
                          setMsg(`Updated role for ${a.email}.`);
                          await load();
                        }
                      }}
                      className="border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    >
                      <option value="admin">Super Admin</option>
                      <option value="domain_admin">Domain Admin</option>
                      <option value="readonly">Read-Only</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => {
                        setResetTargetId(resetTargetId === a.id ? null : a.id);
                        setResetPw("");
                      }}
                      className="inline-flex items-center gap-1 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-200"
                    >
                      <KeyRound className="h-3 w-3" /> Password
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        setErr(null);
                        setMsg(null);
                        const nextStatus = a.status === "active" ? "suspended" : "active";
                        const res = await fetch("/api/v1/admin/users", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "toggle_status",
                            user_id: a.id,
                            status: nextStatus,
                          }),
                        }).then((r) => r.json());
                        if (res?.success) {
                          setMsg(`${a.email} ${nextStatus}.`);
                          await load();
                        } else {
                          setErr(res?.error?.message ?? "Status update failed.");
                        }
                      }}
                      className="border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-200"
                    >
                      {a.status === "active" ? "Suspend" : "Activate"}
                    </button>
                  </div>
                </div>

                {resetTargetId === a.id && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setErr(null);
                      setMsg(null);
                      const res = await fetch("/api/v1/admin/users", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "reset_password",
                          user_id: a.id,
                          password: resetPw,
                        }),
                      }).then((r) => r.json());
                      if (res?.success) {
                        setResetTargetId(null);
                        setResetPw("");
                        setMsg(`Password reset for ${a.email} and sessions revoked.`);
                        await load();
                      } else {
                        setErr(res?.error?.message ?? "Password reset failed.");
                      }
                    }}
                    className="flex gap-2 pt-1"
                  >
                    <input
                      type="password"
                      required
                      minLength={12}
                      value={resetPw}
                      onChange={(e) => setResetPw(e.target.value)}
                      placeholder="New password (min 12 chars)"
                      className="flex-1 border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
                    />
                    <button
                      type="submit"
                      className="bg-[#06122E] px-3 py-1.5 text-[11px] font-semibold text-[#67F5FF]"
                    >
                      Save
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-3 flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <UserCheck className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            Active Admin Sessions ({sessions.length})
          </div>
          {sessions.length === 0 ? (
            <p className="text-slate-400">No active sessions.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {sessions.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium text-slate-800 dark:text-white">{s.email}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      Started: {s.created_at} · Expires: {s.expires_at}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setMsg(null);
                      await fetch("/api/v1/admin/users", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "revoke_session", session_id: s.id }),
                      });
                      setMsg("Session revoked.");
                      await load();
                    }}
                    className="border border-rose-200 px-3 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30"
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
