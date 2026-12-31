import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { fail, ok } from "@/lib/api-response";
import { hashPassword } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { generateDkimKeypair } from "@/lib/dkim";
import { runMigrations } from "@/lib/migrations";
import { getSetupStatus } from "@/lib/setup-status";

export async function GET() {
  const status = await getSetupStatus();
  const envHostname = (process.env.MAIL_HOSTNAME ?? "").trim().toLowerCase();
  const envEmail = (process.env.ACME_EMAIL ?? "").trim().toLowerCase();
  const envTz = (process.env.TZ ?? "UTC").trim() || "UTC";
  return ok({
    setup_completed: status.completed,
    db_ready: status.dbReady,
    database_engine: status.driver,
    ...(!status.completed
      ? {
          default_mail_hostname:
            envHostname && envHostname !== "mail.example.com" ? envHostname : "",
          default_admin_email:
            envEmail && !envEmail.endsWith("@example.com") ? envEmail : "",
          default_timezone: envTz,
        }
      : {}),
  });
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const email = typeof body.admin_email === "string" ? body.admin_email.trim().toLowerCase() : "";
  const displayName =
    typeof body.admin_display_name === "string" ? body.admin_display_name.trim() : "Administrator";
  const password = typeof body.admin_password === "string" ? body.admin_password : "";
  const mailHostname =
    typeof body.mail_hostname === "string" ? body.mail_hostname.trim().toLowerCase() : "";
  const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "UTC";

  if (!email || !email.includes("@")) {
    return fail("VALIDATION_ERROR", "Valid admin_email is required.", 400, [
      { field: "admin_email", reason: "Must be a valid email address." },
    ]);
  }
  if (password.length < 12) {
    return fail("VALIDATION_ERROR", "Password must be at least 12 characters.", 400, [
      { field: "admin_password", reason: "Minimum length is 12 characters." },
    ]);
  }
  if (!mailHostname || !mailHostname.includes(".")) {
    return fail("VALIDATION_ERROR", "Valid mail_hostname is required.", 400, [
      { field: "mail_hostname", reason: "Must be a valid FQDN (e.g. mail.company.com)." },
    ]);
  }

  const preCheck = await getSetupStatus();
  if (preCheck.completed) {
    return fail("SETUP_LOCKED", "Installation has already been completed and is locked.", 409);
  }

  try {
    await runMigrations();

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [existingSettings] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT setting_value FROM server_settings WHERE setting_key = 'setup_completed' FOR UPDATE"
      );
      if (existingSettings[0]?.setting_value === "true") {
        await conn.rollback();
        return fail("SETUP_LOCKED", "Installation has already been completed and is locked.", 409);
      }

      const [adminCount] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) AS cnt FROM users"
      );
      if (Number(adminCount[0]?.cnt ?? 0) > 0) {
        await conn.rollback();
        return fail("SETUP_LOCKED", "An administrator account already exists.", 409);
      }

      const roleId = crypto.randomUUID();
      await conn.query(
        "INSERT INTO roles (id, name) VALUES (?, 'admin') ON DUPLICATE KEY UPDATE name = 'admin'",
        [roleId]
      );
      const [roleRows] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT id FROM roles WHERE name = 'admin' LIMIT 1"
      );
      const resolvedRoleId = String(roleRows[0].id);

      const userId = crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      await conn.query(
        "INSERT INTO users (id, email, display_name, password_hash, status) VALUES (?, ?, ?, ?, 'active')",
        [userId, email, displayName, passwordHash]
      );
      await conn.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [
        userId,
        resolvedRoleId,
      ]);

      await conn.query(
        `INSERT INTO server_settings (setting_key, setting_value) VALUES
         ('setup_completed', 'true'),
         ('mail_hostname', ?),
         ('timezone', ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [mailHostname, timezone]
      );

      const primaryDomain =
        (typeof body.primary_domain === "string" ? body.primary_domain.trim().toLowerCase() : "") ||
        (mailHostname.startsWith("mail.") ? mailHostname.slice(5) : email.split("@")[1] || mailHostname);

      let dkimRecord: { selector: string; dns_txt_value: string } | null = null;
      const [existingDom] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT id FROM domains WHERE LOWER(domain) = LOWER(?) LIMIT 1",
        [primaryDomain]
      );
      if (existingDom.length === 0 && primaryDomain.includes(".")) {
        const domainId = crypto.randomUUID();
        await conn.query(
          "INSERT INTO domains (id, domain, status, dns_status, is_default, receiving_enabled) VALUES (?, ?, 'pending_dns', 'not_verified', TRUE, TRUE)",
          [domainId, primaryDomain]
        );
        if ((process.env.DKIM_MASTER_KEY ?? "").length >= 16) {
          try {
            const generated = generateDkimKeypair("ed25519", undefined, domainId);
            await conn.query(
              `INSERT INTO dkim_keys (id, domain_id, selector, key_id, algorithm, public_key, private_key_path, is_active)
               VALUES (?, ?, ?, ?, ?, ?, ?, TRUE)`,
              [
                crypto.randomUUID(),
                domainId,
                generated.selector,
                generated.keyId,
                generated.algorithm,
                generated.publicKeyBase64,
                generated.encryptedPrivateKey,
              ]
            );
            dkimRecord = {
              selector: generated.selector,
              dns_txt_value: generated.dnsTxtValue,
            };
          } catch {
            // DKIM generation is optional if master key is unavailable
          }
        }
      }

      await conn.query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id) VALUES (?, ?, 'system.setup.completed', 'user', ?)",
        [crypto.randomUUID(), userId, userId]
      );

      await conn.commit();

      return ok(
        {
          setup_completed: true,
          admin_email: email,
          mail_hostname: mailHostname,
          primary_domain: primaryDomain,
          dkim_record: dkimRecord,
        },
        201
      );
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Setup failed";
    return fail("SETUP_FAILED", message, 500);
  }
}
