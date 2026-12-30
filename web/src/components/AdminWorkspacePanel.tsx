"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, LayoutGrid, Plus, Shield, Trash2, Users } from "lucide-react";

interface DomainItem {
  id: string;
  domain_name: string;
  status: string;
}

interface OrgItem {
  id: string;
  domain_id: string;
  name: string;
  status: string;
}

interface PolicyItem {
  domain_id: string;
  app_key: string;
  enabled: boolean;
}

interface TeamItem {
  id: string;
  domain_id: string;
  name: string;
  description: string;
  member_count: number;
}

interface MailboxItem {
  id: string;
  domain_id: string;
  email: string;
}

const WORKSPACE_APPS = [
  { key: "mail", label: "Mail" },
  { key: "contacts", label: "Contacts" },
  { key: "calendar", label: "Calendar" },
  { key: "tasks", label: "Tasks" },
  { key: "drive", label: "Drive" },
  { key: "notifications", label: "Notifications" },
];

export function AdminWorkspacePanel({
  initialTab = "apps",
}: {
  initialTab?: "apps" | "organizations" | "teams" | "policies";
}) {
  const [tab, setTab] = useState(initialTab);
  const [edition, setEdition] = useState<string>("free");
  const [entitledApps, setEntitledApps] = useState<string[]>([]);
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [orgs, setOrgs] = useState<OrgItem[]>([]);
  const [policies, setPolicies] = useState<PolicyItem[]>([]);
  const [teams, setTeams] = useState<TeamItem[]>([]);
  const [mailboxes, setMailboxes] = useState<MailboxItem[]>([]);
  const [selectedDomainId, setSelectedDomainId] = useState<string>("");
  const [status, setStatus] = useState<string | null>(null);

  const [orgName, setOrgName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [teamDesc, setTeamDesc] = useState("");
  const [memberAssign, setMemberAssign] = useState({ team_id: "", mailbox_id: "" });

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/admin/workspace").then((r) => r.json());
    if (res?.success) {
      setEdition(res.data.edition);
      setEntitledApps(res.data.entitled_apps);
      setDomains(res.data.domains);
      setOrgs(res.data.organizations);
      setPolicies(res.data.policies);
      setTeams(res.data.teams);
      setMailboxes(res.data.mailboxes);
      setSelectedDomainId((prev) => prev || res.data.domains[0]?.id || "");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const isAppEnabled = (domainId: string, appKey: string) => {
    const policy = policies.find(
      (p) => p.domain_id === domainId && p.app_key === appKey
    );
    if (policy) return policy.enabled;
    return appKey === "notifications" || entitledApps.includes(appKey);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Workspace Apps, Organizations & Policies
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage plan-gated Workspace apps, organization profiles, teams, and access policies. Active plan:{" "}
            <strong className="uppercase text-[#0891b2]">{edition}</strong>.
          </p>
        </div>

        <select
          value={selectedDomainId}
          onChange={(e) => setSelectedDomainId(e.target.value)}
          className="border border-slate-200 bg-white px-3 text-xs font-semibold dark:border-white/10 dark:bg-[#0b1d29] dark:text-white"
        >
          {domains.map((d) => (
            <option key={d.id} value={d.id}>
              {d.domain_name}
            </option>
          ))}
        </select>
      </div>

      {status && (
        <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          {status}
        </div>
      )}

      <div className="flex flex-wrap gap-1 rounded-full border border-slate-200 bg-white p-1 w-fit dark:border-white/10 dark:bg-[#0b1d29]">
        {(
          [
            ["apps", "Apps & Entitlements", LayoutGrid],
            ["organizations", "Organizations", Building2],
            ["teams", "Teams", Users],
            ["policies", "Access Policies", Shield],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold transition ${
              tab === k
                ? "bg-[#06122E] text-[#67F5FF] dark:bg-[#67F5FF] dark:text-[#06122E]"
                : "text-slate-600 dark:text-slate-300"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === "apps" && selectedDomainId && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {WORKSPACE_APPS.map((app) => {
            const entitled =
              app.key === "notifications" || entitledApps.includes(app.key);
            const enabled = isAppEnabled(selectedDomainId, app.key);
            return (
              <div
                key={app.key}
                className="flex items-center justify-between rounded-[10px] border border-slate-200 bg-white p-5 shadow-2xs dark:border-white/10 dark:bg-[#0b1d29]"
              >
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {app.label}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {entitled
                      ? enabled
                        ? "Enabled for domain"
                        : "Disabled by admin"
                      : `Requires Basic+ (current: ${edition})`}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!entitled}
                  onClick={async () => {
                    setStatus(null);
                    const res = await fetch("/api/v1/admin/workspace", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "set_app_policy",
                        domain_id: selectedDomainId,
                        app_key: app.key,
                        enabled: !enabled,
                      }),
                    }).then((r) => r.json());
                    if (res?.success) {
                      setStatus(`${app.label} ${!enabled ? "enabled" : "disabled"}.`);
                      await load();
                    } else {
                      setStatus(res?.error?.message ?? "Failed to update policy.");
                    }
                  }}
                  className={`px-3.5 py-1.5 text-xs font-semibold ${
                    !entitled
                      ? "cursor-not-allowed bg-slate-100 text-slate-400 dark:bg-white/5"
                      : enabled
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {!entitled ? "Locked" : enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {tab === "organizations" && selectedDomainId && (
        <div className="grid gap-6 md:grid-cols-2">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/v1/admin/workspace", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "upsert_organization",
                  domain_id: selectedDomainId,
                  name: orgName,
                  status: "active",
                }),
              }).then((r) => r.json());
              if (res?.success) {
                setStatus("Organization saved.");
                setOrgName("");
                await load();
              }
            }}
            className="space-y-3 rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Configure Organization Profile
            </h2>
            <input
              required
              placeholder="Organization Display Name (e.g. PingDart Inc.)"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
            />
            <button
              type="submit"
              className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
            >
              Save Organization
            </button>
          </form>

          <div className="rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
              Organizations ({orgs.length})
            </h2>
            {orgs.length === 0 ? (
              <p className="text-xs text-slate-500">No custom organization profiles saved yet.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {orgs.map((o) => (
                  <li key={o.id} className="flex justify-between border-b border-slate-100 pb-2 dark:border-white/10">
                    <span className="font-semibold">{o.name}</span>
                    <span className="uppercase text-emerald-600">{o.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === "teams" && selectedDomainId && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch("/api/v1/admin/workspace", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "create_team",
                    domain_id: selectedDomainId,
                    name: teamName,
                    description: teamDesc,
                  }),
                }).then((r) => r.json());
                if (res?.success) {
                  setTeamName("");
                  setTeamDesc("");
                  setStatus("Team created.");
                  await load();
                }
              }}
              className="space-y-3 rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]"
            >
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Plus className="h-4 w-4 text-[#0891b2]" /> Create Team
              </h2>
              <input
                required
                placeholder="Team Name (e.g. Engineering, Support)"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <input
                placeholder="Description"
                value={teamDesc}
                onChange={(e) => setTeamDesc(e.target.value)}
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              />
              <button
                type="submit"
                className="bg-[#06122E] px-4 py-2 text-xs font-semibold text-[#67F5FF]"
              >
                Create Team
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!memberAssign.team_id || !memberAssign.mailbox_id) return;
                await fetch("/api/v1/admin/workspace", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "add_team_member",
                    team_id: memberAssign.team_id,
                    mailbox_id: memberAssign.mailbox_id,
                  }),
                });
                setStatus("Member added to team.");
                await load();
              }}
              className="space-y-3 rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]"
            >
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Assign Mailbox to Team
              </h2>
              <select
                value={memberAssign.team_id}
                onChange={(e) =>
                  setMemberAssign({ ...memberAssign, team_id: e.target.value })
                }
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              >
                <option value="">Select team...</option>
                {teams
                  .filter((t) => t.domain_id === selectedDomainId)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
              <select
                value={memberAssign.mailbox_id}
                onChange={(e) =>
                  setMemberAssign({ ...memberAssign, mailbox_id: e.target.value })
                }
                className="w-full border border-slate-200 bg-slate-50 px-3 text-xs dark:border-white/10 dark:bg-[#06131c] dark:text-white"
              >
                <option value="">Select mailbox...</option>
                {mailboxes
                  .filter((m) => m.domain_id === selectedDomainId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.email}
                    </option>
                  ))}
              </select>
              <button
                type="submit"
                className="bg-[#0891b2] px-4 py-2 text-xs font-semibold text-white"
              >
                Add Member
              </button>
            </form>
          </div>

          <div className="rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]">
            <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
              Organization Teams
            </h2>
            <div className="space-y-2">
              {teams
                .filter((t) => t.domain_id === selectedDomainId)
                .map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between rounded-[8px] border border-slate-100 p-3 dark:border-white/10"
                  >
                    <div>
                      <div className="text-xs font-bold">{t.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {t.member_count} members {t.description ? `· ${t.description}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch("/api/v1/admin/workspace", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "delete_team", team_id: t.id }),
                        });
                        await load();
                      }}
                      className="text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {tab === "policies" && (
        <div className="rounded-[10px] border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0b1d29]">
          <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
            Cross-Organization & Plan Enforcement Policies
          </h2>
          <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <li>• All Workspace APIs enforce server-side mailbox session validation (`requireMailbox()`).</li>
            <li>• Cross-organization access is blocked at the database query layer using `domain_id`.</li>
            <li>• Plan entitlements (`Free`, `Basic`, `Enterprise`) are enforced server-side in `requireWorkspaceAccess()`.</li>
            <li>• Admin app toggles in `workspace_app_policies` cannot override plan limits.</li>
          </ul>
        </div>
      )}
    </div>
  );
}
