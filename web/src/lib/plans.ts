export type ProductEdition = "free" | "basic" | "pro";

export type WorkspaceAppKey =
  | "mail"
  | "contacts"
  | "calendar"
  | "tasks"
  | "drive"
  | "chat"
  | "bookings"
  | "invoices"
  | "ai";

export interface LicenseEntitlements {
  max_domains: number;
  max_mailboxes: number;
  max_storage_gb: number;
  dkim: boolean;
  api_access?: boolean;
  advanced_security: boolean;
  backup: boolean;
  workspace_apps?: WorkspaceAppKey[];
}

export const FREE_ENTITLEMENTS: LicenseEntitlements = {
  max_domains: 1,
  max_mailboxes: 5,
  max_storage_gb: 20,
  dkim: true,
  api_access: false,
  advanced_security: false,
  backup: false,
  workspace_apps: ["mail", "contacts"],
};

export const BASIC_ENTITLEMENTS: LicenseEntitlements = {
  max_domains: 5,
  max_mailboxes: 50,
  max_storage_gb: 200,
  dkim: true,
  api_access: true,
  advanced_security: false,
  backup: true,
  workspace_apps: ["mail", "contacts", "calendar", "tasks", "drive"],
};

export const ENTERPRISE_ENTITLEMENTS: LicenseEntitlements = {
  max_domains: 100,
  max_mailboxes: 1000,
  max_storage_gb: 2000,
  dkim: true,
  api_access: true,
  advanced_security: true,
  backup: true,
  workspace_apps: [
    "mail",
    "contacts",
    "calendar",
    "tasks",
    "drive",
    "chat",
    "bookings",
    "invoices",
    "ai",
  ],
};

export interface PlanDefinition {
  edition: ProductEdition;
  name: string;
  tagline: string;
  price_inr: number;
  price_usd: number;
  entitlements: LicenseEntitlements;
  features: { label: string; included: boolean }[];
}

export const PLAN_CATALOG: PlanDefinition[] = [
  {
    edition: "free",
    name: "Free",
    tagline: "Personal & small team self-hosting",
    price_inr: 0,
    price_usd: 0,
    entitlements: FREE_ENTITLEMENTS,
    features: [
      { label: "1 Email Domain", included: true },
      { label: "5 Mailboxes", included: true },
      { label: "Own Server Storage (Unlimited)", included: true },
      { label: "Webmail, SMTP, IMAP & POP3", included: true },
      { label: "DKIM, SPF & DMARC Automation", included: true },
      { label: "REST API & Webhook Support", included: false },
      { label: "Automated S3 / FTP / API Backups", included: false },
      { label: "Advanced Security (Rspamd / ClamAV)", included: false },
    ],
  },
  {
    edition: "basic",
    name: "Basic",
    tagline: "Growing businesses & multi-domain mail",
    price_inr: 999,
    price_usd: 12,
    entitlements: BASIC_ENTITLEMENTS,
    features: [
      { label: "5 Email Domains", included: true },
      { label: "50 Mailboxes", included: true },
      { label: "Own Server Storage (Unlimited)", included: true },
      { label: "Webmail, SMTP, IMAP & POP3", included: true },
      { label: "DKIM, SPF & DMARC Automation", included: true },
      { label: "REST API & Webhook Support", included: true },
      { label: "Automated S3 / FTP / API Backups", included: true },
      { label: "Advanced Security (Rspamd / ClamAV)", included: false },
    ],
  },
  {
    edition: "pro",
    name: "Enterprise",
    tagline: "Full-scale organizations & service providers",
    price_inr: 2999,
    price_usd: 35,
    entitlements: ENTERPRISE_ENTITLEMENTS,
    features: [
      { label: "100 Email Domains", included: true },
      { label: "1,000 Mailboxes", included: true },
      { label: "Own Server Storage (Unlimited)", included: true },
      { label: "Webmail, SMTP, IMAP & POP3", included: true },
      { label: "DKIM, SPF & DMARC Automation", included: true },
      { label: "REST API & Webhook Support", included: true },
      { label: "Automated S3 / FTP / API Backups", included: true },
      { label: "Advanced Security (Rspamd / ClamAV)", included: true },
    ],
  },
];
