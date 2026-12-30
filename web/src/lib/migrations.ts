import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";
import { getActiveDbDriver, getDbConfig } from "./db.ts";
import { getSqliteDb, translateMysqlDdlToSqlite } from "./sqlite-adapter.ts";

export interface MigrationFile {
  version: string;
  filename: string;
  sql: string;
  checksum: string;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

const LOCK_NAME = "pingdart_migrations";

export function computeChecksum(sql: string): string {
  return crypto.createHash("sha256").update(sql, "utf8").digest("hex");
}

export function assertForwardOnly(sql: string, filename: string): void {
  const stripped = sql
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  if (/\bDROP\s+(TABLE|DATABASE|SCHEMA)\b/i.test(stripped)) {
    throw new Error(
      `Destructive DROP statement rejected in forward-only migration: ${filename}`
    );
  }
}

export async function loadMigrationFiles(dir: string): Promise<MigrationFile[]> {
  const entries = await fs.readdir(dir);
  const sqlFiles = entries.filter((f) => f.endsWith(".sql")).sort();
  const migrations: MigrationFile[] = [];

  for (const filename of sqlFiles) {
    const sql = await fs.readFile(path.join(dir, filename), "utf8");
    assertForwardOnly(sql, filename);
    const version = filename.replace(/\.sql$/, "");
    migrations.push({
      version,
      filename,
      sql,
      checksum: computeChecksum(sql),
    });
  }

  return migrations;
}

/**
 * Executes forward-only SQL migrations under a crash-safe MySQL advisory lock,
 * or falls back to SQLite when MySQL is unavailable.
 */
async function runSqliteMigrations(migrationsDir: string): Promise<MigrationResult> {
  const files = await loadMigrationFiles(migrationsDir);
  const db = getSqliteDb();
  const applied: string[] = [];
  const skipped: string[] = [];

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT NOT NULL PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const hasStatus = () => {
    const cols = db.prepare("PRAGMA table_info(schema_migrations)").all() as { name: string }[];
    return cols.some((c) => c.name === "status");
  };

  let hasStatusCol = hasStatus();
  const existingRows = db
    .prepare(
      hasStatusCol
        ? "SELECT version, checksum, status FROM schema_migrations"
        : "SELECT version, checksum, 'applied' AS status FROM schema_migrations"
    )
    .all() as { version: string; checksum: string; status: string }[];

  const existing = new Map<string, { checksum: string; status: string }>();
  for (const row of existingRows) {
    if (row.status === "pending" || row.status === "failed") {
      throw new Error(
        `Interrupted or failed migration detected (${row.version}: ${row.status}). Manual inspection required.`
      );
    }
    existing.set(String(row.version), {
      checksum: String(row.checksum),
      status: String(row.status),
    });
  }

  for (const m of files) {
    const record = existing.get(m.version);
    if (record) {
      if (record.checksum !== m.checksum) {
        throw new Error(
          `Migration checksum mismatch for ${m.version}: expected ${record.checksum}, got ${m.checksum}`
        );
      }
      skipped.push(m.version);
      continue;
    }

    if (hasStatusCol) {
      db.prepare(
        "INSERT INTO schema_migrations (version, checksum, status) VALUES (?, ?, 'pending')"
      ).run(m.version, m.checksum);
    }

    const statements = translateMysqlDdlToSqlite(m.sql);
    try {
      db.exec("BEGIN IMMEDIATE");
      for (const stmt of statements) {
        db.exec(stmt);
      }
      db.exec("COMMIT");

      if (!hasStatusCol) {
        hasStatusCol = hasStatus();
      }

      if (hasStatusCol) {
        db.prepare(
          `INSERT INTO schema_migrations (version, checksum, status)
           VALUES (?, ?, 'applied')
           ON CONFLICT(version) DO UPDATE SET status = 'applied', checksum = excluded.checksum`
        ).run(m.version, m.checksum);
      } else {
        db.prepare("INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)").run(
          m.version,
          m.checksum
        );
      }

      applied.push(m.version);
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore if not in transaction
      }
      if (hasStatusCol) {
        db.prepare("UPDATE schema_migrations SET status = 'failed' WHERE version = ?").run(
          m.version
        );
      }
      throw err;
    }
  }

  return { applied, skipped };
}

export async function runMigrations(
  migrationsDir = path.resolve(process.cwd(), "../db/migrations")
): Promise<MigrationResult> {
  const driver = await getActiveDbDriver(true);
  if (driver === "sqlite") {
    return runSqliteMigrations(migrationsDir);
  }

  const files = await loadMigrationFiles(migrationsDir);
  const conn = await mysql.createConnection({
    ...getDbConfig(),
    multipleStatements: true,
    charset: "utf8mb4",
  });

  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    const [lockRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT GET_LOCK(?, 30) AS acquired",
      [LOCK_NAME]
    );
    if (lockRows[0]?.acquired !== 1) {
      throw new Error("Could not acquire MySQL migration advisory lock");
    }

    await conn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(64) NOT NULL PRIMARY KEY,
        checksum VARCHAR(64) NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [colRows] = await conn.query<mysql.RowDataPacket[]>(
      "SHOW COLUMNS FROM schema_migrations LIKE 'status'"
    );
    let hasStatusCol = colRows.length > 0;

    const [existingRows] = await conn.query<mysql.RowDataPacket[]>(
      hasStatusCol
        ? "SELECT version, checksum, status FROM schema_migrations"
        : "SELECT version, checksum, 'applied' AS status FROM schema_migrations"
    );

    const existing = new Map<string, { checksum: string; status: string }>();
    for (const row of existingRows) {
      if (row.status === "pending" || row.status === "failed") {
        throw new Error(
          `Interrupted or failed migration detected (${row.version}: ${row.status}). Manual inspection required.`
        );
      }
      existing.set(String(row.version), {
        checksum: String(row.checksum),
        status: String(row.status),
      });
    }

    for (const m of files) {
      const record = existing.get(m.version);
      if (record) {
        if (record.checksum !== m.checksum) {
          throw new Error(
            `Migration checksum mismatch for ${m.version}: expected ${record.checksum}, got ${m.checksum}`
          );
        }
        skipped.push(m.version);
        continue;
      }

      if (hasStatusCol) {
        await conn.query(
          "INSERT INTO schema_migrations (version, checksum, status) VALUES (?, ?, 'pending')",
          [m.version, m.checksum]
        );
      }

      try {
        await conn.query(m.sql);

        // Re-check whether this migration itself added the `status` column (e.g. 0002).
        if (!hasStatusCol) {
          const [recheck] = await conn.query<mysql.RowDataPacket[]>(
            "SHOW COLUMNS FROM schema_migrations LIKE 'status'"
          );
          hasStatusCol = recheck.length > 0;
        }

        if (hasStatusCol) {
          await conn.query(
            `INSERT INTO schema_migrations (version, checksum, status)
             VALUES (?, ?, 'applied')
             ON DUPLICATE KEY UPDATE status = 'applied', checksum = VALUES(checksum)`,
            [m.version, m.checksum]
          );
        } else {
          await conn.query(
            "INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)",
            [m.version, m.checksum]
          );
        }

        applied.push(m.version);
      } catch (err) {
        if (hasStatusCol) {
          await conn.query(
            "UPDATE schema_migrations SET status = 'failed' WHERE version = ?",
            [m.version]
          );
        }
        throw err;
      }
    }

    return { applied, skipped };
  } finally {
    await conn.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]).catch(() => {});
    await conn.end().catch(() => {});
  }
}
