import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import { listDkimKeys, type DkimKeySummary } from "./dkim.ts";
import { getDomainById, type DomainRecord } from "./domains.ts";

export type ExpectedDnsType =
  | "A"
  | "AAAA"
  | "MX"
  | "SPF"
  | "DKIM"
  | "DMARC"
  | "PTR"
  | "CAA"
  | "SRV"
  | "TXT";

export interface ExpectedDnsRecord {
  record_type: ExpectedDnsType;
  dns_type: "A" | "AAAA" | "MX" | "TXT" | "PTR" | "CAA" | "SRV";
  host: string;
  expected_value: string;
  priority: number | null;
  note: string;
}

export interface DeploymentDnsConfig {
  mailHostname: string;
  publicIpv4?: string;
  publicIpv6?: string;
  strictSpf?: boolean;
}

export function buildExpectedDnsRecords(
  domain: DomainRecord,
  dkimKeys: DkimKeySummary[],
  config: DeploymentDnsConfig
): ExpectedDnsRecord[] {
  const records: ExpectedDnsRecord[] = [];
  const mailHost = config.mailHostname;
  const spfQualifier = config.strictSpf ? "-all" : "~all";
  const ip4Part = config.publicIpv4 ? ` ip4:${config.publicIpv4}` : "";
  const ip6Part = config.publicIpv6 ? ` ip6:${config.publicIpv6}` : "";

  if (config.publicIpv4) {
    records.push({
      record_type: "A",
      dns_type: "A",
      host: mailHost,
      expected_value: config.publicIpv4,
      priority: null,
      note: "Mail server IPv4 address",
    });
  }

  if (config.publicIpv6) {
    records.push({
      record_type: "AAAA",
      dns_type: "AAAA",
      host: mailHost,
      expected_value: config.publicIpv6,
      priority: null,
      note: "Mail server IPv6 address",
    });
  }

  records.push({
    record_type: "MX",
    dns_type: "MX",
    host: domain.domain,
    expected_value: mailHost,
    priority: 10,
    note: "Incoming mail routing",
  });

  records.push({
    record_type: "SPF",
    dns_type: "TXT",
    host: domain.domain,
    expected_value: `v=spf1 mx${ip4Part}${ip6Part} ${spfQualifier}`,
    priority: null,
    note: config.strictSpf
      ? "Strict SPF authorization"
      : "Softfail SPF until all outbound senders are verified",
  });

  for (const key of dkimKeys.filter((k) => k.is_active)) {
    records.push({
      record_type: "DKIM",
      dns_type: "TXT",
      host: `${key.selector}._domainkey.${domain.domain}`,
      expected_value: key.dns_txt_value,
      priority: null,
      note: `DKIM (${key.algorithm}, selector ${key.selector})`,
    });
  }

  records.push({
    record_type: "DMARC",
    dns_type: "TXT",
    host: `_dmarc.${domain.domain}`,
    expected_value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain.domain}`,
    priority: null,
    note: "DMARC monitoring policy (tighten to quarantine/reject after verification)",
  });

  if (domain.verification_token) {
    records.push({
      record_type: "TXT",
      dns_type: "TXT",
      host: `_pingdart-verify.${domain.domain}`,
      expected_value: domain.verification_token,
      priority: null,
      note: "Domain ownership verification challenge",
    });
  }

  if (config.publicIpv4) {
    records.push({
      record_type: "PTR",
      dns_type: "PTR",
      host: config.publicIpv4,
      expected_value: mailHost,
      priority: null,
      note: "Configure reverse DNS (PTR) through your VPS provider",
    });
  }

  records.push({
    record_type: "CAA",
    dns_type: "CAA",
    host: domain.domain,
    expected_value: '0 issue "letsencrypt.org"',
    priority: null,
    note: "Allow Let's Encrypt TLS certificate issuance",
  });

  records.push({
    record_type: "SRV",
    dns_type: "SRV",
    host: `_imaps._tcp.${domain.domain}`,
    expected_value: `0 1 993 ${mailHost}`,
    priority: 0,
    note: "Optional IMAPS client autodiscovery",
  });

  return records;
}

export async function getDeploymentDnsConfig(): Promise<DeploymentDnsConfig> {
  let mailHostname = process.env.MAIL_HOSTNAME ?? "mail.example.com";
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      "SELECT setting_value FROM server_settings WHERE setting_key = 'mail_hostname' LIMIT 1"
    );
    if (rows[0]?.setting_value) {
      mailHostname = String(rows[0].setting_value);
    }
  } catch {
    // Fallback to env if DB not yet initialized
  }

  return {
    mailHostname,
    publicIpv4: process.env.PUBLIC_IPV4 || undefined,
    publicIpv6: process.env.PUBLIC_IPV6 || undefined,
    strictSpf: process.env.SPF_STRICT_ALL === "true",
  };
}

export async function generateAndPersistDnsRecords(domainId: string) {
  const domain = await getDomainById(domainId);
  if (!domain) return null;

  const [dkimKeys, rawConfig] = await Promise.all([
    listDkimKeys(domainId),
    getDeploymentDnsConfig(),
  ]);

  const isPlaceholderHost =
    !rawConfig.mailHostname ||
    rawConfig.mailHostname === "mail.example.com" ||
    (rawConfig.mailHostname === "mail.company.com" && domain.domain !== "company.com");
  const config: DeploymentDnsConfig = {
    ...rawConfig,
    mailHostname: isPlaceholderHost ? `mail.${domain.domain}` : rawConfig.mailHostname,
  };

  const records = buildExpectedDnsRecords(domain, dkimKeys, config);
  const pool = getPool();

  for (const r of records) {
    await pool.query(
      `INSERT INTO domain_dns_records (id, domain_id, record_type, host, expected_value, priority, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')
       ON DUPLICATE KEY UPDATE expected_value = VALUES(expected_value), priority = VALUES(priority)`,
      [crypto.randomUUID(), domainId, r.record_type, r.host, r.expected_value, r.priority]
    );
  }

  return { domain, records };
}
