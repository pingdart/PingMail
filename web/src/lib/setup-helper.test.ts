import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildFirewallPlan,
  isHelperEnabled,
  startSetupHelperServer,
  // @ts-expect-error ESM helper script without .d.ts
} from "../../../scripts/pingmail-setup-helper.mjs";
import { callSetupHelper, isSetupHelperConfigured } from "./setup-helper-client.ts";
import { acquireOrValidateSetupSession, releaseSetupSession } from "./setup-session-lock.ts";

const VALID_TOKEN = "p1_test_token_0123456789abcdef0123456789";

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-p1-"));
  return {
    dir,
    socketPath: path.join(dir, "helper.sock"),
    statePath: path.join(dir, "setup-state.json"),
    auditLogPath: path.join(dir, "audit.jsonl"),
  };
}

test("isHelperEnabled and isSetupHelperConfigured enforce opt-in and token length", () => {
  assert.equal(isHelperEnabled({}).ok, false);
  assert.equal(isHelperEnabled({ SETUP_HELPER_ENABLED: "false", SETUP_HELPER_TOKEN: VALID_TOKEN }).ok, false);
  assert.equal(isHelperEnabled({ SETUP_HELPER_ENABLED: "true", SETUP_HELPER_TOKEN: "short" }).ok, false);
  assert.equal(isHelperEnabled({ SETUP_HELPER_ENABLED: "true", SETUP_HELPER_TOKEN: VALID_TOKEN }).ok, true);

  assert.equal(isSetupHelperConfigured({}).enabled, false);
  assert.equal(isSetupHelperConfigured({ SETUP_HELPER_ENABLED: "true", SETUP_HELPER_TOKEN: VALID_TOKEN }).enabled, true);
});

test("buildFirewallPlan always protects detected SSH port first", () => {
  const customSsh = buildFirewallPlan(2222);
  assert.equal(customSsh.sshPort, 2222);
  assert.equal(customSsh.orderedPorts[0], 2222);
  assert.ok(customSsh.orderedPorts.includes(25));
  assert.ok(customSsh.orderedPorts.includes(443));

  const defaultSsh = buildFirewallPlan(22);
  assert.equal(defaultSsh.sshPort, 22);
  assert.equal(defaultSsh.orderedPorts[0], 22);
});

test("Unix-socket IPC enforces token auth, allowlist, confirm flag, DB separation, redaction, and resume state", async (t) => {
  const paths = createTempPaths();
  const server = startSetupHelperServer({
    socketPath: paths.socketPath,
    token: VALID_TOKEN,
    statePath: paths.statePath,
    auditLogPath: paths.auditLogPath,
    dryRun: true,
  });

  t.after(() => {
    server.close();
    fs.rmSync(paths.dir, { recursive: true, force: true });
  });

  // Wait for socket to be ready
  await new Promise((r) => setTimeout(r, 50));

  // 1. Rejects wrong token
  const badAuth = await callSetupHelper(
    { op: "setup.get_state" },
    { socketPath: paths.socketPath, token: "wrong_token_0123456789abcdef0123456789", enabled: true }
  );
  assert.equal(badAuth.status, 401);
  assert.equal(badAuth.body.error, "UNAUTHORIZED");

  // 2. Rejects unknown / shell-injection-like operation
  const unknownOp = await callSetupHelper(
    { op: "shell.exec; rm -rf /" as never },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(unknownOp.status, 400);
  assert.equal(unknownOp.body.error, "UNKNOWN_OPERATION");

  // 3. Rejects mutating op without confirm: true
  const unconfirmed = await callSetupHelper(
    { op: "packages.install", args: { target: "mysql" }, confirm: false },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(unconfirmed.status, 400);
  assert.equal(unconfirmed.body.error, "CONFIRMATION_REQUIRED");

  // 4. Rejects shared DB or shared user in mysql.configure_databases
  const sharedDb = await callSetupHelper(
    {
      op: "mysql.configure_databases",
      confirm: true,
      args: {
        mailforge_db: "shared_db",
        web_db: "shared_db",
        mailforge_user: "mf_user",
        web_user: "web_user",
        mailforge_password: "StrongPassword123!",
        web_password: "AnotherStrongPassword123!",
      },
    },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(sharedDb.status, 400);
  assert.equal(sharedDb.body.error, "SEPARATION_REQUIRED");

  // 5. Dry-run mysql.configure_databases succeeds, redacts passwords in audit log, and persists resume state
  const mfPass = "MailforgeSuperSecret99!";
  const webPass = "PingmailWebSuperSecret88!";
  const dbOk = await callSetupHelper(
    {
      op: "mysql.configure_databases",
      confirm: true,
      args: {
        mailforge_db: "mailforge_db",
        web_db: "pingmail_web",
        mailforge_user: "mailforge_app",
        web_user: "pingmail_web",
        mailforge_password: mfPass,
        web_password: webPass,
      },
    },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(dbOk.status, 200);
  assert.equal(dbOk.body.ok, true);

  // Verify audit log redacts passwords
  const auditRaw = fs.readFileSync(paths.auditLogPath, "utf8");
  assert.ok(!auditRaw.includes(mfPass), "MailForge password leaked in audit log");
  assert.ok(!auditRaw.includes(webPass), "Web password leaked in audit log");
  assert.ok(auditRaw.includes("[REDACTED]"), "Expected [REDACTED] in audit log");

  // Verify setup-state.json persisted for safe resume
  const stateResp = await callSetupHelper<{ steps: Record<string, { status: string }> }>(
    { op: "setup.get_state" },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(stateResp.status, 200);
  assert.equal(stateResp.body.data?.steps?.mysql_databases?.status, "completed");

  // 6. Blocks starting mailforge-engine before firewall & config_env pass
  const blockedStart = await callSetupHelper(
    { op: "service.control", args: { service: "mailforge-engine", action: "restart" }, confirm: true },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(blockedStart.status, 409);
  assert.equal(blockedStart.body.error, "PREREQUISITES_INCOMPLETE");

  // 7. Complete firewall & config_env dry-run, then mailforge-engine control succeeds
  const fwOk = await callSetupHelper(
    { op: "firewall.configure_ports", confirm: true },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(fwOk.status, 200);

  const envOk = await callSetupHelper(
    {
      op: "config.write_env",
      confirm: true,
      args: {
        mail_host: "mail.dev.pingdart.com",
        mailforge_db: "mailforge_db",
        web_db: "pingmail_web",
        mailforge_user: "mailforge_app",
        web_user: "pingmail_web",
        mailforge_password: mfPass,
        web_password: webPass,
      },
    },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(envOk.status, 200);

  const svcOk = await callSetupHelper(
    { op: "service.control", args: { service: "mailforge-engine", action: "restart" }, confirm: true },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(svcOk.status, 200);
});

test("acquireOrValidateSetupSession prevents concurrent sessions and allows same-session resume", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pingmail-lock-"));
  const lockPath = path.join(dir, "setup-session.lock");
  try {
    const s1 = acquireOrValidateSetupSession("session-alpha-1234", { lockPath });
    assert.equal(s1.ok, true);

    const s1Resume = acquireOrValidateSetupSession("session-alpha-1234", { lockPath });
    assert.equal(s1Resume.ok, true);

    const s2Conflict = acquireOrValidateSetupSession("session-beta-5678", { lockPath });
    assert.equal(s2Conflict.ok, false);
    if (!s2Conflict.ok) {
      assert.equal(s2Conflict.error, "SETUP_SESSION_CONFLICT");
    }

    releaseSetupSession("session-alpha-1234", { lockPath });
    const s2AfterRelease = acquireOrValidateSetupSession("session-beta-5678", { lockPath });
    assert.equal(s2AfterRelease.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("config.write_env writes 0600 env files and redacts passwords in audit log", async (t) => {
  const paths = createTempPaths();
  const mfEnv = path.join(paths.dir, "etc-mailforge", "mailforge.env");
  const webEnv = path.join(paths.dir, "etc-pingmail", "web.env");
  const prevMf = process.env.MAILFORGE_ENV_PATH;
  const prevWeb = process.env.PINGMAIL_WEB_ENV_PATH;
  process.env.MAILFORGE_ENV_PATH = mfEnv;
  process.env.PINGMAIL_WEB_ENV_PATH = webEnv;

  const server = startSetupHelperServer({
    socketPath: paths.socketPath,
    token: VALID_TOKEN,
    statePath: paths.statePath,
    auditLogPath: paths.auditLogPath,
    dryRun: false,
  });

  t.after(() => {
    server.close();
    if (prevMf === undefined) delete process.env.MAILFORGE_ENV_PATH;
    else process.env.MAILFORGE_ENV_PATH = prevMf;
    if (prevWeb === undefined) delete process.env.PINGMAIL_WEB_ENV_PATH;
    else process.env.PINGMAIL_WEB_ENV_PATH = prevWeb;
    fs.rmSync(paths.dir, { recursive: true, force: true });
  });

  await new Promise((r) => setTimeout(r, 50));

  const mfPass = "RealEnvMailforgePass99!";
  const webPass = "RealEnvWebPass88!";
  const res = await callSetupHelper(
    {
      op: "config.write_env",
      confirm: true,
      args: {
        mail_host: "mail.staging.pingdart.com",
        mailforge_db: "mailforge_db",
        web_db: "pingmail_web",
        mailforge_user: "mailforge_app",
        web_user: "pingmail_web",
        mailforge_password: mfPass,
        web_password: webPass,
      },
    },
    { socketPath: paths.socketPath, token: VALID_TOKEN, enabled: true }
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  const mfMode = fs.statSync(mfEnv).mode & 0o777;
  const webMode = fs.statSync(webEnv).mode & 0o777;
  assert.equal(mfMode, 0o600);
  assert.equal(webMode, 0o600);

  const auditRaw = fs.readFileSync(paths.auditLogPath, "utf8");
  assert.ok(!auditRaw.includes(mfPass));
  assert.ok(!auditRaw.includes(webPass));
  assert.ok(auditRaw.includes("[REDACTED]"));
});
