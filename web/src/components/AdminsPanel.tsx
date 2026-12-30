"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Shield, UserCheck } from "lucide-react";

interface AdminRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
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
          Manage control-plane administrators, role-based access (Super Admin, Domain Admin, Read-Only), and active sessions.
        </p>
      </div>

      <form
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
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder="admin2@company.com"
          className="border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <input
          type="text"
          required
          value={form.display_name}
          onChange={(e) => setForm({ ...form, display_name: e.target.value })}
          placeholder="Display Name"
          className="border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-[#06131c] dark:text-white"
        />
        <input
          type="password"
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

      {err && <p className="text-xs font-medium text-rose-600">{err}</p>}
      {msg && <p className="text-xs font-medium text-emerald-600">{msg}</p>}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-3 flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <Shield className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            Administrators ({admins.length})
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {admins.map((a) => (
              <li key={a.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">{a.email}</div>
                  <div className="text-[11px] text-slate-400">
                    {a.display_name} · Role: {a.roles ?? "admin"}
                  </div>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  {a.status}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-3 flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <UserCheck className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            Active Admin Sessions ({sessions.length})
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-medium text-slate-800 dark:text-white">{s.email}</div>
                  <div className="font-mono text-[10px] text-slate-400">
                    Expires: {s.expires_at}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch("/api/v1/admin/users", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "revoke_session", session_id: s.id }),
                    });
                    await load();
                  }}
                  className="border border-rose-200 px-3 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30"
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
