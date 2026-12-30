import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";

export type DkimAlgorithm = "rsa2048" | "ed25519";

export interface GeneratedDkimKey {
  selector: string;
  keyId: string;
  algorithm: DkimAlgorithm;
  publicKeyBase64: string;
  dnsTxtValue: string;
  encryptedPrivateKey: string;
}

export interface DkimKeySummary {
  id: string;
  domain_id: string;
  selector: string;
  key_id: string;
  algorithm: DkimAlgorithm;
  public_key: string;
  dns_txt_value: string;
  is_active: boolean;
  created_at: string;
}

function getMasterKey(): Buffer {
  const raw = process.env.DKIM_MASTER_KEY;
  if (!raw || raw.length < 16) {
    throw new Error("DKIM_MASTER_KEY must be configured (minimum 16 characters).");
  }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function buildKeyAad(domainId: string, selector: string, algorithm: DkimAlgorithm): Uint8Array {
  return Buffer.from(`${domainId}:${selector}:${algorithm}`, "utf8");
}

export function encryptPrivateKey(
  privateKeyPem: string,
  aad: Uint8Array = Buffer.from("default", "utf8")
): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getMasterKey(), iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(privateKeyPem, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptPrivateKey(
  payload: string,
  aad: Uint8Array = Buffer.from("default", "utf8")
): string {
  const [ivB64, tagB64, dataB64] = payload.split(":");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("INVALID_ENCRYPTED_KEY");
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getMasterKey(),
    Buffer.from(ivB64, "base64")
  );
  decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function formatDkimTxtRecord(algorithm: DkimAlgorithm, publicKeyBase64: string): string {
  const k = algorithm === "ed25519" ? "ed25519" : "rsa";
  return `v=DKIM1; k=${k}; p=${publicKeyBase64}`;
}

export function generateDkimSelector(prefix = "pd"): string {
  const d = new Date();
  const datePart = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(
    d.getUTCDate()
  ).padStart(2, "0")}`;
  return `${prefix}${datePart}-${crypto.randomBytes(2).toString("hex")}`;
}

export function generateDkimKeypair(
  algorithm: DkimAlgorithm = "rsa2048",
  selector = generateDkimSelector(),
  domainId = "default"
): GeneratedDkimKey {
  let publicKeyBase64: string;
  let privateKeyPem: string;

  if (algorithm === "ed25519") {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    // RFC 8463: Ed25519 DKIM p= tag uses the raw 32-byte public key (last 32 bytes of SPKI DER).
    const spki = publicKey.export({ type: "spki", format: "der" });
    publicKeyBase64 = spki.subarray(spki.length - 32).toString("base64");
    privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  } else {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const spki = publicKey.export({ type: "spki", format: "der" });
    publicKeyBase64 = spki.toString("base64");
    privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  }

  return {
    selector,
    keyId: `dkim-${crypto.randomUUID().slice(0, 8)}`,
    algorithm,
    publicKeyBase64,
    dnsTxtValue: formatDkimTxtRecord(algorithm, publicKeyBase64),
    encryptedPrivateKey: encryptPrivateKey(
      privateKeyPem,
      buildKeyAad(domainId, selector, algorithm)
    ),
  };
}

export async function listDkimKeys(domainId: string): Promise<DkimKeySummary[]> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, domain_id, selector, key_id, algorithm, public_key, is_active, created_at
     FROM dkim_keys
     WHERE domain_id = ?
     ORDER BY created_at DESC`,
    [domainId]
  );

  return rows.map((row) => {
    const algorithm = (row.algorithm === "ed25519" ? "ed25519" : "rsa2048") as DkimAlgorithm;
    const publicKey = String(row.public_key);
    return {
      id: String(row.id),
      domain_id: String(row.domain_id),
      selector: String(row.selector),
      key_id: String(row.key_id),
      algorithm,
      public_key: publicKey,
      dns_txt_value: formatDkimTxtRecord(algorithm, publicKey),
      is_active: Boolean(row.is_active),
      created_at: new Date(row.created_at).toISOString(),
    };
  });
}

/**
 * Generates or rotates a DKIM key for a domain inside a locked transaction.
 * During rotation, existing active selectors remain active for signing continuity.
 */
export async function createOrRotateDkimKey(params: {
  domainId: string;
  actorId: string;
  algorithm: DkimAlgorithm;
  rotate: boolean;
}): Promise<DkimKeySummary> {
  // Generate keypair before acquiring DB lock; if generation fails, previous active keys are untouched.
  const selector = params.rotate ? generateDkimSelector() : "default";
  const generated = generateDkimKeypair(params.algorithm, selector, params.domainId);

  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[domainRow]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, domain FROM domains WHERE id = ? LIMIT 1 FOR UPDATE",
      [params.domainId]
    );
    if (!domainRow) {
      throw new Error("DOMAIN_NOT_FOUND");
    }

    const [[existingSelector]] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id FROM dkim_keys WHERE domain_id = ? AND selector = ? LIMIT 1",
      [params.domainId, generated.selector]
    );
    const finalSelector = existingSelector ? generateDkimSelector() : generated.selector;

    const id = crypto.randomUUID();
    const privateKeyPath = `/data/dkim/${domainRow.domain}/${finalSelector}.key.enc`;

    await conn.query(
      `INSERT INTO dkim_keys
       (id, domain_id, selector, key_id, algorithm, public_key, private_key_path, encrypted_private_key, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        id,
        params.domainId,
        finalSelector,
        generated.keyId,
        generated.algorithm,
        generated.publicKeyBase64,
        privateKeyPath,
        generated.encryptedPrivateKey,
      ]
    );

    await conn.query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata) VALUES (?, ?, ?, 'dkim_key', ?, ?)",
      [
        crypto.randomUUID(),
        params.actorId,
        params.rotate ? "dkim.key.rotated" : "dkim.key.generated",
        id,
        JSON.stringify({
          domain_id: params.domainId,
          selector: finalSelector,
          algorithm: generated.algorithm,
          key_id: generated.keyId,
        }),
      ]
    );

    await conn.commit();
    return {
      id,
      domain_id: params.domainId,
      selector: finalSelector,
      key_id: generated.keyId,
      algorithm: generated.algorithm,
      public_key: generated.publicKeyBase64,
      dns_txt_value: formatDkimTxtRecord(generated.algorithm, generated.publicKeyBase64),
      is_active: true,
      created_at: new Date().toISOString(),
    };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
