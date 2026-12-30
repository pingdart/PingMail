"use client";

import {
  Activity,
  Award,
  FileText,
  Globe,
  HardDrive,
  Key,
  LayoutGrid,
  Lock,
  Mail,
  Send,
  Server,
  Settings,
  Users,
} from "lucide-react";

export type AdminSection =
  | "overview"
  | "domains"
  | "mailboxes"
  | "queue"
  | "server"
  | "security"
  | "quotas"
  | "system"
  | "logs"
  | "api"
  | "admins"
  | "license"
  | "workspace";

interface AdminSidebarProps {
  user: {
    display_name: string;
    email: string;
  };
  activeSection: AdminSection;
  onSelectSection: (section: AdminSection) => void;
  databaseEngine?: "mysql" | "sqlite";
  mailEngineStatus?: string;
}

const NAV_GROUPS: readonly {
  title: string;
  items: readonly { key: AdminSection; label: string; icon: typeof Activity }[];
}[] = [
  {
    title: "Overview",
    items: [{ key: "overview", label: "Dashboard", icon: Activity }],
  },
  {
    title: "Mail Management",
    items: [
      { key: "domains", label: "Domains & DNS", icon: Globe },
      { key: "mailboxes", label: "Mailboxes & Routing", icon: Mail },
      { key: "queue", label: "Mail Queue & Tracking", icon: Send },
    ],
  },
  {
    title: "Server & Security",
    items: [
      { key: "server", label: "SMTP / IMAP / SSL", icon: Server },
      { key: "security", label: "Firewall, Spam & AV", icon: Lock },
    ],
  },
  {
    title: "Storage & Recovery",
    items: [
      { key: "quotas", label: "Storage & Quotas", icon: HardDrive },
      { key: "system", label: "Backups & Settings", icon: Settings },
    ],
  },
  {
    title: "Operations & Admin",
    items: [
      { key: "workspace", label: "Workspace & Apps", icon: LayoutGrid },
      { key: "logs", label: "Logs & Audit Trail", icon: FileText },
      { key: "api", label: "API Keys & Webhooks", icon: Key },
      { key: "admins", label: "Admins & Roles", icon: Users },
      { key: "license", label: "Licensing & Plans", icon: Award },
    ],
  },
];

export function AdminSidebar({
  user,
  activeSection,
  onSelectSection,
  databaseEngine,
  mailEngineStatus,
}: AdminSidebarProps) {
  return (
    <aside className="flex w-full shrink-0 flex-col justify-between bg-gradient-to-b from-[#06122E] via-[#091c47] to-[#0e2a66] p-5 text-white md:h-full md:min-h-0 md:w-64 md:overflow-y-auto md:overscroll-contain">
      <div>
        <div className="rounded-[8px] border border-white/10 bg-white/5 p-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#67F5FF] text-xs font-bold text-[#06122E]">
              {user.display_name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-white">
                {user.display_name}
              </div>
              <div className="truncate text-[11px] text-cyan-200/75">
                {user.email}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-cyan-200/55">
                {group.title}
              </div>
              <nav className="mt-1.5 space-y-1">
                {group.items.map(({ key, label, icon: NavIcon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelectSection(key)}
                    className={`flex w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left text-xs font-semibold transition ${
                      activeSection === key
                        ? "bg-white/12 text-[#67F5FF] shadow-sm"
                        : "text-slate-200/80 hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <NavIcon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </nav>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 space-y-2 border-t border-white/10 pt-4 text-[11px] text-cyan-200/80">
        <div className="flex items-center justify-between">
          <span>Database</span>
          <span className="font-semibold text-[#67F5FF]">
            {databaseEngine === "sqlite" ? "SQLite" : "MySQL 8"}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>Rust Engine</span>
          <span
            className={`font-semibold capitalize ${
              mailEngineStatus === "healthy" ? "text-emerald-300" : "text-slate-300"
            }`}
          >
            {mailEngineStatus ?? "..."}
          </span>
        </div>
      </div>
    </aside>
  );
}
