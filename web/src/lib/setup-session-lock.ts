import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_TTL_MS = 30 * 60 * 1000;

export function getDefaultSetupLockPath(): string {
  if (process.env.SETUP_SESSION_LOCK_PATH) {
    return process.env.SETUP_SESSION_LOCK_PATH;
  }
  return process.platform === "linux"
    ? "/var/lib/pingmail/setup-session.lock"
    : path.join(os.tmpdir(), "pingmail-setup-session.lock");
}

interface LockRecord {
  session_id: string;
  acquired_at: string;
  updated_at: number;
}

export function acquireOrValidateSetupSession(
  sessionId: string,
  opts?: { lockPath?: string; ttlMs?: number }
): { ok: true } | { ok: false; error: "INVALID_SESSION" | "SETUP_SESSION_CONFLICT" } {
  const cleanId = sessionId.trim();
  if (cleanId.length < 8 || cleanId.length > 128) {
    return { ok: false, error: "INVALID_SESSION" };
  }

  const lockPath = opts?.lockPath ?? getDefaultSetupLockPath();
  const ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
  const now = Date.now();

  try {
    if (fs.existsSync(lockPath)) {
      const existing = JSON.parse(fs.readFileSync(lockPath, "utf8")) as LockRecord;
      const expired = !existing.updated_at || now - existing.updated_at > ttlMs;
      if (!expired && existing.session_id && existing.session_id !== cleanId) {
        return { ok: false, error: "SETUP_SESSION_CONFLICT" };
      }
      const next: LockRecord = {
        session_id: cleanId,
        acquired_at: existing.session_id === cleanId ? existing.acquired_at : new Date(now).toISOString(),
        updated_at: now,
      };
      fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o750 });
      fs.writeFileSync(lockPath, JSON.stringify(next), { mode: 0o600 });
      return { ok: true };
    }
  } catch {
    // Recreate lock if unreadable
  }

  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o750 });
  const fresh: LockRecord = {
    session_id: cleanId,
    acquired_at: new Date(now).toISOString(),
    updated_at: now,
  };
  fs.writeFileSync(lockPath, JSON.stringify(fresh), { mode: 0o600 });
  return { ok: true };
}

export function releaseSetupSession(sessionId: string, opts?: { lockPath?: string }): void {
  const lockPath = opts?.lockPath ?? getDefaultSetupLockPath();
  try {
    if (!fs.existsSync(lockPath)) return;
    const existing = JSON.parse(fs.readFileSync(lockPath, "utf8")) as LockRecord;
    if (existing.session_id === sessionId.trim()) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Best-effort cleanup
  }
}
