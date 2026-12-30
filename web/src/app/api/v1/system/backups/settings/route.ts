import { fail, ok } from "@/lib/api-response";
import { getBackupSettings, saveBackupSettings } from "@/lib/backup-settings";
import { isSameOriginRequest } from "@/lib/csrf";
import { getActivePlanState } from "@/lib/license-guard";
import { requireAdmin } from "@/lib/rbac";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const cfg = getBackupSettings();
  return ok({
    settings: {
      ...cfg,
      s3_secret_key: "",
      has_s3_secret_key: cfg.s3_secret_key.length > 0,
      ftp_password: "",
      has_ftp_password: cfg.ftp_password.length > 0,
      webhook_auth_header: "",
      has_webhook_auth_header: cfg.webhook_auth_header.length > 0,
    },
  });
}

export async function PUT(req: Request) {
  if (!isSameOriginRequest(req)) {
    return fail("CSRF_REJECTED", "Cross-origin request rejected.", 403);
  }
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const plan = await getActivePlanState();
  if (
    !plan.entitlements.backup &&
    (body.auto_backup_enabled === true ||
      body.s3_enabled === true ||
      body.ftp_enabled === true ||
      body.webhook_enabled === true)
  ) {
    return fail(
      "FEATURE_LOCKED",
      "Automated daily schedules and S3 / FTP / API backup targets require Basic or Enterprise plan.",
      403
    );
  }

  const current = getBackupSettings();
  const webhookUrl = typeof body.webhook_url === "string" ? body.webhook_url.trim() : current.webhook_url;
  if (body.webhook_enabled && webhookUrl) {
    try {
      const parsed = new URL(webhookUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return fail("VALIDATION_ERROR", "Webhook URL must use http:// or https://.", 400);
      }
    } catch {
      return fail("VALIDATION_ERROR", "Invalid Webhook API URL.", 400);
    }
  }

  const saved = saveBackupSettings({
    auto_backup_enabled:
      typeof body.auto_backup_enabled === "boolean"
        ? body.auto_backup_enabled
        : current.auto_backup_enabled,
    schedule_time_utc:
      typeof body.schedule_time_utc === "string" && body.schedule_time_utc.trim()
        ? body.schedule_time_utc.trim()
        : current.schedule_time_utc,
    retention_days: Number(body.retention_days ?? current.retention_days) || 30,
    encrypt_backups:
      typeof body.encrypt_backups === "boolean" ? body.encrypt_backups : current.encrypt_backups,
    local_path:
      typeof body.local_path === "string" && body.local_path.trim()
        ? body.local_path.trim()
        : current.local_path,

    s3_enabled: typeof body.s3_enabled === "boolean" ? body.s3_enabled : current.s3_enabled,
    s3_endpoint:
      typeof body.s3_endpoint === "string" ? body.s3_endpoint.trim() : current.s3_endpoint,
    s3_region: typeof body.s3_region === "string" ? body.s3_region.trim() : current.s3_region,
    s3_bucket: typeof body.s3_bucket === "string" ? body.s3_bucket.trim() : current.s3_bucket,
    s3_prefix: typeof body.s3_prefix === "string" ? body.s3_prefix.trim() : current.s3_prefix,
    s3_access_key:
      typeof body.s3_access_key === "string" ? body.s3_access_key.trim() : current.s3_access_key,
    s3_secret_key:
      typeof body.s3_secret_key === "string" && body.s3_secret_key.length > 0
        ? body.s3_secret_key
        : current.s3_secret_key,

    ftp_enabled: typeof body.ftp_enabled === "boolean" ? body.ftp_enabled : current.ftp_enabled,
    ftp_protocol:
      body.ftp_protocol === "ftp" || body.ftp_protocol === "ftps" || body.ftp_protocol === "sftp"
        ? body.ftp_protocol
        : current.ftp_protocol,
    ftp_host: typeof body.ftp_host === "string" ? body.ftp_host.trim() : current.ftp_host,
    ftp_port: Number(body.ftp_port ?? current.ftp_port) || 22,
    ftp_username:
      typeof body.ftp_username === "string" ? body.ftp_username.trim() : current.ftp_username,
    ftp_password:
      typeof body.ftp_password === "string" && body.ftp_password.length > 0
        ? body.ftp_password
        : current.ftp_password,
    ftp_remote_path:
      typeof body.ftp_remote_path === "string"
        ? body.ftp_remote_path.trim()
        : current.ftp_remote_path,

    webhook_enabled:
      typeof body.webhook_enabled === "boolean" ? body.webhook_enabled : current.webhook_enabled,
    webhook_url: webhookUrl,
    webhook_method:
      body.webhook_method === "PUT" || body.webhook_method === "POST"
        ? body.webhook_method
        : current.webhook_method,
    webhook_auth_header:
      typeof body.webhook_auth_header === "string" && body.webhook_auth_header.length > 0
        ? body.webhook_auth_header
        : current.webhook_auth_header,
  });

  return ok({
    saved: true,
    settings: {
      ...saved,
      s3_secret_key: "",
      has_s3_secret_key: saved.s3_secret_key.length > 0,
      ftp_password: "",
      has_ftp_password: saved.ftp_password.length > 0,
      webhook_auth_header: "",
      has_webhook_auth_header: saved.webhook_auth_header.length > 0,
    },
  });
}
