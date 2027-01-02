import os from "node:os";
import { fail, ok } from "@/lib/api-response";
import { isSameOriginRequest } from "@/lib/csrf";
import { mailforgeFetch } from "@/lib/mailforge-client";
import { callSetupHelper, isSetupHelperConfigured } from "@/lib/setup-helper-client";
import { acquireOrValidateSetupSession } from "@/lib/setup-session-lock";

async function isBootstrapCompleted(): Promise<boolean> {
  const res = await mailforgeFetch<Record<string, unknown>>("/system/bootstrap-status", {
    timeoutMs: 2500,
  });
  return res.ok ? Boolean(res.data?.initialized ?? res.data?.setup_completed ?? false) : false;
}

function buildLocalFallbackPreflight() {
  return {
    os_platform: os.platform(),
    os_arch: os.arch(),
    hostname: os.hostname(),
    pkg_manager: "unknown",
    cpu_cores: os.cpus().length,
    total_mem_mb: Math.round(os.totalmem() / 1024 / 1024),
    disk_free_gb: null,
    ssh_port: 22,
    ports: {
      22: { listening: true },
      80: { listening: false },
      443: { listening: false },
      25: { listening: false },
      465: { listening: false },
      587: { listening: false },
      143: { listening: false },
      993: { listening: false },
      110: { listening: false },
      995: { listening: false },
    },
    services: {
      mysql: false,
      mysql_running: false,
      redis: false,
      redis_running: false,
      clamav: false,
      clamav_running: false,
      caddy: false,
      caddy_running: false,
      firewall: false,
      firewall_running: false,
    },
    setup_state: { steps: {}, interrupted: false, updated_at: null },
  };
}

export async function GET() {
  if (await isBootstrapCompleted()) {
    return fail("SETUP_LOCKED", "Setup is complete and permanently locked.", 409);
  }

  const helperCfg = isSetupHelperConfigured();
  const mfHealth = await mailforgeFetch<Record<string, unknown>>("/health", {
    isRoot: true,
    timeoutMs: 2500,
  });

  if (!helperCfg.enabled) {
    return ok({
      helper_enabled: false,
      helper_reason: helperCfg.reason ?? "Helper disabled",
      preflight: buildLocalFallbackPreflight(),
      mailforge_healthy: mfHealth.ok,
    });
  }

  const preflight = await callSetupHelper({ op: "preflight.inspect" });
  if (!preflight.body.ok) {
    return fail(
      preflight.body.error ?? "HELPER_ERROR",
      preflight.body.message ?? "Failed to inspect system preflight via setup helper.",
      preflight.status || 503
    );
  }

  return ok({
    helper_enabled: true,
    preflight: preflight.body.data ?? {},
    mailforge_healthy: mfHealth.ok,
  });
}

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }

  if (await isBootstrapCompleted()) {
    return fail("SETUP_LOCKED", "Setup is complete and permanently locked.", 409);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const sessionId = typeof body.setup_session_id === "string" ? body.setup_session_id : "";
  const lock = acquireOrValidateSetupSession(sessionId);
  if (!lock.ok) {
    return fail(
      lock.error,
      lock.error === "SETUP_SESSION_CONFLICT"
        ? "Another setup session is currently active. Close the other session or wait for its lock to expire."
        : "A valid setup_session_id is required.",
      lock.error === "SETUP_SESSION_CONFLICT" ? 409 : 400
    );
  }

  const action = typeof body.action === "string" ? body.action : "";
  const confirm = body.confirm === true;
  const args =
    body.args && typeof body.args === "object" && !Array.isArray(body.args)
      ? (body.args as Record<string, unknown>)
      : {};

  if (action === "mailforge_health") {
    const health = await mailforgeFetch<Record<string, unknown>>("/health", {
      isRoot: true,
      timeoutMs: 3000,
    });
    return ok({ mailforge_healthy: health.ok, status: health.status });
  }

  const helperCfg = isSetupHelperConfigured();
  if (!helperCfg.enabled) {
    return fail(
      "HELPER_DISABLED",
      "Privileged setup helper is disabled on this environment. Enable SETUP_HELPER_ENABLED=true on Linux VPS.",
      503
    );
  }

  switch (action) {
    case "preflight": {
      const res = await callSetupHelper({ op: "preflight.inspect" });
      return res.body.ok
        ? ok(res.body.data ?? {})
        : fail(res.body.error ?? "PREFLIGHT_FAILED", res.body.message ?? "Preflight failed.", res.status);
    }

    case "install_package": {
      const res = await callSetupHelper({
        op: "packages.install",
        args: { target: args.target },
        confirm,
      });
      return res.body.ok
        ? ok(res.body.data ?? {})
        : fail(res.body.error ?? "INSTALL_FAILED", res.body.message ?? "Package installation failed.", res.status);
    }

    case "configure_firewall": {
      const res = await callSetupHelper({
        op: "firewall.configure_ports",
        confirm,
      });
      return res.body.ok
        ? ok(res.body.data ?? {})
        : fail(res.body.error ?? "FIREWALL_FAILED", res.body.message ?? "Firewall configuration failed.", res.status);
    }

    case "configure_mysql": {
      const res = await callSetupHelper({
        op: "mysql.configure_databases",
        args: {
          mailforge_db: args.mailforge_db,
          web_db: args.web_db,
          mailforge_user: args.mailforge_user,
          web_user: args.web_user,
          mailforge_password: args.mailforge_password,
          web_password: args.web_password,
          mysql_host: args.mysql_host,
        },
        confirm,
      });
      // Never echo credentials back to the browser
      return res.body.ok
        ? ok({
            mailforge_db: res.body.data?.mailforge_db,
            web_db: res.body.data?.web_db,
            mailforge_user: res.body.data?.mailforge_user,
            web_user: res.body.data?.web_user,
            configured: true,
          })
        : fail(res.body.error ?? "MYSQL_FAILED", res.body.message ?? "MySQL setup failed.", res.status);
    }

    case "write_env": {
      const res = await callSetupHelper({
        op: "config.write_env",
        args: {
          mail_host: args.mail_host,
          mailforge_db: args.mailforge_db,
          web_db: args.web_db,
          mailforge_user: args.mailforge_user,
          web_user: args.web_user,
          mailforge_password: args.mailforge_password,
          web_password: args.web_password,
          mysql_host: args.mysql_host,
          redis_url: args.redis_url,
        },
        confirm,
      });
      return res.body.ok
        ? ok({ mail_host: res.body.data?.mail_host, written: true })
        : fail(res.body.error ?? "ENV_WRITE_FAILED", res.body.message ?? "Environment config failed.", res.status);
    }

    case "control_service": {
      const res = await callSetupHelper({
        op: "service.control",
        args: { service: args.service, action: args.action },
        confirm,
      });
      return res.body.ok
        ? ok(res.body.data ?? {})
        : fail(res.body.error ?? "SERVICE_FAILED", res.body.message ?? "Service control failed.", res.status);
    }

    default:
      return fail("UNKNOWN_ACTION", "Unsupported setup action.", 400);
  }
}
