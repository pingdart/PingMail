"use client";

import { useCallback, useEffect, useState } from "react";
import { Lock, RefreshCw, Server, ShieldCheck } from "lucide-react";

interface ProtocolProbeData {
  host: string;
  protocols: {
    smtp_inbound: { port: number; listening: boolean };
    smtp_submission: { ports: number[]; listening: boolean; port_465: boolean; port_587: boolean };
    imap: { port: number; listening: boolean };
    pop3: { port: number; listening: boolean };
  };
  tls: {
    active: boolean;
    subject?: string;
    issuer?: string;
    valid_to?: string;
    days_remaining?: number;
  };
}

export function ServerConfigPanel() {
  const [probe, setProbe] = useState<ProtocolProbeData | null>(null);
  const [settings, setSettings] = useState({
    mail_hostname: "mail.company.com",
    timezone: "UTC",
    max_message_size_mb: 25,
    smtp_smarthost: "",
    enforce_tls: true,
    rate_limit_per_minute: 60,
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sRes = await fetch("/api/v1/system/settings").then((r) => r.json()).catch(() => null);
      const hostname = sRes?.success && sRes.data.settings?.mail_hostname
        ? sRes.data.settings.mail_hostname
        : "mail.company.com";
      if (sRes?.success && sRes.data.settings) {
        setSettings(sRes.data.settings);
      }
      const pRes = await fetch(
        `/api/v1/server/protocols?hostname=${encodeURIComponent(hostname)}`
      )
        .then((r) => r.json())
        .catch(() => null);
      if (pRes?.success) setProbe(pRes.data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const protocols = [
    {
      name: "SMTP Inbound",
      port: "25",
      tls: "STARTTLS",
      listening: probe?.protocols.smtp_inbound.listening ?? false,
    },
    {
      name: "SMTP Submission",
      port: "465 / 587",
      tls: "TLS 1.3 / STARTTLS",
      listening: probe?.protocols.smtp_submission.listening ?? false,
    },
    {
      name: "IMAP4rev1",
      port: "993",
      tls: "Implicit TLS",
      listening: probe?.protocols.imap.listening ?? false,
    },
    {
      name: "POP3",
      port: "995",
      tls: "Implicit TLS",
      listening: probe?.protocols.pop3.listening ?? false,
    },
  ];

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            SMTP / IMAP / POP3 &amp; SSL Certificates
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live TCP port probes on <strong>{probe?.host ?? "127.0.0.1"}</strong>, TLS certificate inspection, and mail relay settings.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-[#0b1d29] dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Probing..." : "Refresh Live Status"}
        </button>
      </div>

      {/* Live TCP Protocol Matrix */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {protocols.map((p) => (
          <div
            key={p.name}
            className="rounded-[8px] border border-slate-200 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
          >
            <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white">
              <span>{p.name}</span>
              <Server className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            </div>
            <div className="mt-1.5 font-mono text-[11px] text-slate-500">
              Port {p.port} · {p.tls}
            </div>
            <div className="mt-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  probe === null
                    ? "border-slate-200 bg-slate-100 text-slate-500 dark:border-white/10 dark:bg-white/5"
                    : p.listening
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                    : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    probe === null
                      ? "bg-slate-400"
                      : p.listening
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                />
                {probe === null ? "Probing..." : p.listening ? "Listening" : "Port Closed"}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* SSL / TLS & Mail Routing Settings */}
      <div className="grid gap-5 lg:grid-cols-2">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            setNotice(null);
            try {
              const res = await fetch("/api/v1/system/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(settings),
              }).then((r) => r.json());
              if (res?.success) {
                setNotice("Protocol & relay configuration saved.");
                await load();
              }
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4 rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]"
        >
          <div className="flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <ShieldCheck className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            SMTP / Relay &amp; Message Limits
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Mail Hostname (HELO / EHLO)
              </label>
              <input
                type="text"
                value={settings.mail_hostname}
                onChange={(e) => setSettings({ ...settings, mail_hostname: e.target.value })}
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Max Message Size (MB)
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={settings.max_message_size_mb}
                onChange={(e) =>
                  setSettings({ ...settings, max_message_size_mb: Number(e.target.value) })
                }
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Outbound Smarthost Relay (when Port 25 is blocked)
              </label>
              <input
                type="text"
                value={settings.smtp_smarthost}
                onChange={(e) => setSettings({ ...settings, smtp_smarthost: e.target.value })}
                placeholder="smtp.sendgrid.net:587"
                className="w-full border border-slate-200 bg-white px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={settings.enforce_tls}
              onChange={(e) => setSettings({ ...settings, enforce_tls: e.target.checked })}
              className="h-4 w-4 accent-[#0891b2]"
            />
            Require TLS on SMTP Submission, IMAP &amp; POP3
          </label>

          {notice && <p className="font-medium text-emerald-600">{notice}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="bg-[#06122E] px-5 py-2 font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
            >
              {saving ? "Saving..." : "Save Protocol Config"}
            </button>
          </div>
        </form>

        <div className="space-y-4 rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
          <div className="flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
            <Lock className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
            Live SSL / TLS Certificate Inspection
          </div>
          <div className="space-y-2.5 rounded-[8px] border border-slate-100 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-[#06131c]/60">
            <div className="flex justify-between">
              <span className="text-slate-500">Checked Hostname</span>
              <span className="font-mono font-semibold">{settings.mail_hostname}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Certificate Status</span>
              <span
                className={`font-semibold ${
                  probe?.tls.active ? "text-emerald-600" : "text-amber-600"
                }`}
              >
                {probe === null
                  ? "Probing :443..."
                  : probe.tls.active
                  ? "Valid TLS Certificate"
                  : "No TLS Listener on :443"}
              </span>
            </div>
            {probe?.tls.active && (
              <>
                <div className="flex justify-between">
                  <span className="text-slate-500">Subject / Issuer</span>
                  <span className="font-mono">
                    {probe.tls.subject} ({probe.tls.issuer})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Expires</span>
                  <span className="font-mono">
                    {probe.tls.valid_to} ({probe.tls.days_remaining}d left)
                  </span>
                </div>
              </>
            )}
            <div className="flex justify-between">
              <span className="text-slate-500">TLS Policy</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {settings.enforce_tls ? "TLS 1.2 / 1.3 Enforced" : "Opportunistic"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
