import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const DRIVE_ROOT = path.resolve(
  process.env.DRIVE_STORAGE_DIR ??
    path.join(process.cwd(), "data", "drive")
);

function safeJoinDrive(storageKey: string): string {
  const clean = storageKey.replace(/^\/+/, "");
  const resolved = path.resolve(DRIVE_ROOT, clean);
  if (!resolved.startsWith(DRIVE_ROOT + path.sep)) {
    throw new Error("Invalid drive storage key path.");
  }
  return resolved;
}

export async function putDriveObject(
  domainId: string,
  fileId: string,
  version: number,
  bytes: Buffer
): Promise<{ storageKey: string; sha256: string; sizeBytes: number }> {
  const storageKey = `${domainId}/${fileId}/v${version}`;
  const fullPath = safeJoinDrive(storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, bytes);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return { storageKey, sha256, sizeBytes: bytes.length };
}

export async function getDriveObject(storageKey: string): Promise<Buffer> {
  const fullPath = safeJoinDrive(storageKey);
  return fs.readFile(fullPath);
}

export async function deleteDriveObject(storageKey: string): Promise<void> {
  try {
    const fullPath = safeJoinDrive(storageKey);
    await fs.unlink(fullPath);
  } catch {
    // Ignore missing object on delete
  }
}
