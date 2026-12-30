import type { ProductEdition, WorkspaceAppKey } from "./plans.ts";

export type AppLifecycleState = "available" | "in_development";

export interface WorkspaceAppDefinition {
  key: WorkspaceAppKey | "notifications";
  label: string;
  href: string;
  lifecycle: AppLifecycleState;
  phase: number;
  minEdition: ProductEdition;
}

export const WORKSPACE_APP_REGISTRY: WorkspaceAppDefinition[] = [
  {
    key: "mail",
    label: "Mail",
    href: "/workspace/mail",
    lifecycle: "available",
    phase: 1,
    minEdition: "free",
  },
  {
    key: "contacts",
    label: "Contacts",
    href: "/workspace/contacts",
    lifecycle: "available",
    phase: 1,
    minEdition: "free",
  },
  {
    key: "calendar",
    label: "Calendar",
    href: "/workspace/calendar",
    lifecycle: "available",
    phase: 1,
    minEdition: "basic",
  },
  {
    key: "tasks",
    label: "Tasks",
    href: "/workspace/tasks",
    lifecycle: "available",
    phase: 1,
    minEdition: "basic",
  },
  {
    key: "notifications",
    label: "Alerts",
    href: "/workspace/notifications",
    lifecycle: "available",
    phase: 1,
    minEdition: "free",
  },
  {
    key: "drive",
    label: "Drive",
    href: "/workspace/drive",
    lifecycle: "available",
    phase: 2,
    minEdition: "basic",
  },
  {
    key: "chat",
    label: "Team Chat",
    href: "#",
    lifecycle: "in_development",
    phase: 3,
    minEdition: "pro",
  },
  {
    key: "bookings",
    label: "Bookings",
    href: "#",
    lifecycle: "in_development",
    phase: 4,
    minEdition: "pro",
  },
  {
    key: "invoices",
    label: "Invoices",
    href: "#",
    lifecycle: "in_development",
    phase: 6,
    minEdition: "pro",
  },
  {
    key: "ai",
    label: "AI Assistant",
    href: "#",
    lifecycle: "in_development",
    phase: 7,
    minEdition: "pro",
  },
];

export function getAppDefinition(key: string): WorkspaceAppDefinition | undefined {
  return WORKSPACE_APP_REGISTRY.find((a) => a.key === key);
}

export function isAppAvailable(key: string): boolean {
  const def = getAppDefinition(key);
  return def?.lifecycle === "available";
}
