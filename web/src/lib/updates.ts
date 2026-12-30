import crypto from "node:crypto";

export interface UpdateManifest {
  version: string;
  min_compatible_version: string;
  min_migration: string;
  max_migration: string;
  images: Record<string, string>;
  signature_b64: string;
}

const SHA256_DIGEST_RE = /^[^@\s]+@sha256:[a-f0-9]{64}$/;

export function canonicalManifestPayload(manifest: Omit<UpdateManifest, "signature_b64">): string {
  const sortedImages = Object.keys(manifest.images)
    .sort()
    .reduce<Record<string, string>>((acc, key) => {
      acc[key] = manifest.images[key];
      return acc;
    }, {});

  return JSON.stringify({
    version: manifest.version,
    min_compatible_version: manifest.min_compatible_version,
    min_migration: manifest.min_migration,
    max_migration: manifest.max_migration,
    images: sortedImages,
  });
}

/**
 * Verifies an Ed25519-signed update manifest and ensures all images are pinned by sha256 digest.
 */
export function verifyUpdateManifest(
  manifest: UpdateManifest,
  publicKeyPem: string
): { valid: boolean; reason?: string } {
  if (!manifest.version || !manifest.signature_b64) {
    return { valid: false, reason: "Missing version or signature." };
  }

  const imageEntries = Object.entries(manifest.images ?? {});
  if (imageEntries.length === 0) {
    return { valid: false, reason: "Manifest contains no image digests." };
  }

  for (const [service, ref] of imageEntries) {
    if (!SHA256_DIGEST_RE.test(ref)) {
      return {
        valid: false,
        reason: `Image for '${service}' is not pinned by immutable sha256 digest.`,
      };
    }
  }

  const { signature_b64, ...unsigned } = manifest;
  const payload = Buffer.from(canonicalManifestPayload(unsigned), "utf8");

  try {
    const ok = crypto.verify(
      null,
      payload,
      publicKeyPem,
      Buffer.from(signature_b64, "base64")
    );
    return ok ? { valid: true } : { valid: false, reason: "Invalid manifest signature." };
  } catch {
    return { valid: false, reason: "Signature verification error." };
  }
}

export function isMigrationCompatible(
  currentMigration: string,
  minMigration: string,
  maxMigration: string
): boolean {
  if (!currentMigration) return false;
  return currentMigration >= minMigration && currentMigration <= maxMigration;
}
