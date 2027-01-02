#!/usr/bin/env node
/**
 * PingMail Restricted Setup Helper (Phase P1)
 *
 * Privileged root daemon listening ONLY on a restricted Unix domain socket.
 * - Disabled unless SETUP_HELPER_ENABLED=true and SETUP_HELPER_TOKEN (>= 32 chars).
 * - Authenticates every request with constant-time token comparison.
 * - Executes ONLY allowlisted operations using execFile/spawn (shell: false).
 * - Protects SSH port before any firewall modification.
 * - Never returns or logs root/database passwords or tokens.
 * - Persists setup state for safe resume after interruption.
 */

import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const ALLOWLISTED_PACKAGES = new Set([
  "mysql",
  "redis",
  "clamav",
  "caddy",
  "firewall",
]);

export const ALLOWLISTED_SERVICES = new Set([
  "mysql",
  "mariadb",
  "mysqld",
  "redis-server",
  "redis",
  "clamav-daemon",
  "clamd@scan",
  "caddy",
  "mailforge-engine",
  "pingmail-web",
]);

export const ALLOWLISTED_SERVICE_ACTIONS = new Set([
  "status",
  "start",
  "restart",
  "enable",
]);

export const REQUIRED_MAIL_WEB_PORTS = [80, 443, 25, 465, 587, 143, 993, 110, 995];
export const ALL_INSPECT_PORTS = [22, 80, 443, 25, 465, 587, 143, 993, 110, 995, 3000, 8000];

const IDENTIFIER_RE = /^[a-zA-Z0-9_]{3,48}$/;
const HOST_RE = /^[a-zA-Z0-9.-]{1,128}$/;

export function isHelperEnabled(env = process.env) {
  if (env.SETUP_HELPER_ENABLED !== "true") {
    return { ok: false, reason: "SETUP_HELPER_ENABLED must be 'true'." };
  }
  const token = env.SETUP_HELPER_TOKEN ?? "";
  if (token.length < 32) {
    return { ok: false, reason: "SETUP_HELPER_TOKEN must be at least 32 characters." };
  }
  return { ok: true };
}

export function verifyHelperToken(provided, expected) {
  if (typeof provided !== "string" || !expected || expected.length < 32) {
    return false;
  }
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function sanitizeAuditMetadata(input) {
  const redactedKeys = /password|secret|token|key|pass/i;
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (redactedKeys.test(k)) {
      out[k] = "[REDACTED]";
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = sanitizeAuditMetadata(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function appendAuditLog(auditLogPath, entry) {
  try {
    fs.mkdirSync(path.dirname(auditLogPath), { recursive: true, mode: 0o750 });
    const record = {
      ts: new Date().toISOString(),
      op: entry.op,
      ok: entry.ok,
      message: entry.message,
      args: entry.args ? sanitizeAuditMetadata(entry.args) : {},
    };
    fs.appendFileSync(auditLogPath, JSON.stringify(record) + "\n", { mode: 0o600 });
  } catch {
    // Best-effort audit write
  }
}

export function readSetupState(statePath) {
  try {
    if (fs.existsSync(statePath)) {
      return JSON.parse(fs.readFileSync(statePath, "utf8"));
    }
  } catch {
    // Ignore corrupt state and start fresh
  }
  return {
    steps: {},
    interrupted: false,
    updated_at: null,
  };
}

export function updateSetupState(statePath, stepName, status, detail) {
  const current = readSetupState(statePath);
  const steps =
    current.steps && typeof current.steps === "object"
      ? current.steps
      : {};
  steps[stepName] = {
    status,
    detail: detail ?? null,
    updated_at: new Date().toISOString(),
  };
  const next = {
    ...current,
    steps,
    interrupted: status === "in_progress" || status === "failed",
    updated_at: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o750 });
  const tmpPath = `${statePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, statePath);
  return next;
}

function runCommand(cmd, args, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      proc.kill("SIGTERM");
    }, timeoutMs);
    proc.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() });
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout: "", stderr: err.message });
    });
  });
}

function commandExists(bin) {
  try {
    execFileSync("which", [bin], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function detectPkgManager() {
  if (commandExists("apt-get")) return "apt";
  if (commandExists("dnf")) return "dnf";
  if (commandExists("yum")) return "yum";
  if (commandExists("zypper")) return "zypper";
  return "unknown";
}

export function detectSshPort() {
  try {
    const out = execFileSync("sshd", ["-T"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const m = /^port\s+(\d+)/im.exec(out);
    if (m) {
      const p = Number(m[1]);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) return p;
    }
  } catch {
    // Fallback to /etc/ssh/sshd_config or default 22
  }
  try {
    const cfg = fs.readFileSync("/etc/ssh/sshd_config", "utf8");
    const m = /^\s*Port\s+(\d+)/im.exec(cfg);
    if (m) {
      const p = Number(m[1]);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) return p;
    }
  } catch {
    // Default 22
  }
  return 22;
}

export function buildFirewallPlan(sshPort) {
  const safeSsh = Number.isInteger(sshPort) && sshPort >= 1 && sshPort <= 65535 ? sshPort : 22;
  const set = new Set([safeSsh, ...REQUIRED_MAIL_WEB_PORTS]);
  // Always put SSH port first so firewall enablement cannot lock out SSH
  const orderedPorts = [safeSsh, ...Array.from(set).filter((p) => p !== safeSsh)];
  return { sshPort: safeSsh, orderedPorts };
}

function isServiceActive(name) {
  try {
    execFileSync("systemctl", ["is-active", "--quiet", name], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function inspectPorts() {
  const result = {};
  let ssOut = "";
  try {
    ssOut = execFileSync("ss", ["-tuln"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    ssOut = "";
  }
  for (const p of ALL_INSPECT_PORTS) {
    const re = new RegExp(`:${p}\\b`);
    result[p] = { listening: re.test(ssOut) };
  }
  return result;
}

export async function handleHelperRequest(req, opts) {
  if (!verifyHelperToken(req.token, opts.token)) {
    appendAuditLog(opts.auditLogPath, {
      op: String(req.op ?? "unknown"),
      ok: false,
      message: "Unauthorized helper token",
    });
    return { status: 401, body: { ok: false, error: "UNAUTHORIZED" } };
  }

  const op = typeof req.op === "string" ? req.op : "";
  const args =
    req.args && typeof req.args === "object" && !Array.isArray(req.args)
      ? req.args
      : {};
  const confirm = req.confirm === true;

  switch (op) {
    case "setup.get_state": {
      const state = readSetupState(opts.statePath);
      return { status: 200, body: { ok: true, data: state } };
    }

    case "preflight.inspect": {
      const pkgMgr = detectPkgManager();
      const sshPort = detectSshPort();
      const ports = inspectPorts();
      const services = {
        mysql: commandExists("mysqld") || commandExists("mariadbd"),
        mysql_running: isServiceActive("mysql") || isServiceActive("mariadb") || isServiceActive("mysqld"),
        redis: commandExists("redis-server"),
        redis_running: isServiceActive("redis-server") || isServiceActive("redis"),
        clamav: commandExists("clamd") || commandExists("clamscan"),
        clamav_running: isServiceActive("clamav-daemon") || isServiceActive("clamd@scan"),
        caddy: commandExists("caddy"),
        caddy_running: isServiceActive("caddy"),
        firewall: commandExists("ufw") || commandExists("firewall-cmd"),
        firewall_running: isServiceActive("ufw") || isServiceActive("firewalld"),
      };
      let diskFreeGb = null;
      try {
        const stat = fs.statfsSync("/");
        diskFreeGb = Math.round((Number(stat.bavail) * Number(stat.bsize)) / (1024 * 1024 * 1024));
      } catch {
        diskFreeGb = null;
      }
      const data = {
        os_platform: os.platform(),
        os_arch: os.arch(),
        hostname: os.hostname(),
        pkg_manager: pkgMgr,
        cpu_cores: os.cpus().length,
        total_mem_mb: Math.round(os.totalmem() / 1024 / 1024),
        disk_free_gb: diskFreeGb,
        ssh_port: sshPort,
        ports,
        services,
        setup_state: readSetupState(opts.statePath),
      };
      appendAuditLog(opts.auditLogPath, { op, ok: true, message: "Preflight inspected" });
      return { status: 200, body: { ok: true, data } };
    }

    case "packages.install": {
      if (!confirm) {
        return {
          status: 400,
          body: { ok: false, error: "CONFIRMATION_REQUIRED", message: "Explicit confirm=true is required to install packages." },
        };
      }
      const target = typeof args.target === "string" ? args.target : "";
      if (!ALLOWLISTED_PACKAGES.has(target)) {
        appendAuditLog(opts.auditLogPath, { op, ok: false, message: "Disallowed package target", args: { target } });
        return { status: 400, body: { ok: false, error: "INVALID_TARGET" } };
      }

      updateSetupState(opts.statePath, `install_${target}`, "in_progress");
      if (opts.dryRun) {
        updateSetupState(opts.statePath, `install_${target}`, "completed", "dry-run");
        appendAuditLog(opts.auditLogPath, { op, ok: true, message: `Dry-run installed ${target}`, args: { target } });
        return { status: 200, body: { ok: true, data: { target, installed: true, dry_run: true } } };
      }

      const pkgMgr = detectPkgManager();
      let pkgNames = [];
      if (pkgMgr === "apt") {
        if (target === "mysql") pkgNames = ["mysql-server"];
        if (target === "redis") pkgNames = ["redis-server"];
        if (target === "clamav") pkgNames = ["clamav", "clamav-daemon"];
        if (target === "caddy") pkgNames = ["caddy"];
        if (target === "firewall") pkgNames = ["ufw"];
      } else if (pkgMgr === "dnf" || pkgMgr === "yum") {
        if (target === "mysql") pkgNames = ["mariadb-server", "mariadb"];
        if (target === "redis") pkgNames = ["redis"];
        if (target === "clamav") pkgNames = ["clamav", "clamd"];
        if (target === "caddy") pkgNames = ["caddy"];
        if (target === "firewall") pkgNames = ["firewalld"];
      } else {
        updateSetupState(opts.statePath, `install_${target}`, "failed", "Unsupported package manager");
        return { status: 400, body: { ok: false, error: "UNSUPPORTED_PKG_MGR" } };
      }

      const res =
        pkgMgr === "apt"
          ? await runCommand("apt-get", ["install", "-y", ...pkgNames], 300_000)
          : await runCommand(pkgMgr, ["install", "-y", ...pkgNames], 300_000);

      if (res.code !== 0) {
        updateSetupState(opts.statePath, `install_${target}`, "failed", res.stderr || "Package install failed");
        appendAuditLog(opts.auditLogPath, { op, ok: false, message: `Install ${target} failed`, args: { target } });
        return { status: 500, body: { ok: false, error: "INSTALL_FAILED", message: res.stderr || "Install failed" } };
      }

      updateSetupState(opts.statePath, `install_${target}`, "completed");
      appendAuditLog(opts.auditLogPath, { op, ok: true, message: `Installed ${target}`, args: { target } });
      return { status: 200, body: { ok: true, data: { target, installed: true } } };
    }

    case "firewall.configure_ports": {
      if (!confirm) {
        return {
          status: 400,
          body: { ok: false, error: "CONFIRMATION_REQUIRED", message: "Explicit confirm=true is required to modify firewall rules." },
        };
      }
      const sshPort = detectSshPort();
      const plan = buildFirewallPlan(sshPort);
      updateSetupState(opts.statePath, "firewall", "in_progress");

      if (opts.dryRun) {
        updateSetupState(opts.statePath, "firewall", "completed", "dry-run");
        appendAuditLog(opts.auditLogPath, { op, ok: true, message: "Dry-run firewall configured", args: plan });
        return { status: 200, body: { ok: true, data: { ...plan, dry_run: true } } };
      }

      if (commandExists("ufw")) {
        // Protect SSH port first before enabling UFW
        for (const port of plan.orderedPorts) {
          const r = await runCommand("ufw", ["allow", `${port}/tcp`]);
          if (r.code !== 0) {
            updateSetupState(opts.statePath, "firewall", "failed", r.stderr);
            return { status: 500, body: { ok: false, error: "FIREWALL_ERROR", message: r.stderr } };
          }
        }
        await runCommand("ufw", ["--force", "enable"]);
      } else if (commandExists("firewall-cmd")) {
        await runCommand("systemctl", ["enable", "--now", "firewalld"]);
        for (const port of plan.orderedPorts) {
          await runCommand("firewall-cmd", ["--permanent", `--add-port=${port}/tcp`]);
        }
        await runCommand("firewall-cmd", ["--reload"]);
      } else {
        updateSetupState(opts.statePath, "firewall", "failed", "No ufw or firewalld available");
        return { status: 400, body: { ok: false, error: "NO_FIREWALL_TOOL" } };
      }

      updateSetupState(opts.statePath, "firewall", "completed");
      appendAuditLog(opts.auditLogPath, { op, ok: true, message: "Firewall ports opened with SSH protected", args: plan });
      return { status: 200, body: { ok: true, data: plan } };
    }

    case "mysql.configure_databases": {
      if (!confirm) {
        return {
          status: 400,
          body: { ok: false, error: "CONFIRMATION_REQUIRED", message: "Explicit confirm=true is required to configure databases." },
        };
      }
      const mailforgeDb = typeof args.mailforge_db === "string" ? args.mailforge_db : "mailforge_db";
      const webDb = typeof args.web_db === "string" ? args.web_db : "pingmail_web";
      const mailforgeUser = typeof args.mailforge_user === "string" ? args.mailforge_user : "mailforge_app";
      const webUser = typeof args.web_user === "string" ? args.web_user : "pingmail_web";
      const mailforgePassword = typeof args.mailforge_password === "string" ? args.mailforge_password : "";
      const webPassword = typeof args.web_password === "string" ? args.web_password : "";
      const host = typeof args.mysql_host === "string" ? args.mysql_host : "127.0.0.1";

      for (const id of [mailforgeDb, webDb, mailforgeUser, webUser]) {
        if (!IDENTIFIER_RE.test(id)) {
          return { status: 400, body: { ok: false, error: "INVALID_IDENTIFIER" } };
        }
      }
      if (!HOST_RE.test(host)) {
        return { status: 400, body: { ok: false, error: "INVALID_HOST" } };
      }
      if (mailforgeDb === webDb || mailforgeUser === webUser) {
        return {
          status: 400,
          body: { ok: false, error: "SEPARATION_REQUIRED", message: "MailForge and Next.js must use separate databases and users." },
        };
      }
      if (mailforgePassword.length < 12 || webPassword.length < 12) {
        return { status: 400, body: { ok: false, error: "WEAK_PASSWORD", message: "Database passwords must be at least 12 characters." } };
      }

      updateSetupState(opts.statePath, "mysql_databases", "in_progress");
      if (opts.dryRun) {
        updateSetupState(opts.statePath, "mysql_databases", "completed", "dry-run");
        appendAuditLog(opts.auditLogPath, {
          op,
          ok: true,
          message: "Dry-run configured separate MailForge & Next.js databases",
          args,
        });
        return {
          status: 200,
          body: {
            ok: true,
            data: { mailforge_db: mailforgeDb, web_db: webDb, mailforge_user: mailforgeUser, web_user: webUser, dry_run: true },
          },
        };
      }

      const sql = [
        `CREATE DATABASE IF NOT EXISTS \`${mailforgeDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
        `CREATE DATABASE IF NOT EXISTS \`${webDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
        `CREATE USER IF NOT EXISTS '${mailforgeUser}'@'127.0.0.1' IDENTIFIED BY '${mailforgePassword.replace(/'/g, "''")}';`,
        `CREATE USER IF NOT EXISTS '${webUser}'@'127.0.0.1' IDENTIFIED BY '${webPassword.replace(/'/g, "''")}';`,
        `GRANT ALL PRIVILEGES ON \`${mailforgeDb}\`.* TO '${mailforgeUser}'@'127.0.0.1';`,
        `GRANT ALL PRIVILEGES ON \`${webDb}\`.* TO '${webUser}'@'127.0.0.1';`,
        "FLUSH PRIVILEGES;",
      ].join("\n");

      const mysqlBin = commandExists("mysql") ? "mysql" : "mariadb";
      const res = await new Promise((resolve) => {
        const p = spawn(mysqlBin, ["--protocol=socket", "-u", "root"], {
          shell: false,
          stdio: ["pipe", "ignore", "pipe"],
        });
        let stderr = "";
        p.stderr.on("data", (d) => (stderr += d.toString("utf8")));
        p.on("close", (code) => resolve({ code: code ?? 1, stderr: stderr.trim() }));
        p.stdin.write(sql);
        p.stdin.end();
      });

      if (res.code !== 0) {
        updateSetupState(opts.statePath, "mysql_databases", "failed", "MySQL provisioning failed");
        appendAuditLog(opts.auditLogPath, { op, ok: false, message: "MySQL provisioning failed" });
        return { status: 500, body: { ok: false, error: "MYSQL_PROVISION_FAILED", message: res.stderr } };
      }

      updateSetupState(opts.statePath, "mysql_databases", "completed");
      appendAuditLog(opts.auditLogPath, {
        op,
        ok: true,
        message: "Configured separate MailForge & Next.js databases",
        args,
      });
      return {
        status: 200,
        body: {
          ok: true,
          data: { mailforge_db: mailforgeDb, web_db: webDb, mailforge_user: mailforgeUser, web_user: webUser },
        },
      };
    }

    case "config.write_env": {
      if (!confirm) {
        return {
          status: 400,
          body: { ok: false, error: "CONFIRMATION_REQUIRED", message: "Explicit confirm=true is required to write environment files." },
        };
      }
      const mailHost = typeof args.mail_host === "string" ? args.mail_host.trim() : "";
      const mailforgeDb = typeof args.mailforge_db === "string" ? args.mailforge_db.trim() : "mailforge_db";
      const webDb = typeof args.web_db === "string" ? args.web_db.trim() : "pingmail_web";
      const mailforgeUser = typeof args.mailforge_user === "string" ? args.mailforge_user.trim() : "mailforge_app";
      const webUser = typeof args.web_user === "string" ? args.web_user.trim() : "pingmail_web";
      const mailforgePassword = typeof args.mailforge_password === "string" ? args.mailforge_password : "";
      const webPassword = typeof args.web_password === "string" ? args.web_password : "";
      const mysqlHost = typeof args.mysql_host === "string" ? args.mysql_host.trim() : "127.0.0.1";
      const redisUrl = typeof args.redis_url === "string" ? args.redis_url.trim() : "redis://127.0.0.1:6379/0";

      if (!HOST_RE.test(mailHost) || !HOST_RE.test(mysqlHost)) {
        return { status: 400, body: { ok: false, error: "INVALID_HOST" } };
      }
      for (const id of [mailforgeDb, webDb, mailforgeUser, webUser]) {
        if (!IDENTIFIER_RE.test(id)) {
          return { status: 400, body: { ok: false, error: "INVALID_IDENTIFIER" } };
        }
      }
      if (mailforgePassword.length < 12 || webPassword.length < 12) {
        return { status: 400, body: { ok: false, error: "WEAK_PASSWORD" } };
      }

      updateSetupState(opts.statePath, "config_env", "in_progress");
      if (opts.dryRun) {
        updateSetupState(opts.statePath, "config_env", "completed", "dry-run");
        appendAuditLog(opts.auditLogPath, {
          op,
          ok: true,
          message: "Dry-run wrote MailForge and Web environment files",
          args,
        });
        return {
          status: 200,
          body: { ok: true, data: { mail_host: mailHost, dry_run: true } },
        };
      }

      const mfEnvPath = process.env.MAILFORGE_ENV_PATH ?? "/etc/mailforge/mailforge.env";
      const webEnvPath = process.env.PINGMAIL_WEB_ENV_PATH ?? "/etc/pingmail/web.env";
      const mfEnvContent = [
        `MAIL_HOSTNAME=${mailHost}`,
        `DATABASE_URL=mysql://${encodeURIComponent(mailforgeUser)}:${encodeURIComponent(mailforgePassword)}@${mysqlHost}:3306/${mailforgeDb}`,
        `REDIS_URL=${redisUrl}`,
        "HTTP_HOST=127.0.0.1",
        "HTTP_PORT=8000",
        "",
      ].join("\n");
      const webEnvContent = [
        `MAILFORGE_API_URL=http://127.0.0.1:8000/api/v1`,
        `MYSQL_HOST=${mysqlHost}`,
        `MYSQL_PORT=3306`,
        `MYSQL_DATABASE=${webDb}`,
        `MYSQL_USER=${webUser}`,
        `MYSQL_PASSWORD=${webPassword}`,
        `REDIS_URL=${redisUrl}`,
        "",
      ].join("\n");

      try {
        fs.mkdirSync(path.dirname(mfEnvPath), { recursive: true, mode: 0o750 });
        fs.mkdirSync(path.dirname(webEnvPath), { recursive: true, mode: 0o750 });
        fs.writeFileSync(mfEnvPath, mfEnvContent, { mode: 0o600 });
        fs.writeFileSync(webEnvPath, webEnvContent, { mode: 0o600 });
        // Ensure service user can read 0600 env files when helper runs as root
        if (typeof process.getuid === "function" && process.getuid() === 0) {
          const serviceUser = process.env.PINGMAIL_SERVICE_USER ?? "mailforge";
          try {
            const uid = Number(execFileSync("id", ["-u", serviceUser], { encoding: "utf8" }).trim());
            const gid = Number(execFileSync("id", ["-g", serviceUser], { encoding: "utf8" }).trim());
            if (Number.isInteger(uid) && Number.isInteger(gid)) {
              fs.chownSync(mfEnvPath, uid, gid);
              fs.chownSync(webEnvPath, uid, gid);
            }
          } catch {
            // Service user may not exist in minimal test environments
          }
        }
      } catch (err) {
        updateSetupState(opts.statePath, "config_env", "failed", err.message);
        appendAuditLog(opts.auditLogPath, { op, ok: false, message: "Failed writing environment files" });
        return { status: 500, body: { ok: false, error: "ENV_WRITE_FAILED", message: err.message } };
      }

      updateSetupState(opts.statePath, "config_env", "completed");
      appendAuditLog(opts.auditLogPath, {
        op,
        ok: true,
        message: "Wrote MailForge and Web environment files",
        args,
      });
      return { status: 200, body: { ok: true, data: { mail_host: mailHost, written: true } } };
    }

    case "service.control": {
      const service = typeof args.service === "string" ? args.service : "";
      const action = typeof args.action === "string" ? args.action : "status";
      if (!ALLOWLISTED_SERVICES.has(service) || !ALLOWLISTED_SERVICE_ACTIONS.has(action)) {
        appendAuditLog(opts.auditLogPath, { op, ok: false, message: "Disallowed service or action", args: { service, action } });
        return { status: 400, body: { ok: false, error: "DISALLOWED_SERVICE_OR_ACTION" } };
      }
      if (action !== "status" && !confirm) {
        return { status: 400, body: { ok: false, error: "CONFIRMATION_REQUIRED" } };
      }
      if (service === "mailforge-engine" && action !== "status") {
        const state = readSetupState(opts.statePath);
        const steps = state?.steps ?? {};
        if (steps.firewall?.status !== "completed" || steps.mysql_databases?.status !== "completed" || steps.config_env?.status !== "completed") {
          appendAuditLog(opts.auditLogPath, { op, ok: false, message: "Blocked starting mailforge-engine before firewall, MySQL, and config_env completed", args: { service, action } });
          return {
            status: 409,
            body: {
              ok: false,
              error: "PREREQUISITES_INCOMPLETE",
              message: "Cannot enable/start mailforge-engine until MySQL, firewall, and environment configuration pass.",
            },
          };
        }
      }
      if (opts.dryRun) {
        return { status: 200, body: { ok: true, data: { service, action, dry_run: true } } };
      }
      const cmdArgs = action === "status" ? ["is-active", service] : [action, service];
      const res = await runCommand("systemctl", cmdArgs);
      appendAuditLog(opts.auditLogPath, { op, ok: res.code === 0, message: `systemctl ${action} ${service}`, args: { service, action } });
      return { status: 200, body: { ok: res.code === 0, data: { service, action, active: res.code === 0, output: res.stdout } } };
    }

    default:
      appendAuditLog(opts.auditLogPath, { op: op || "empty", ok: false, message: "Unknown operation rejected" });
      return { status: 400, body: { ok: false, error: "UNKNOWN_OPERATION" } };
  }
}

export function startSetupHelperServer(opts) {
  const gate = isHelperEnabled();
  if (!gate.ok && !opts?.token) {
    throw new Error(`Setup helper disabled: ${gate.reason}`);
  }
  const token = opts?.token ?? process.env.SETUP_HELPER_TOKEN ?? "";
  if (token.length < 32) {
    throw new Error("Setup helper disabled: SETUP_HELPER_TOKEN must be >= 32 chars.");
  }

  const socketPath = opts?.socketPath ?? process.env.SETUP_HELPER_SOCKET ?? "/run/pingmail/setup-helper.sock";
  const statePath = opts?.statePath ?? process.env.SETUP_STATE_PATH ?? "/var/lib/pingmail/setup-state.json";
  const auditLogPath = opts?.auditLogPath ?? process.env.SETUP_HELPER_AUDIT_LOG ?? "/var/log/pingmail/setup-helper-audit.jsonl";

  fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o750 });
  if (fs.existsSync(socketPath)) {
    fs.unlinkSync(socketPath);
  }

  const server = net.createServer((socket) => {
    let buffer = "";
    socket.on("data", async (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.length > 65536) {
        socket.end(JSON.stringify({ ok: false, error: "PAYLOAD_TOO_LARGE" }) + "\n");
        return;
      }
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);

      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        socket.end(JSON.stringify({ ok: false, error: "INVALID_JSON" }) + "\n");
        return;
      }

      const resp = await handleHelperRequest(parsed, {
        token,
        statePath,
        auditLogPath,
        dryRun: opts?.dryRun,
      });
      socket.end(JSON.stringify(resp) + "\n");
    });
  });

  server.listen(socketPath, () => {
    try {
      fs.chmodSync(socketPath, 0o660);
    } catch {
      // Ignore chmod error on non-root test environments
    }
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const gate = isHelperEnabled();
  if (!gate.ok) {
    console.error(`[setup-helper] Refusing to start: ${gate.reason}`);
    process.exit(1);
  }
  const sock = process.env.SETUP_HELPER_SOCKET ?? "/run/pingmail/setup-helper.sock";
  startSetupHelperServer({ socketPath: sock });
  console.log(`[setup-helper] Listening on restricted Unix socket ${sock}`);
}
