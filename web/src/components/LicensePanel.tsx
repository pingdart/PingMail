"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Award, Check, CheckCircle2, Copy, KeyRound, XCircle } from "lucide-react";
import { PLAN_CATALOG, type ProductEdition } from "@/lib/plans";

export function LicensePanel() {
  const [edition, setEdition] = useState<ProductEdition>("free");
  const [installationId, setInstallationId] = useState("");
  const [limits, setLimits] = useState({ max_domains: 1, max_mailboxes: 5 });
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [payingEdition, setPayingEdition] = useState<string | null>(null);
  const [trialUsed, setTrialUsed] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [isTrial, setIsTrial] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/license").then((r) => r.json()).catch(() => null);
    if (res?.success) {
      setInstallationId(res.data.installation_id);
      setTrialUsed(Boolean(res.data.trial_used));
      setEdition((res.data.license.edition ?? "free") as ProductEdition);
      setExpiresAt(res.data.license.expires_at ? String(res.data.license.expires_at) : null);
      setIsTrial(String(res.data.license.license_key ?? "").startsWith("TRIAL-"));
      setLimits({
        max_domains: res.data.license.max_domains ?? 1,
        max_mailboxes: res.data.license.max_mailboxes ?? 5,
      });
    }
  }, []);

  useEffect(() => {
    load();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const payment = params.get("payment");
      if (payment === "success") {
        setMessage(`Payment verified! Activated ${params.get("edition") ?? "paid"} plan.`);
      } else if (payment === "failed") {
        setError(params.get("reason") ?? "Payment callback verification failed.");
      }
    }
  }, [load]);

  const activePlan = PLAN_CATALOG.find((p) => p.edition === edition) ?? PLAN_CATALOG[0];

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#06122E] dark:text-white">
            Plans &amp; Offline Ed25519 Licensing
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Compare Free, Basic, and Enterprise editions or activate an offline Ed25519-signed license key.
          </p>
        </div>

        {/* Currency Switcher: INR / USD */}
        <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-[#06131c]">
          {(["INR", "USD"] as const).map((cur) => (
            <button
              key={cur}
              type="button"
              onClick={() => setCurrency(cur)}
              className={`px-3.5 py-1.5 text-xs font-semibold transition ${
                currency === cur
                  ? "bg-[#06122E] text-[#67F5FF] shadow-xs dark:bg-[#67F5FF] dark:text-[#06122E]"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              {cur === "INR" ? "₹ INR" : "$ USD"}
            </button>
          ))}
        </div>
      </div>

      {/* Active Edition Summary Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[8px] border border-slate-200 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]">
            <Award className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-bold text-[#06122E] dark:text-white">
                {activePlan.name} Plan
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                {isTrial ? "7-Day Trial Active" : "Active"}
              </span>
              {isTrial && expiresAt && (
                <span className="text-[11px] text-amber-600 dark:text-amber-300">
                  Expires {new Date(expiresAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                <strong>{limits.max_domains}</strong> domains ·{" "}
                <strong>{limits.max_mailboxes}</strong> mailboxes
              </span>
              <span>·</span>
              <span>
                API Support:{" "}
                <strong>{activePlan.entitlements.api_access ? "Enabled" : "No"}</strong>
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1.5">
                Install ID: <code className="font-mono text-[11px]">{installationId || "..."}</code>
                {installationId && (
                  <button
                    type="button"
                    data-icon-btn
                    onClick={async () => {
                      await navigator.clipboard.writeText(installationId).catch(() => {});
                      setCopiedId(true);
                      setTimeout(() => setCopiedId(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300"
                  >
                    {copiedId ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    {copiedId ? "Copied" : "Copy"}
                  </button>
                )}
              </span>
            </div>
          </div>
        </div>

        {edition !== "free" && (
          <button
            type="button"
            onClick={async () => {
              setError(null);
              setMessage(null);
              await fetch("/api/v1/license", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "deactivate" }),
              });
              setMessage("Reverted to Free plan.");
              await load();
            }}
            className="border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-[#06131c] dark:text-rose-400"
          >
            Deactivate License
          </button>
        )}
      </div>

      {/* 3 Plans Grid: Free, Basic, Enterprise */}
      <div className="grid gap-4 lg:grid-cols-3">
        {PLAN_CATALOG.map((plan) => {
          const isCurrent = plan.edition === edition;
          return (
            <div
              key={plan.edition}
              className={`flex flex-col justify-between rounded-[10px] border p-5 shadow-xs transition ${
                isCurrent
                  ? "border-[#0891b2] bg-gradient-to-b from-cyan-50/50 to-white dark:border-[#67F5FF]/60 dark:from-cyan-500/10 dark:to-[#0b1d29]"
                  : "border-slate-200 bg-white dark:border-white/10 dark:bg-[#0b1d29]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-[#06122E] dark:text-white">
                    {plan.name}
                  </h2>
                  {isCurrent && (
                    <span className="rounded-full bg-[#06122E] px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]">
                      Current Plan
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{plan.tagline}</p>

                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-2xl font-bold text-[#06122E] dark:text-white">
                    {currency === "INR"
                      ? `₹${plan.price_inr.toLocaleString("en-IN")}`
                      : `$${plan.price_usd}`}
                  </span>
                  <span className="text-xs text-slate-400">/ month</span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-[8px] border border-slate-100 bg-slate-50/80 p-3 text-xs dark:border-white/10 dark:bg-[#06131c]/60">
                  <div>
                    <div className="text-[10px] uppercase text-slate-400">Domains</div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {plan.entitlements.max_domains}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400">Mailboxes</div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {plan.entitlements.max_mailboxes}
                    </div>
                  </div>
                </div>

                <ul className="mt-4 space-y-2 text-xs">
                  {plan.features.map((f) => (
                    <li key={f.label} className="flex items-center gap-2">
                      {f.included ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                      )}
                      <span
                        className={
                          f.included
                            ? "text-slate-700 dark:text-slate-200"
                            : "text-slate-400 line-through dark:text-slate-500"
                        }
                      >
                        {f.label}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {plan.edition !== "free" && !isCurrent && (
                <div className="mt-5 space-y-2">
                  <button
                    type="button"
                    disabled={payingEdition !== null}
                    onClick={async () => {
                      setError(null);
                      setMessage(null);
                      setPayingEdition(plan.edition);
                      try {
                        const res = await fetch("/api/v1/license/checkout", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ edition: plan.edition, currency }),
                        }).then((r) => r.json());
                        if (res?.success && res.data?.checkout_url) {
                          window.location.href = res.data.checkout_url;
                        } else {
                          setError(res?.error?.message ?? "Could not start checkout.");
                          setPayingEdition(null);
                        }
                      } catch {
                        setError("Could not start checkout.");
                        setPayingEdition(null);
                      }
                    }}
                    className="flex w-full items-center justify-center gap-2 bg-[#06122E] px-4 py-2.5 text-xs font-semibold text-[#67F5FF] shadow-xs hover:bg-[#0c214e] disabled:opacity-50 dark:bg-[#67F5FF] dark:text-[#06122E]"
                  >
                    {payingEdition === plan.edition ? "Redirecting to Pay..." : `Pay & Upgrade (${plan.name})`}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  {!trialUsed && (
                    <button
                      type="button"
                      disabled={payingEdition !== null}
                      onClick={async () => {
                        setError(null);
                        setMessage(null);
                        const res = await fetch("/api/v1/license", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "start_trial", edition: plan.edition }),
                        }).then((r) => r.json());
                        if (res?.success) {
                          setMessage(`7-Day Free Trial started for ${plan.name} plan!`);
                          await load();
                        } else {
                          setError(res?.error?.message ?? "Could not start trial.");
                        }
                      }}
                      className="flex w-full items-center justify-center gap-1.5 border border-[#0891b2]/40 bg-cyan-50/70 px-4 py-2 text-xs font-semibold text-[#0891b2] transition hover:bg-cyan-100 dark:border-[#67F5FF]/30 dark:bg-cyan-500/10 dark:text-[#67F5FF]"
                    >
                      Start 7-Day Free Trial
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Offline License Activation */}
      <div className="rounded-[8px] border border-slate-200 bg-white p-5 text-xs shadow-xs dark:border-white/10 dark:bg-[#0b1d29]">
        <div className="mb-3 flex items-center gap-2 font-bold text-[#06122E] dark:text-white">
          <KeyRound className="h-4 w-4 text-[#0891b2] dark:text-[#67F5FF]" />
          Activate Signed License Key
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setMessage(null);
            setError(null);
            const res = await fetch("/api/v1/license", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "activate", signed_token: token }),
            });
            const data = await res.json();
            if (data.success) {
              setToken("");
              setMessage(`Activated ${data.data.edition} edition.`);
              await load();
            } else {
              setError(data.error?.message ?? "Activation failed.");
            }
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            type="text"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste signed Ed25519 license token (base64url.signature)..."
            className="min-w-[260px] flex-1 border border-slate-200 bg-white px-3.5 font-mono text-[11px] text-slate-900 outline-none focus:border-[#0891b2] dark:border-white/10 dark:bg-[#06131c] dark:text-white"
          />
          <button
            type="submit"
            className="bg-[#06122E] px-5 py-2 font-semibold text-[#67F5FF] hover:bg-[#0c214e] dark:bg-[#67F5FF] dark:text-[#06122E]"
          >
            Activate License
          </button>
        </form>
        {error && <p className="mt-2 font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        {message && (
          <p className="mt-2 font-medium text-emerald-600 dark:text-emerald-300">{message}</p>
        )}
      </div>
    </section>
  );
}
