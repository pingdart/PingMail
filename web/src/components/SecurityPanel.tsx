"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Shield, ShieldAlert, Trash2 } from "lucide-react";

interface IpRule {
  id: string;
  ip: string;
  mode: "allow" | "block";
  reason: string;
  created_at: string;
}

interface SecurityEvent {
  id: string;
  action: string;
  target_id: string;
  created_at: string;
}

export function SecurityPanel() {
  const [rules, setRules] = useState<IpRule[]>([]);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [daemons, setDaemons] = useState<{
    rspamd: { host: string; port: number; listening: boolean };
    clamav: { host: string; port: number; listening: boolean };
  } | null>(null);
  const [rustSec, setRustSec] = useState<{
    firewall_rules: number;
    blocked_connections: number;
    spam_quarantined: number;
    malware_blocked: number;
    builtin_guard: string;
  } | null>(null);
  const [ip, setIp] = useState("");
  const [mode, setMode] = useState<"block" | "allow">("block");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [res, protoRes] = await Promise.all([
      fetch("/api/v1/security/rules").then((r) => r.json()).catch(() => null),
      fetch("/api/v1/server/protocols").then((r) => r.json()).catch(() => null),
    ]);
    if (res?.success) {
      setRules(res.data.rules);
      setEvents(res.data.events);
      if (res.data.rust_security) setRustSec(res.data.rust_security);
    }
    if (protoRes?.success && protoRes.data.security_daemons) {
      setDaemons(protoRes.data.security_daemons);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
          Security, Firewall, Spam &amp; Antivirus
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Manage IP allowlists/blocklists, brute-force protection, Rspamd spam filtering, ClamAV status, and security events.
        </p>
      </div>

      {/* Protection Modules Status */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            name: "Rust Firewall & Guard",
            status: rustSec ? "Active (:8080)" : "Engine Offline",
            ok: Boolean(rustSec),
            detail: rustSec
              ? `${rustSec.firewall_rules} rules · ${rustSec.blocked_connections} blocked · ${rustSec.malware_blocked} AV blocked`
              : "Built-in CIDR, spam & EICAR/PE guard",
          },
          {
            name: "Brute-Force Rate Limit",
            status: "Active",
            ok: true,
            detail: "Argon2id + per-IP throttling",
          },
          {
            name: "Rspamd Spam Filter",
            status: daemons === null ? "Probing..." : daemons.rspamd.listening ? "Listening" : "Offline",
            ok: Boolean(daemons?.rspamd.listening),
            detail: daemons ? `${daemons.rspamd.host}:${daemons.rspamd.port}` : "127.0.0.1:11333",
          },
          {
            name: "ClamAV Antivirus",
            status: daemons === null ? "Probing..." : daemons.clamav.listening ? "Listening" : "Offline",
            ok: Boolean(daemons?.clamav.listening),
            detail: daemons ? `${daemons.clamav.host}:${daemons.clamav.port}` : "127.0.0.1:3310",
          },
        ].map((mod) => (
          <div
            key={mod.name}
            className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
          >
            <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white">
              <span>{mod.name}</span>
              <Shield className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            </div>
            <div
              className={`mt-1.5 text-xs font-semibold ${
                mod.ok ? "text-emerald-600 dark:text-emerald-300" : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {mod.status}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">{mod.detail}</div>
          </div>
        ))}
      </div>

      {/* IP Allowlist / Blocklist */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <ShieldAlert className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            Firewall IP Allowlist &amp; Blocklist
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setNotice(null);
              const res = await fetch("/api/v1/security/rules", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ip, mode, reason }),
              }).then((r) => r.json());
              if (res?.success) {
                setIp("");
                setReason("");
                setNotice(`Added ${mode} rule for ${res.data.rule.ip}.`);
                await load();
              }
            }}
            className="grid gap-2 sm:grid-cols-4"
          >
            <input
              type="text"
              required
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="IP or CIDR"
              className="border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            />
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as "block" | "allow")}
              className="border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            >
              <option value="block">Block IP</option>
              <option value="allow">Allow IP</option>
            </select>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason"
              className="border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            />
            <button
              type="submit"
              className="flex items-center justify-center gap-1 bg-[#06122E] px-3 py-2 font-semibold text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </form>

          {notice && <p className="font-medium text-emerald-600">{notice}</p>}

          {rules.length === 0 ? (
            <p className="text-slate-400">No custom IP rules configured yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {rules.map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <span className="font-mono font-bold text-slate-800 dark:text-white">
                      {r.ip}
                    </span>
                    <span
                      className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        r.mode === "block"
                          ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                          : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                      }`}
                    >
                      {r.mode}
                    </span>
                    <div className="text-[11px] text-slate-400">{r.reason}</div>
                  </div>
                  <button
                    type="button"
                    data-icon-btn
                    onClick={async () => {
                      await fetch(`/api/v1/security/rules?id=${r.id}`, { method: "DELETE" });
                      await load();
                    }}
                    className="flex h-8 w-8 items-center justify-center border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-500/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Security & Auth Events */}
        <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="mb-3 font-bold text-[#06122E] dark:text-white">
            Recent Authentication &amp; Security Events
          </div>
          {events.length === 0 ? (
            <p className="text-slate-400">No security events recorded.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {events.map((ev) => (
                <li key={ev.id} className="flex items-center justify-between py-2">
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                    {ev.action}
                  </span>
                  <span className="text-[11px] text-slate-400">{ev.created_at}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
