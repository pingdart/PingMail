import crypto from "node:crypto";

export interface BackupManifest {
  backup_id: string;
  created_at: string;
  rpo_target: string;
  rto_target: string;
  components: {
    mysql: string;
    mail_data: string;
    attachments: string;
    dkim: string;
    configuration: string;
    license_state: string;
  };
  manifest_sha256: string;
}

export function createBackupManifest(backupId: string, createdAt = new Date().toISOString()): BackupManifest {
  const components = {
    mysql: "mysql/dump.sql.enc",
    mail_data: "mail-data/blobs.tar.enc",
    attachments: "attachments/files.tar.enc",
    dkim: "dkim/keys.tar.enc",
    configuration: "configuration/env.enc",
    license_state: "license-state/license.json.enc",
  };
  const digest = crypto
    .createHash("sha256")
    .update(JSON.stringify({ backup_id: backupId, created_at: createdAt, components }), "utf8")
    .digest("hex");

  return {
    backup_id: backupId,
    created_at: createdAt,
    rpo_target: "15m",
    rto_target: "30m",
    components,
    manifest_sha256: digest,
  };
}

/**
 * Prevents silent loss of newly received emails by blocking snapshot restoration
 * when the server has accepted mail newer than the backup snapshot.
 */
export function canSafelyRestoreSnapshot(
  snapshotCreatedAtIso: string,
  latestAcceptedMailAtIso: string | null,
  explicitAdminOverride = false
): { allowed: boolean; reason?: string } {
  if (!latestAcceptedMailAtIso || explicitAdminOverride) {
    return { allowed: true };
  }
  const snapMs = Date.parse(snapshotCreatedAtIso);
  const mailMs = Date.parse(latestAcceptedMailAtIso);
  if (!Number.isNaN(snapMs) && !Number.isNaN(mailMs) && mailMs > snapMs) {
    return {
      allowed: false,
      reason:
        "Server has accepted new emails after this snapshot. Confirm explicit override or reconcile mail first.",
    };
  }
  return { allowed: true };
}
