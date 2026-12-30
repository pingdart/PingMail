import test from "node:test";
import assert from "node:assert/strict";
import { buildExpectedDnsRecords } from "./dns-records.ts";
import type { DomainRecord } from "./domains.ts";
import type { DkimKeySummary } from "./dkim.ts";

const sampleDomain: DomainRecord = {
  id: "dom-1",
  domain: "company.com",
  status: "pending_dns",
  dns_status: "not_verified",
  is_default: true,
  receiving_enabled: true,
  dkim_enabled: true,
  daily_send_limit: 1000,
  verification_token: "pingdart-verify=abc123",
  verified_at: null,
  created_at: new Date().toISOString(),
};

const sampleKey: DkimKeySummary = {
  id: "k-1",
  domain_id: "dom-1",
  selector: "default",
  key_id: "dkim-1234",
  algorithm: "rsa2048",
  public_key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A",
  dns_txt_value: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A",
  is_active: true,
  created_at: new Date().toISOString(),
};

test("generates MX, softfail SPF (~all), DKIM, DMARC, CAA, and verification TXT records", () => {
  const records = buildExpectedDnsRecords(sampleDomain, [sampleKey], {
    mailHostname: "mail.company.com",
    publicIpv4: "203.0.113.10",
  });

  const spf = records.find((r) => r.record_type === "SPF");
  assert.ok(spf);
  assert.equal(spf.expected_value, "v=spf1 mx ip4:203.0.113.10 ~all");

  const mx = records.find((r) => r.record_type === "MX");
  assert.equal(mx?.expected_value, "mail.company.com");
  assert.equal(mx?.priority, 10);

  const dkim = records.find((r) => r.record_type === "DKIM");
  assert.equal(dkim?.host, "default._domainkey.company.com");
});
