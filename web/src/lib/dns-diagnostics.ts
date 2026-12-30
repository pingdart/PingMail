import { Resolver } from "node:dns/promises";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import { listDkimKeys } from "./dkim.ts";
import { getDeploymentDnsConfig } from "./dns-records.ts";
import { getDomainById } from "./domains.ts";

export type CheckStatus = "passed" | "warning" | "failed";

export interface DnsCheckItem {
  type: string;
  status: CheckStatus;
  message: string;
}

export interface DnsDiagnosticsResult {
  domain: string;
  status: CheckStatus;
  checks: DnsCheckItem[];
}

export function validateSpfRecords(txtStrings: string[]): DnsCheckItem {
  const spfRecords = txtStrings.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));
  if (spfRecords.length === 0) {
    return { type: "SPF", status: "failed", message: "No SPF record found." };
  }
  if (spfRecords.length > 1) {
    return {
      type: "SPF",
      status: "failed",
      message: `Multiple SPF records detected (${spfRecords.length}); RFC 7208 permits only one.`,
    };
  }
  const spf = spfRecords[0];
  if (!/\s[~+-?]all\b/i.test(spf)) {
    return {
      type: "SPF",
      status: "warning",
      message: "SPF record lacks an explicit 'all' mechanism (~all or -all).",
    };
  }
  return { type: "SPF", status: "passed", message: `Valid SPF record: ${spf}` };
}

export function validateDmarcRecords(txtStrings: string[]): DnsCheckItem {
  const dmarc = txtStrings.find((t) => /^v=DMARC1\b/i.test(t.trim()));
  if (!dmarc) {
    return { type: "DMARC", status: "failed", message: "No DMARC record found at _dmarc." };
  }
  if (!/\bp=(none|quarantine|reject)\b/i.test(dmarc)) {
    return {
      type: "DMARC",
      status: "failed",
      message: "DMARC record is missing a valid p= policy (none, quarantine, or reject).",
    };
  }
  return { type: "DMARC", status: "passed", message: `Valid DMARC policy: ${dmarc}` };
}

export function validateDkimRecords(
  txtStrings: string[],
  expectedPublicKey: string,
  selector: string
): DnsCheckItem {
  const dkim = txtStrings.find((t) => /\bv=DKIM1\b/i.test(t));
  if (!dkim) {
    return {
      type: "DKIM",
      status: "failed",
      message: `Selector '${selector}' TXT record not found.`,
    };
  }
  const normalizedDkim = dkim.replace(/\s+/g, "");
  if (!normalizedDkim.includes(`p=${expectedPublicKey}`)) {
    return {
      type: "DKIM",
      status: "failed",
      message: `Selector '${selector}' public key does not match server key.`,
    };
  }
  return {
    type: "DKIM",
    status: "passed",
    message: `Selector '${selector}' matches active server key.`,
  };
}

export function validateMxRecords(
  mx: { exchange: string; priority: number }[],
  expectedHost: string
): DnsCheckItem {
  if (mx.length === 0) {
    return { type: "MX", status: "failed", message: "No MX records found." };
  }
  const normalizedExpected = expectedHost.toLowerCase().replace(/\.+$/, "");
  const matched = mx.some(
    (r) => r.exchange.toLowerCase().replace(/\.+$/, "") === normalizedExpected
  );
  if (!matched) {
    return {
      type: "MX",
      status: "warning",
      message: `MX records found (${mx.map((m) => m.exchange).join(", ")}), expected ${expectedHost}.`,
    };
  }
  return { type: "MX", status: "passed", message: `MX points to ${expectedHost}.` };
}

function createBoundedResolver(): Resolver {
  const resolver = new Resolver({ timeout: 3000, tries: 1 });
  return resolver;
}

export async function runLiveDnsDiagnostics(
  domainId: string
): Promise<DnsDiagnosticsResult | null> {
  const domain = await getDomainById(domainId);
  if (!domain) return null;

  const [dkimKeys, config] = await Promise.all([
    listDkimKeys(domainId),
    getDeploymentDnsConfig(),
  ]);

  const resolver = createBoundedResolver();
  const checks: DnsCheckItem[] = [];

  // A / AAAA for mail hostname
  try {
    const addrs = await resolver.resolve4(config.mailHostname);
    checks.push({
      type: "A",
      status: addrs.length > 0 ? "passed" : "failed",
      message: `Resolved ${config.mailHostname} -> ${addrs.join(", ")}`,
    });
  } catch {
    checks.push({
      type: "A",
      status: "failed",
      message: `Failed to resolve A record for ${config.mailHostname}.`,
    });
  }

  // MX
  try {
    const mx = await resolver.resolveMx(domain.domain);
    checks.push(validateMxRecords(mx, config.mailHostname));
  } catch {
    checks.push({ type: "MX", status: "failed", message: "MX lookup failed or timed out." });
  }

  // SPF
  try {
    const txt = (await resolver.resolveTxt(domain.domain)).map((parts) => parts.join(""));
    checks.push(validateSpfRecords(txt));
  } catch {
    checks.push({ type: "SPF", status: "failed", message: "TXT/SPF lookup failed or timed out." });
  }

  // DKIM
  const activeKeys = dkimKeys.filter((k) => k.is_active);
  if (activeKeys.length === 0) {
    checks.push({
      type: "DKIM",
      status: "failed",
      message: "No active DKIM key generated for this domain.",
    });
  } else {
    for (const key of activeKeys) {
      const host = `${key.selector}._domainkey.${domain.domain}`;
      try {
        const txt = (await resolver.resolveTxt(host)).map((parts) => parts.join(""));
        checks.push(validateDkimRecords(txt, key.public_key, key.selector));
      } catch {
        checks.push({
          type: "DKIM",
          status: "failed",
          message: `Selector '${key.selector}' lookup failed at ${host}.`,
        });
      }
    }
  }

  // DMARC
  try {
    const txt = (await resolver.resolveTxt(`_dmarc.${domain.domain}`)).map((parts) =>
      parts.join("")
    );
    checks.push(validateDmarcRecords(txt));
  } catch {
    checks.push({
      type: "DMARC",
      status: "failed",
      message: `DMARC lookup failed at _dmarc.${domain.domain}.`,
    });
  }

  // PTR (if PUBLIC_IPV4 configured)
  if (config.publicIpv4) {
    try {
      const ptrs = await resolver.reverse(config.publicIpv4);
      const match = ptrs.some(
        (p) => p.toLowerCase().replace(/\.+$/, "") === config.mailHostname.toLowerCase()
      );
      checks.push({
        type: "PTR",
        status: match ? "passed" : "warning",
        message: match
          ? `PTR ${config.publicIpv4} -> ${config.mailHostname}`
          : `PTR ${config.publicIpv4} points to ${ptrs.join(", ") || "none"} (configure via VPS provider).`,
      });
    } catch {
      checks.push({
        type: "PTR",
        status: "warning",
        message: `No PTR record found for ${config.publicIpv4} (configure via VPS provider).`,
      });
    }
  }

  const hasFailed = checks.some((c) => c.status === "failed");
  const hasWarning = checks.some((c) => c.status === "warning");
  const overall: CheckStatus = hasFailed ? "failed" : hasWarning ? "warning" : "passed";
  const dbDnsStatus =
    overall === "passed" ? "verified" : hasFailed ? "incomplete" : "verified";

  await getPool().query<mysql.ResultSetHeader>(
    "UPDATE domains SET dns_status = ?, status = CASE WHEN ? = 'verified' AND verified_at IS NOT NULL THEN 'ready' ELSE status END WHERE id = ?",
    [dbDnsStatus, dbDnsStatus, domainId]
  );

  return {
    domain: domain.domain,
    status: overall,
    checks,
  };
}

export async function verifyDomainOwnership(
  domainId: string,
  actorId: string
): Promise<{ verified: boolean; message: string } | null> {
  const domain = await getDomainById(domainId);
  if (!domain) return null;
  if (!domain.verification_token) {
    return { verified: false, message: "No verification token configured." };
  }

  const resolver = createBoundedResolver();
  const host = `_pingdart-verify.${domain.domain}`;
  try {
    const txt = (await resolver.resolveTxt(host)).map((parts) => parts.join(""));
    const matched = txt.some((t) => t.trim() === domain.verification_token);
    if (!matched) {
      return {
        verified: false,
        message: `TXT record at ${host} does not match expected token.`,
      };
    }

    const pool = getPool();
    await pool.query(
      "UPDATE domains SET verified_at = COALESCE(verified_at, CURRENT_TIMESTAMP) WHERE id = ?",
      [domainId]
    );
    await pool.query(
      "UPDATE domain_verifications SET status = 'verified', verified_at = CURRENT_TIMESTAMP WHERE domain_id = ?",
      [domainId]
    );
    await pool.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (UUID(), ?, 'domain.verified', 'domain', ?)",
      [actorId, domainId]
    );
    return { verified: true, message: "Domain ownership verified." };
  } catch {
    return {
      verified: false,
      message: `DNS TXT lookup failed for ${host}.`,
    };
  }
}
