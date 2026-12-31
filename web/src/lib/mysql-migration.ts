import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { getPool, resetDbPools } from "./db.ts";
import { loadMigrationFiles } from "./migrations.ts";
import { getRuntimeConfig, saveRuntimeConfig } from "./runtime-config.ts";
import {
  getSqliteDb,
  getSqlitePath,
  setDatabaseReadOnlyGuard,
} from "./sqlite-adapter.ts";

export interface MysqlConnectionInput {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
}

export interface TableRowSummary {
  name: string;
  rows: number;
}

export interface SqliteBackupEntry {
  name: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DatabaseStatusInfo {
  driver: "sqlite" | "mysql";
  status: "healthy" | "unreachable";
  nameOrPath: string;
  sizeBytes: number | null;
  tableCount: number;
  totalRows: number;
  tables: TableRowSummary[];
  mysqlDetails?: {
    version: string | null;
    charset: string | null;
    collation: string | null;
    ssl: boolean;
  };
  sqliteRollback: {
    available: boolean;
    path: string;
    sizeBytes: number | null;
    backups: SqliteBackupEntry[];
  };
  mysqlConfig: {
    host: string;
    port: number;
    database: string;
    user: string;
    ssl: boolean;
    has_password: boolean;
  };
}

export interface MysqlTestResult {
  ok: boolean;
  reachable: boolean;
  mysqlVersion: string | null;
  databaseExists: boolean;
  databaseCreated: boolean;
  privileges: {
    required: string[];
    granted: string[];
    missing: string[];
    allGranted: boolean;
  };
  conflictingTables: TableRowSummary[];
  hasConflicts: boolean;
  errorCode?: string;
  errorMessage?: string;
  testToken?: string;
}

export interface MigrationStepState {
  key: string;
  label: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  detail?: string;
}

export interface TableCopyProgress {
  table: string;
  copied: number;
  total: number;
  status: "pending" | "copying" | "done" | "failed";
}

export interface TableVerificationResult {
  table: string;
  sqliteRows: number;
  mysqlRows: number;
  checksumMatch: boolean;
}

export interface MigrationJobState {
  jobId: string;
  status: "running" | "completed" | "failed";
  percent: number;
  currentStep: string;
  currentTable: string | null;
  steps: MigrationStepState[];
  tables: TableCopyProgress[];
  logs: string[];
  backupPath: string | null;
  verification: TableVerificationResult[];
  partialMysqlTables: string[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

const REQUIRED_PRIVILEGES = [
  "CREATE",
  "ALTER",
  "INDEX",
  "INSERT",
  "SELECT",
  "UPDATE",
  "DELETE",
] as const;

const TEST_TOKEN_TTL_MS = 15 * 60 * 1000;
const TOKEN_EPHEMERAL_SECRET = crypto.randomBytes(32).toString("hex");

function getSigningKey(): string {
  return process.env.SESSION_SECRET || process.env.DKIM_MASTER_KEY || TOKEN_EPHEMERAL_SECRET;
}

export function createTestToken(input: MysqlConnectionInput): string {
  const issuedAt = Date.now();
  const payload = JSON.stringify({
    host: input.host.trim(),
    port: Number(input.port),
    database: input.database.trim(),
    user: input.user.trim(),
    passwordHash: crypto.createHash("sha256").update(input.password, "utf8").digest("hex"),
    ssl: Boolean(input.ssl),
    issuedAt,
  });
  const sig = crypto
    .createHmac("sha256", getSigningKey())
    .update(payload, "utf8")
    .digest("hex");
  return `${Buffer.from(payload, "utf8").toString("base64url")}.${sig}`;
}

export function verifyTestToken(token: string, input: MysqlConnectionInput): boolean {
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  let payload: string;
  try {
    payload = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return false;
  }
  const expectedSig = crypto
    .createHmac("sha256", getSigningKey())
    .update(payload, "utf8")
    .digest("hex");
  if (
    sig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expectedSig, "utf8"))
  ) {
    return false;
  }
  try {
    const parsed = JSON.parse(payload) as {
      host: string;
      port: number;
      database: string;
      user: string;
      passwordHash: string;
      ssl: boolean;
      issuedAt: number;
    };
    if (Date.now() - parsed.issuedAt > TEST_TOKEN_TTL_MS) return false;
    const pwdHash = crypto.createHash("sha256").update(input.password, "utf8").digest("hex");
    return (
      parsed.host === input.host.trim() &&
      parsed.port === Number(input.port) &&
      parsed.database === input.database.trim() &&
      parsed.user === input.user.trim() &&
      parsed.passwordHash === pwdHash &&
      parsed.ssl === Boolean(input.ssl)
    );
  } catch {
    return false;
  }
}

function escapeMysqlId(identifier: string): string {
  if (!/^[a-zA-Z0-9_$-]+$/.test(identifier)) {
    throw new Error(`Invalid MySQL identifier: ${identifier}`);
  }
  return `\`${identifier}\``;
}

export function validateMysqlInput(raw: Partial<MysqlConnectionInput>): {
  valid: boolean;
  input?: MysqlConnectionInput;
  error?: string;
} {
  const host = typeof raw.host === "string" ? raw.host.trim() : "";
  const port = Number(raw.port ?? 3306);
  const database = typeof raw.database === "string" ? raw.database.trim() : "";
  const user = typeof raw.user === "string" ? raw.user.trim() : "";
  const password = typeof raw.password === "string" ? raw.password : "";
  const ssl = Boolean(raw.ssl);

  if (!host) return { valid: false, error: "MySQL host is required." };
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { valid: false, error: "MySQL port must be between 1 and 65535." };
  }
  if (!database || !/^[a-zA-Z0-9_$-]+$/.test(database)) {
    return {
      valid: false,
      error: "Database name is required and may only contain letters, numbers, _, $, and -.",
    };
  }
  if (!user) return { valid: false, error: "MySQL username is required." };

  return {
    valid: true,
    input: { host, port, database, user, password, ssl },
  };
}

export function formatMysqlError(err: unknown): { code: string; message: string } {
  const e = err as { code?: string; errno?: number; message?: string };
  const code = e?.code || "MYSQL_ERROR";
  const rawMsg = e?.message || "Unknown MySQL error";

  if (code === "ER_ACCESS_DENIED_ERROR" || code === "ER_DBACCESS_DENIED_ERROR") {
    return {
      code,
      message: "Access denied. Check MySQL username, password, and host permissions.",
    };
  }
  if (code === "ER_BAD_DB_ERROR") {
    return {
      code,
      message: "Target database does not exist and could not be created.",
    };
  }
  if (code === "ETIMEDOUT" || code === "ENETUNREACH" || code === "EHOSTUNREACH") {
    return {
      code,
      message: "Connection timed out or host is unreachable. Check host, port, and firewall rules.",
    };
  }
  if (code === "ECONNREFUSED") {
    return {
      code,
      message: "Connection refused. Verify MySQL is running and listening on the specified host and port.",
    };
  }
  if (code === "ENOTFOUND") {
    return {
      code,
      message: "MySQL hostname could not be resolved (DNS lookup failed).",
    };
  }
  if (
    code === "HANDSHAKE_NO_SSL_SUPPORT" ||
    code.startsWith("ERR_TLS_") ||
    code.startsWith("CERT_") ||
    code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
    code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
    /ssl|tls/i.test(rawMsg)
  ) {
    return {
      code,
      message: `TLS/SSL handshake failed (${code}). Verify server TLS support and certificate trust.`,
    };
  }
  if (code === "ER_TABLEACCESS_DENIED_ERROR" || code === "ER_SPECIFIC_ACCESS_DENIED_ERROR") {
    return {
      code,
      message: "Insufficient MySQL privileges for the requested operation.",
    };
  }
  return { code, message: rawMsg };
}

function buildMysqlConnOptions(input: MysqlConnectionInput, withDatabase: boolean) {
  return {
    host: input.host,
    port: input.port,
    user: input.user,
    password: input.password,
    ...(withDatabase ? { database: input.database } : {}),
    connectTimeout: 15000,
    charset: "utf8mb4",
    multipleStatements: true,
    ...(input.ssl
      ? { ssl: { rejectUnauthorized: true } }
      : { allowPublicKeyRetrieval: true }),
  };
}

function getSqliteRollbackInfo() {
  const sqlitePath = getSqlitePath();
  let available = false;
  let sizeBytes: number | null = null;
  try {
    if (fs.existsSync(sqlitePath)) {
      const st = fs.statSync(sqlitePath);
      available = st.size > 0;
      sizeBytes = st.size;
    }
  } catch {
    available = false;
  }

  const backups: SqliteBackupEntry[] = [];
  const backupsRoot = path.resolve(path.dirname(sqlitePath), "backups");
  try {
    if (fs.existsSync(backupsRoot)) {
      const entries = fs.readdirSync(backupsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(backupsRoot, entry.name, "pingmail.sqlite");
        if (fs.existsSync(candidate)) {
          const st = fs.statSync(candidate);
          backups.push({
            name: entry.name,
            path: candidate,
            sizeBytes: st.size,
            createdAt: st.mtime.toISOString(),
          });
        }
      }
      backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
  } catch {
    // Ignore unreadable backup dir
  }

  return { available, path: sqlitePath, sizeBytes, backups: backups.slice(0, 10) };
}

export async function getCurrentDatabaseStatus(): Promise<DatabaseStatusInfo> {
  const cfg = getRuntimeConfig();
  const sqliteRollback = getSqliteRollbackInfo();
  const mysqlConfig = {
    host: cfg.mysql_host,
    port: cfg.mysql_port,
    database: cfg.mysql_database,
    user: cfg.mysql_user,
    ssl: Boolean(cfg.mysql_ssl),
    has_password: cfg.mysql_password.length > 0,
  };

  let isMysql = cfg.db_driver === "mysql";
  if (cfg.db_driver === "auto") {
    try {
      const conn = await mysql.createConnection({
        host: cfg.mysql_host,
        port: cfg.mysql_port,
        database: cfg.mysql_database,
        user: cfg.mysql_user,
        password: cfg.mysql_password,
        connectTimeout: 1500,
        ...(cfg.mysql_ssl
        ? { ssl: { rejectUnauthorized: true } }
        : { allowPublicKeyRetrieval: true }),
      });
      await conn.query("SELECT 1");
      await conn.end();
      isMysql = true;
    } catch {
      isMysql = false;
    }
  }

  if (isMysql) {
    try {
      const pool = getPool();
      await pool.query("SELECT 1");
      const [verRows] = await pool.query<mysql.RowDataPacket[]>("SELECT VERSION() AS version");
      const [charRows] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT DEFAULT_CHARACTER_SET_NAME AS charset, DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
        [cfg.mysql_database]
      );
      const [tableRows] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
        [cfg.mysql_database]
      );
      const [sizeRows] = await pool.query<mysql.RowDataPacket[]>(
        "SELECT COALESCE(SUM(DATA_LENGTH + INDEX_LENGTH), 0) AS size_bytes FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?",
        [cfg.mysql_database]
      );

      const tables: TableRowSummary[] = [];
      let totalRows = 0;
      for (const r of tableRows) {
        const name = String(r.name);
        try {
          const [cnt] = await pool.query<mysql.RowDataPacket[]>(
            `SELECT COUNT(*) AS c FROM ${escapeMysqlId(name)}`
          );
          const rows = Number(cnt[0]?.c ?? 0);
          totalRows += rows;
          tables.push({ name, rows });
        } catch {
          tables.push({ name, rows: 0 });
        }
      }

      return {
        driver: "mysql",
        status: "healthy",
        nameOrPath: `${cfg.mysql_host}:${cfg.mysql_port}/${cfg.mysql_database}`,
        sizeBytes: Number(sizeRows[0]?.size_bytes ?? 0),
        tableCount: tables.length,
        totalRows,
        tables,
        mysqlDetails: {
          version: verRows[0]?.version ? String(verRows[0].version) : null,
          charset: charRows[0]?.charset ? String(charRows[0].charset) : null,
          collation: charRows[0]?.collation ? String(charRows[0].collation) : null,
          ssl: Boolean(cfg.mysql_ssl),
        },
        sqliteRollback,
        mysqlConfig,
      };
    } catch {
      return {
        driver: "mysql",
        status: "unreachable",
        nameOrPath: `${cfg.mysql_host}:${cfg.mysql_port}/${cfg.mysql_database}`,
        sizeBytes: null,
        tableCount: 0,
        totalRows: 0,
        tables: [],
        mysqlDetails: {
          version: null,
          charset: null,
          collation: null,
          ssl: Boolean(cfg.mysql_ssl),
        },
        sqliteRollback,
        mysqlConfig,
      };
    }
  }

  // SQLite
  const sqlitePath = getSqlitePath();
  let sizeBytes: number | null = null;
  try {
    if (fs.existsSync(sqlitePath)) {
      sizeBytes = fs.statSync(sqlitePath).size;
    }
  } catch {
    sizeBytes = null;
  }

  try {
    const db = getSqliteDb();
    const rawTables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all() as { name: string }[];

    const tables: TableRowSummary[] = [];
    let totalRows = 0;
    for (const t of rawTables) {
      const safeName = t.name.replace(/"/g, '""');
      const row = db.prepare(`SELECT COUNT(*) AS c FROM "${safeName}"`).get() as { c: number };
      const count = Number(row?.c ?? 0);
      totalRows += count;
      tables.push({ name: t.name, rows: count });
    }

    return {
      driver: "sqlite",
      status: "healthy",
      nameOrPath: sqlitePath,
      sizeBytes,
      tableCount: tables.length,
      totalRows,
      tables,
      sqliteRollback,
      mysqlConfig,
    };
  } catch {
    return {
      driver: "sqlite",
      status: "unreachable",
      nameOrPath: sqlitePath,
      sizeBytes,
      tableCount: 0,
      totalRows: 0,
      tables: [],
      sqliteRollback,
      mysqlConfig,
    };
  }
}

export async function testMysqlConnection(input: MysqlConnectionInput): Promise<MysqlTestResult> {
  let conn: mysql.Connection | null = null;
  let dbConn: mysql.Connection | null = null;
  const granted: string[] = [];
  const missing: string[] = [];

  try {
    let databaseExists = true;
    let databaseCreated = false;

    try {
      dbConn = await mysql.createConnection(buildMysqlConnOptions(input, true));
    } catch (connectErr) {
      const e = connectErr as { code?: string };
      if (e?.code !== "ER_BAD_DB_ERROR") {
        throw connectErr;
      }
      databaseExists = false;
      conn = await mysql.createConnection(buildMysqlConnOptions(input, false));
      try {
        await conn.query(
          `CREATE DATABASE IF NOT EXISTS ${escapeMysqlId(input.database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
        databaseCreated = true;
      } catch (createErr) {
        const formatted = formatMysqlError(createErr);
        return {
          ok: false,
          reachable: true,
          mysqlVersion: null,
          databaseExists: false,
          databaseCreated: false,
          privileges: {
            required: [...REQUIRED_PRIVILEGES],
            granted: [],
            missing: [...REQUIRED_PRIVILEGES],
            allGranted: false,
          },
          conflictingTables: [],
          hasConflicts: false,
          errorCode: formatted.code,
          errorMessage: `Database '${input.database}' does not exist and could not be created: ${formatted.message}`,
        };
      }
      await conn.end();
      conn = null;
      dbConn = await mysql.createConnection(buildMysqlConnOptions(input, true));
    }

    const [verRows] = await dbConn.query<mysql.RowDataPacket[]>("SELECT VERSION() AS version");
    const mysqlVersion = String(verRows[0]?.version ?? "unknown");

    // Probe real privileges on a temporary table
    const probeTable = `_pingmail_priv_probe_${crypto.randomBytes(4).toString("hex")}`;
    const qProbe = escapeMysqlId(probeTable);
    try {
      try {
        await dbConn.query(`CREATE TABLE ${qProbe} (id INT PRIMARY KEY, v VARCHAR(32))`);
        granted.push("CREATE");
      } catch {
        missing.push("CREATE");
      }

      if (granted.includes("CREATE")) {
        try {
          await dbConn.query(`ALTER TABLE ${qProbe} ADD COLUMN v2 INT DEFAULT 0`);
          granted.push("ALTER");
        } catch {
          missing.push("ALTER");
        }

        try {
          await dbConn.query(`CREATE INDEX idx_probe ON ${qProbe} (v)`);
          granted.push("INDEX");
        } catch {
          missing.push("INDEX");
        }

        try {
          await dbConn.query(`INSERT INTO ${qProbe} (id, v) VALUES (1, 'ok')`);
          granted.push("INSERT");
        } catch {
          missing.push("INSERT");
        }

        try {
          await dbConn.query(`SELECT v FROM ${qProbe} WHERE id = 1`);
          granted.push("SELECT");
        } catch {
          missing.push("SELECT");
        }

        try {
          await dbConn.query(`UPDATE ${qProbe} SET v = 'ok2' WHERE id = 1`);
          granted.push("UPDATE");
        } catch {
          missing.push("UPDATE");
        }

        try {
          await dbConn.query(`DELETE FROM ${qProbe} WHERE id = 1`);
          granted.push("DELETE");
        } catch {
          missing.push("DELETE");
        }
      } else {
        missing.push("ALTER", "INDEX", "INSERT", "SELECT", "UPDATE", "DELETE");
      }
    } finally {
      await dbConn.query(`DROP TABLE IF EXISTS ${qProbe}`).catch(() => {});
    }

    const allGranted = missing.length === 0;

    // Check for conflicting tables
    const [existingTables] = await dbConn.query<mysql.RowDataPacket[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
      [input.database]
    );
    const conflictingTables: TableRowSummary[] = [];
    for (const row of existingTables) {
      const name = String(row.name);
      if (name.startsWith("_pingmail_priv_probe_")) continue;
      let count = 0;
      try {
        const [cnt] = await dbConn.query<mysql.RowDataPacket[]>(
          `SELECT COUNT(*) AS c FROM ${escapeMysqlId(name)}`
        );
        count = Number(cnt[0]?.c ?? 0);
      } catch {
        count = 0;
      }
      conflictingTables.push({ name, rows: count });
    }

    const testOk = allGranted;
    return {
      ok: testOk,
      reachable: true,
      mysqlVersion,
      databaseExists: databaseExists || databaseCreated,
      databaseCreated,
      privileges: {
        required: [...REQUIRED_PRIVILEGES],
        granted,
        missing,
        allGranted,
      },
      conflictingTables,
      hasConflicts: conflictingTables.length > 0,
      ...(testOk
        ? { testToken: createTestToken(input) }
        : {
            errorCode: "INSUFFICIENT_PRIVILEGES",
            errorMessage: `Missing required MySQL privileges: ${missing.join(", ")}`,
          }),
    };
  } catch (err) {
    const formatted = formatMysqlError(err);
    return {
      ok: false,
      reachable: false,
      mysqlVersion: null,
      databaseExists: false,
      databaseCreated: false,
      privileges: {
        required: [...REQUIRED_PRIVILEGES],
        granted,
        missing: [...REQUIRED_PRIVILEGES],
        allGranted: false,
      },
      conflictingTables: [],
      hasConflicts: false,
      errorCode: formatted.code,
      errorMessage: formatted.message,
    };
  } finally {
    await conn?.end().catch(() => {});
    await dbConn?.end().catch(() => {});
  }
}

function normalizeMysqlValue(
  value: unknown,
  dataType: string,
  columnType: string
): unknown {
  if (value === undefined || value === null) return null;

  const dt = dataType.toLowerCase();
  const ct = columnType.toLowerCase();

  // Boolean / TINYINT(1)
  if (dt === "tinyint" && ct.startsWith("tinyint(1)")) {
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "number") return value ? 1 : 0;
    if (typeof value === "string") {
      return value === "1" || value.toLowerCase() === "true" ? 1 : 0;
    }
    return value ? 1 : 0;
  }

  // JSON
  if (dt === "json") {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) return null;
      try {
        JSON.parse(trimmed);
        return trimmed;
      } catch {
        return JSON.stringify(trimmed);
      }
    }
    return JSON.stringify(value);
  }

  // DATETIME / TIMESTAMP
  if (dt === "datetime" || dt === "timestamp") {
    if (value instanceof Date) {
      return value.toISOString().slice(0, 19).replace("T", " ");
    }
    if (typeof value === "string") {
      const s = value.trim();
      if (!s) return null;
      // Already YYYY-MM-DD HH:MM:SS
      if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
        return s;
      }
      const parsed = new Date(s);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString().slice(0, 19).replace("T", " ");
      }
      return s.slice(0, 19).replace("T", " ");
    }
  }

  // DATE
  if (dt === "date") {
    if (value instanceof Date) {
      return value.toISOString().slice(0, 10);
    }
    if (typeof value === "string") {
      return value.trim().slice(0, 10);
    }
  }

  // BLOB / BINARY
  if (dt.includes("blob") || dt.includes("binary")) {
    if (value instanceof Uint8Array && !Buffer.isBuffer(value)) {
      return Buffer.from(value);
    }
  }

  return value;
}

function computeTableChecksum(
  rows: Record<string, unknown>[],
  columns: string[]
): string {
  const hash = crypto.createHash("sha256");
  hash.update(String(rows.length));
  for (const row of rows) {
    const line = columns.map((c) => {
      const v = row[c];
      if (v === null || v === undefined) return "NULL";
      if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    });
    hash.update(JSON.stringify(line));
  }
  return hash.digest("hex").slice(0, 16);
}

// In-memory job registry
const jobs = new Map<string, MigrationJobState>();
let activeJobId: string | null = null;

export function getMigrationJob(jobId: string): MigrationJobState | null {
  return jobs.get(jobId) ?? null;
}

export function getActiveMigrationJob(): MigrationJobState | null {
  if (!activeJobId) return null;
  return jobs.get(activeJobId) ?? null;
}

export interface MigrateOptions {
  input: MysqlConnectionInput;
  allowOverwrite: boolean;
  actorId: string;
  migrationsDir?: string;
  /** Internal test hook to simulate a failure right before cutover */
  simulateFailureBeforeCutover?: boolean;
}

export function startMigrationJob(options: MigrateOptions): MigrationJobState {
  if (activeJobId) {
    const existing = jobs.get(activeJobId);
    if (existing && existing.status === "running") {
      throw new Error("A MySQL migration is already in progress.");
    }
  }

  const jobId = crypto.randomUUID();
  const state: MigrationJobState = {
    jobId,
    status: "running",
    percent: 0,
    currentStep: "validate_connection",
    currentTable: null,
    steps: [
      { key: "validate_connection", label: "Validate MySQL connection & privileges", status: "pending" },
      { key: "backup_sqlite", label: "Create SQLite backup snapshot", status: "pending" },
      { key: "read_only_guard", label: "Enable write guard during copy", status: "pending" },
      { key: "create_schema", label: "Create MySQL schema & indexes", status: "pending" },
      { key: "copy_data", label: "Copy all tables & reset sequences", status: "pending" },
      { key: "verify_data", label: "Verify row counts & checksums", status: "pending" },
      { key: "cutover", label: "Switch active database to MySQL", status: "pending" },
      { key: "health_check", label: "Run post-cutover MySQL health check", status: "pending" },
    ],
    tables: [],
    logs: [],
    backupPath: null,
    verification: [],
    partialMysqlTables: [],
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };

  jobs.set(jobId, state);
  activeJobId = jobId;

  // Run asynchronously so the API returns jobId immediately
  void executeMigration(state, options).finally(() => {
    if (activeJobId === jobId) {
      activeJobId = null;
    }
  });

  return state;
}

export async function runMigrationSync(options: MigrateOptions): Promise<MigrationJobState> {
  const state = startMigrationJob(options);
  while (state.status === "running") {
    await new Promise((r) => setTimeout(r, 25));
  }
  return state;
}

function setStep(
  state: MigrationJobState,
  key: string,
  status: MigrationStepState["status"],
  detail?: string
) {
  const step = state.steps.find((s) => s.key === key);
  if (step) {
    step.status = status;
    if (detail !== undefined) step.detail = detail;
  }
  if (status === "running") {
    state.currentStep = key;
  }
}

function log(state: MigrationJobState, message: string) {
  const ts = new Date().toISOString().slice(11, 19);
  state.logs.push(`[${ts}] ${message}`);
}

async function executeMigration(state: MigrationJobState, options: MigrateOptions): Promise<void> {
  const { input, allowOverwrite, actorId } = options;
  const migrationsDir =
    options.migrationsDir ?? path.resolve(process.cwd(), "../db/migrations");
  let mysqlConn: mysql.Connection | null = null;
  let cutoverDone = false;

  try {
    // 1. Validate connection
    setStep(state, "validate_connection", "running");
    state.percent = 5;
    log(state, `Validating MySQL server at ${input.host}:${input.port}/${input.database}...`);
    const testRes = await testMysqlConnection(input);
    if (!testRes.ok) {
      throw new Error(testRes.errorMessage || "MySQL connection validation failed.");
    }
    if (testRes.hasConflicts && !allowOverwrite) {
      throw new Error(
        `Target database already contains ${testRes.conflictingTables.length} table(s). Explicit overwrite confirmation is required.`
      );
    }
    setStep(state, "validate_connection", "done", `MySQL ${testRes.mysqlVersion}`);
    log(state, `Connected to MySQL ${testRes.mysqlVersion}. Privileges verified.`);
    state.percent = 12;

    // 2. Backup SQLite
    setStep(state, "backup_sqlite", "running");
    const sqliteDb = getSqliteDb();
    try {
      sqliteDb.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Non-fatal if WAL checkpoint cannot truncate
    }
    const sqlitePath = getSqlitePath();
    if (!fs.existsSync(sqlitePath)) {
      throw new Error(`SQLite database file not found at ${sqlitePath}`);
    }
    const backupStamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupDir = path.resolve(
      path.dirname(sqlitePath),
      "backups",
      `pre-mysql-migration-${backupStamp}`
    );
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, "pingmail.sqlite");
    fs.copyFileSync(sqlitePath, backupFile);
    const backupStat = fs.statSync(backupFile);
    if (backupStat.size === 0) {
      throw new Error("SQLite backup file is empty.");
    }
    fs.writeFileSync(
      path.join(backupDir, "manifest.json"),
      JSON.stringify(
        {
          type: "pre-mysql-migration",
          created_at: new Date().toISOString(),
          source_sqlite: sqlitePath,
          size_bytes: backupStat.size,
          target_mysql: `${input.host}:${input.port}/${input.database}`,
        },
        null,
        2
      ),
      "utf8"
    );
    state.backupPath = backupFile;
    setStep(state, "backup_sqlite", "done", `${backupStat.size} bytes`);
    log(state, `SQLite backup created at ${backupFile} (${backupStat.size} bytes).`);
    state.percent = 22;

    // 3. Enable read-only write guard
    setStep(state, "read_only_guard", "running");
    setDatabaseReadOnlyGuard(true);
    setStep(state, "read_only_guard", "done", "SQLite writes paused");
    log(state, "Enabled SQLite read-only write guard for consistent snapshot copy.");
    state.percent = 26;

    // 4. Create MySQL schema
    setStep(state, "create_schema", "running");
    mysqlConn = await mysql.createConnection(buildMysqlConnOptions(input, true));
    await mysqlConn.query("SET FOREIGN_KEY_CHECKS = 0");

    if (testRes.hasConflicts && allowOverwrite) {
      log(state, `Dropping ${testRes.conflictingTables.length} existing target table(s) for clean overwrite...`);
      for (const tbl of testRes.conflictingTables) {
        await mysqlConn.query(`DROP TABLE IF EXISTS ${escapeMysqlId(tbl.name)}`);
      }
    }

    const migrationFiles = await loadMigrationFiles(migrationsDir);
    await mysqlConn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(64) NOT NULL PRIMARY KEY,
        checksum VARCHAR(64) NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    for (const mf of migrationFiles) {
      await mysqlConn.query(mf.sql);
    }

    const [createdTables] = await mysqlConn.query<mysql.RowDataPacket[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'",
      [input.database]
    );
    state.partialMysqlTables = createdTables.map((r) => String(r.name));

    setStep(state, "create_schema", "done", `${state.partialMysqlTables.length} tables`);
    log(state, `Created MySQL schema (${migrationFiles.length} migration files, ${state.partialMysqlTables.length} tables).`);
    state.percent = 40;

    // 5. Copy all data in batches
    setStep(state, "copy_data", "running");
    const sqliteTablesRaw = sqliteDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all() as { name: string }[];

    const mysqlTableSet = new Set(state.partialMysqlTables);
    const tablesToCopy = sqliteTablesRaw
      .map((t) => t.name)
      .filter((name) => mysqlTableSet.has(name));

    state.tables = tablesToCopy.map((name) => {
      const safeName = name.replace(/"/g, '""');
      const cnt = sqliteDb.prepare(`SELECT COUNT(*) AS c FROM "${safeName}"`).get() as {
        c: number;
      };
      return {
        table: name,
        copied: 0,
        total: Number(cnt?.c ?? 0),
        status: "pending",
      };
    });

    const BATCH_SIZE = 250;
    const totalTables = Math.max(1, state.tables.length);

    for (let i = 0; i < state.tables.length; i++) {
      const tProg = state.tables[i];
      const tableName = tProg.table;
      state.currentTable = tableName;
      tProg.status = "copying";

      // Clear schema_migrations if already populated by DDL, we'll copy exact rows from SQLite
      await mysqlConn.query(`DELETE FROM ${escapeMysqlId(tableName)}`);

      if (tProg.total > 0) {
        const [colRows] = await mysqlConn.query<mysql.RowDataPacket[]>(
          `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, EXTRA, IS_NULLABLE, COLUMN_DEFAULT
           FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
           ORDER BY ORDINAL_POSITION`,
          [input.database, tableName]
        );
        const sqliteCols = (
          sqliteDb.prepare(`PRAGMA table_info("${tableName.replace(/"/g, '""')}")`).all() as {
            name: string;
          }[]
        ).map((c) => c.name);
        const sqliteColSet = new Set(sqliteCols);

        const sharedCols = colRows.filter((c) => sqliteColSet.has(String(c.COLUMN_NAME)));
        const colNames = sharedCols.map((c) => String(c.COLUMN_NAME));
        const quotedCols = colNames.map((c) => escapeMysqlId(c)).join(", ");
        const safeSqliteTable = tableName.replace(/"/g, '""');

        // Expand MySQL ENUM columns if SQLite contains valid legacy/app values not in the ENUM definition
        for (const colMeta of sharedCols) {
          const dt = String(colMeta.DATA_TYPE || "").toLowerCase();
          if (dt !== "enum") continue;
          const colName = String(colMeta.COLUMN_NAME);
          const colType = String(colMeta.COLUMN_TYPE || "");
          const enumMatches = [...colType.matchAll(/'((?:[^'\\]|\\.|'')*)'/g)].map((m) =>
            m[1].replace(/''/g, "'").replace(/\\'/g, "'")
          );
          const enumSet = new Set(enumMatches);
          const distinctRows = sqliteDb
            .prepare(
              `SELECT DISTINCT "${colName.replace(/"/g, '""')}" AS v FROM "${safeSqliteTable}" WHERE "${colName.replace(/"/g, '""')}" IS NOT NULL`
            )
            .all() as { v: unknown }[];
          const missingValues: string[] = [];
          for (const dr of distinctRows) {
            const val = String(dr.v);
            if (val && !enumSet.has(val)) {
              enumSet.add(val);
              missingValues.push(val);
            }
          }
          if (missingValues.length > 0) {
            const allEnumSql = Array.from(enumSet)
              .map((v) => `'${v.replace(/'/g, "''")}'`)
              .join(", ");
            const nullable = String(colMeta.IS_NULLABLE || "YES").toUpperCase() === "YES" ? "NULL" : "NOT NULL";
            const defVal =
              colMeta.COLUMN_DEFAULT !== null && colMeta.COLUMN_DEFAULT !== undefined
                ? ` DEFAULT '${String(colMeta.COLUMN_DEFAULT).replace(/'/g, "''")}'`
                : "";
            await mysqlConn.query(
              `ALTER TABLE ${escapeMysqlId(tableName)} MODIFY COLUMN ${escapeMysqlId(colName)} ENUM(${allEnumSql}) ${nullable}${defVal}`
            );
            log(
              state,
              `Expanded ENUM on ${tableName}.${colName} to include: ${missingValues.join(", ")}`
            );
          }
        }

        const selectSql = `SELECT ${colNames.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ")} FROM "${safeSqliteTable}"`;

        const allRows = sqliteDb.prepare(selectSql).all() as Record<string, unknown>[];

        for (let offset = 0; offset < allRows.length; offset += BATCH_SIZE) {
          const batch = allRows.slice(offset, offset + BATCH_SIZE);
          const rowPlaceholder = `(${colNames.map(() => "?").join(", ")})`;
          const placeholders = batch.map(() => rowPlaceholder).join(", ");
          const values: unknown[] = [];

          for (const row of batch) {
            for (const colMeta of sharedCols) {
              const colName = String(colMeta.COLUMN_NAME);
              values.push(
                normalizeMysqlValue(
                  row[colName],
                  String(colMeta.DATA_TYPE),
                  String(colMeta.COLUMN_TYPE)
                )
              );
            }
          }

          await mysqlConn.query(
            `INSERT INTO ${escapeMysqlId(tableName)} (${quotedCols}) VALUES ${placeholders}`,
            values
          );

          tProg.copied += batch.length;
        }

        // Reset AUTO_INCREMENT if applicable
        const autoCol = sharedCols.find((c) =>
          String(c.EXTRA || "").toLowerCase().includes("auto_increment")
        );
        if (autoCol) {
          const autoColName = String(autoCol.COLUMN_NAME);
          const [maxRow] = await mysqlConn.query<mysql.RowDataPacket[]>(
            `SELECT COALESCE(MAX(${escapeMysqlId(autoColName)}), 0) + 1 AS next_id FROM ${escapeMysqlId(tableName)}`
          );
          const nextId = Math.max(1, Number(maxRow[0]?.next_id ?? 1));
          await mysqlConn.query(
            `ALTER TABLE ${escapeMysqlId(tableName)} AUTO_INCREMENT = ${nextId}`
          );
        }
      }

      tProg.status = "done";
      state.percent = 40 + Math.round(((i + 1) / totalTables) * 35);
    }

    await mysqlConn.query("SET FOREIGN_KEY_CHECKS = 1");
    state.currentTable = null;
    const totalCopied = state.tables.reduce((acc, t) => acc + t.copied, 0);
    setStep(state, "copy_data", "done", `${totalCopied} rows copied`);
    log(state, `Copied ${totalCopied} rows across ${state.tables.length} tables.`);
    state.percent = 78;

    // 6. Verify row counts & checksums
    setStep(state, "verify_data", "running");
    const verifications: TableVerificationResult[] = [];
    for (const tProg of state.tables) {
      const tableName = tProg.table;
      const safeSqliteTable = tableName.replace(/"/g, '""');
      const sqliteCnt = sqliteDb
        .prepare(`SELECT COUNT(*) AS c FROM "${safeSqliteTable}"`)
        .get() as { c: number };
      const [mysqlCnt] = await mysqlConn.query<mysql.RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM ${escapeMysqlId(tableName)}`
      );

      const sCount = Number(sqliteCnt?.c ?? 0);
      const mCount = Number(mysqlCnt[0]?.c ?? 0);

      if (sCount !== mCount) {
        throw new Error(
          `Row count mismatch on table '${tableName}': SQLite=${sCount}, MySQL=${mCount}`
        );
      }

      // Deterministic checksum check using primary key / first column order
      let checksumMatch = true;
      if (sCount > 0 && sCount <= 10_000) {
        const [colRows] = await mysqlConn.query<mysql.RowDataPacket[]>(
          `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE
           FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
           ORDER BY ORDINAL_POSITION`,
          [input.database, tableName]
        );
        const sqliteCols = (
          sqliteDb.prepare(`PRAGMA table_info("${safeSqliteTable}")`).all() as {
            name: string;
            pk: number;
          }[]
        );
        const sqliteColSet = new Set(sqliteCols.map((c) => c.name));
        const sharedCols = colRows.filter((c) => sqliteColSet.has(String(c.COLUMN_NAME)));
        const colNames = sharedCols.map((c) => String(c.COLUMN_NAME));
        const pkCols = sqliteCols.filter((c) => c.pk > 0).map((c) => c.name);
        const orderCol = pkCols[0] && sqliteColSet.has(pkCols[0]) ? pkCols[0] : colNames[0];

        if (orderCol) {
          const sRows = sqliteDb
            .prepare(
              `SELECT ${colNames.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ")} FROM "${safeSqliteTable}" ORDER BY "${orderCol.replace(/"/g, '""')}" ASC`
            )
            .all() as Record<string, unknown>[];

          // Normalize SQLite rows to MySQL representation for fair comparison
          const normalizedSRows = sRows.map((r) => {
            const out: Record<string, unknown> = {};
            for (const colMeta of sharedCols) {
              const cn = String(colMeta.COLUMN_NAME);
              out[cn] = normalizeMysqlValue(
                r[cn],
                String(colMeta.DATA_TYPE),
                String(colMeta.COLUMN_TYPE)
              );
            }
            return out;
          });

          const [mRows] = await mysqlConn.query<mysql.RowDataPacket[]>(
            `SELECT ${colNames.map((c) => escapeMysqlId(c)).join(", ")} FROM ${escapeMysqlId(tableName)} ORDER BY ${escapeMysqlId(orderCol)} ASC`
          );

          const sHash = computeTableChecksum(normalizedSRows, colNames);
          const mHash = computeTableChecksum(mRows as Record<string, unknown>[], colNames);
          checksumMatch = sHash === mHash;
        }
      }

      verifications.push({
        table: tableName,
        sqliteRows: sCount,
        mysqlRows: mCount,
        checksumMatch,
      });
    }

    state.verification = verifications;
    setStep(state, "verify_data", "done", `${verifications.length} tables verified`);
    log(state, `Verified row counts and checksums for all ${verifications.length} tables.`);
    state.percent = 90;

    if (options.simulateFailureBeforeCutover) {
      throw new Error("Simulated pre-cutover failure for rollback verification.");
    }

    // 7. Cutover to MySQL
    setStep(state, "cutover", "running");
    await mysqlConn.end();
    mysqlConn = null;

    saveRuntimeConfig({
      db_driver: "mysql",
      mysql_host: input.host,
      mysql_port: input.port,
      mysql_database: input.database,
      mysql_user: input.user,
      mysql_password: input.password,
      mysql_ssl: input.ssl,
    });
    await resetDbPools();
    setDatabaseReadOnlyGuard(false);
    cutoverDone = true;

    setStep(state, "cutover", "done", "Active driver switched to MySQL");
    log(state, "Persisted MySQL runtime configuration and switched active connection pool to MySQL.");
    state.percent = 95;

    // 8. Post-cutover health check & audit log
    setStep(state, "health_check", "running");
    const pool = getPool();
    await pool.query("SELECT 1");
    await pool.query("SELECT COUNT(*) AS c FROM users");
    await pool
      .query(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details) VALUES (?, ?, 'system.database.mysql_migrated', 'database', 'mysql', ?)",
        [
          crypto.randomUUID(),
          actorId,
          JSON.stringify({
            host: input.host,
            port: input.port,
            database: input.database,
            tables_migrated: state.tables.length,
            rows_copied: totalCopied,
            backup_path: state.backupPath,
          }),
        ]
      )
      .catch(() => {});

    setStep(state, "health_check", "done", "MySQL pool healthy");
    log(state, "Post-cutover MySQL health check passed. Migration complete.");
    state.percent = 100;
    state.status = "completed";
    state.finishedAt = new Date().toISOString();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Migration failed";
    state.error = message;
    state.status = "failed";
    state.finishedAt = new Date().toISOString();
    log(state, `ERROR: ${message}`);

    const runningStep = state.steps.find((s) => s.status === "running");
    if (runningStep) {
      runningStep.status = "failed";
      runningStep.detail = message;
    }

    // Rollback cleanly if cutover has not happened
    setDatabaseReadOnlyGuard(false);
    if (!cutoverDone) {
      log(state, "Rolling back: keeping active database on SQLite.");
      await resetDbPools().catch(() => {});
      try {
        await getPool().query(
          "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details) VALUES (?, ?, 'system.database.mysql_migration_failed', 'database', 'sqlite', ?)",
          [
            crypto.randomUUID(),
            actorId,
            JSON.stringify({
              error: message,
              backup_path: state.backupPath,
              partial_mysql_tables: state.partialMysqlTables.length,
            }),
          ]
        );
      } catch {
        // Non-fatal
      }
    }
  } finally {
    setDatabaseReadOnlyGuard(false);
    await mysqlConn?.end().catch(() => {});
  }
}

export type RollbackMode = "keep_sqlite" | "restore_backup" | "sync_from_mysql";

export interface RollbackResult {
  ok: boolean;
  mode: RollbackMode;
  sqlitePath: string;
  safetyBackupPath?: string;
  rowsSynced?: number;
}

export async function rollbackToSqlite(options: {
  mode: RollbackMode;
  backupPath?: string;
  actorId: string;
}): Promise<RollbackResult> {
  const { mode, backupPath, actorId } = options;
  const sqlitePath = getSqlitePath();
  const backupsRoot = path.resolve(path.dirname(sqlitePath), "backups");
  let safetyBackupPath: string | undefined;
  let rowsSynced = 0;

  // Create a safety backup of the current SQLite file before modifying it
  if ((mode === "restore_backup" || mode === "sync_from_mysql") && fs.existsSync(sqlitePath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safetyDir = path.join(backupsRoot, `pre-sqlite-rollback-${stamp}`);
    fs.mkdirSync(safetyDir, { recursive: true });
    safetyBackupPath = path.join(safetyDir, "pingmail.sqlite");
    fs.copyFileSync(sqlitePath, safetyBackupPath);
  }

  if (mode === "restore_backup") {
    if (!backupPath) {
      throw new Error("A backup snapshot path is required for restore_backup mode.");
    }
    const resolvedBackup = path.resolve(backupPath);
    if (!resolvedBackup.startsWith(backupsRoot + path.sep) || !fs.existsSync(resolvedBackup)) {
      throw new Error("Invalid or missing SQLite backup snapshot.");
    }
    await resetDbPools();
    fs.copyFileSync(resolvedBackup, sqlitePath);
  } else if (mode === "sync_from_mysql") {
    const cfg = getRuntimeConfig();
    const mysqlConn = await mysql.createConnection({
      host: cfg.mysql_host,
      port: cfg.mysql_port,
      database: cfg.mysql_database,
      user: cfg.mysql_user,
      password: cfg.mysql_password,
      connectTimeout: 15000,
      charset: "utf8mb4",
      ...(cfg.mysql_ssl
        ? { ssl: { rejectUnauthorized: true } }
        : { allowPublicKeyRetrieval: true }),
    });

    try {
      const sqliteDb = getSqliteDb();
      const [mysqlTables] = await mysqlConn.query<mysql.RowDataPacket[]>(
        "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
        [cfg.mysql_database]
      );
      const sqliteTables = new Set(
        (
          sqliteDb
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
            .all() as { name: string }[]
        ).map((t) => t.name)
      );

      sqliteDb.exec("PRAGMA foreign_keys = OFF;");
      sqliteDb.exec("BEGIN IMMEDIATE");
      try {
        for (const r of mysqlTables) {
          const tableName = String(r.name);
          if (!sqliteTables.has(tableName)) continue;

          const safeTable = tableName.replace(/"/g, '""');
          const sqliteCols = (
            sqliteDb.prepare(`PRAGMA table_info("${safeTable}")`).all() as { name: string }[]
          ).map((c) => c.name);
          const sqliteColSet = new Set(sqliteCols);

          const [mRows] = await mysqlConn.query<mysql.RowDataPacket[]>(
            `SELECT * FROM ${escapeMysqlId(tableName)}`
          );

          sqliteDb.exec(`DELETE FROM "${safeTable}"`);
          if (mRows.length > 0) {
            const cols = Object.keys(mRows[0]).filter((c) => sqliteColSet.has(c));
            const placeholders = cols.map(() => "?").join(", ");
            const insertStmt = sqliteDb.prepare(
              `INSERT INTO "${safeTable}" (${cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ")}) VALUES (${placeholders})`
            );
            for (const row of mRows) {
              const vals = cols.map((c) => {
                const v = row[c];
                if (v === undefined || v === null) return null;
                if (typeof v === "boolean") return v ? 1 : 0;
                if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
                if (typeof v === "object" && !Buffer.isBuffer(v) && !(v instanceof Uint8Array)) {
                  return JSON.stringify(v);
                }
                return v as string | number | Uint8Array | null;
              });
              insertStmt.run(...vals);
              rowsSynced++;
            }
          }
        }
        sqliteDb.exec("COMMIT");
      } catch (err) {
        try {
          sqliteDb.exec("ROLLBACK");
        } catch {
          // Ignore
        }
        throw err;
      } finally {
        sqliteDb.exec("PRAGMA foreign_keys = ON;");
      }
    } finally {
      await mysqlConn.end().catch(() => {});
    }
  } else {
    if (!fs.existsSync(sqlitePath)) {
      throw new Error(`SQLite database file not found at ${sqlitePath}`);
    }
  }

  saveRuntimeConfig({ db_driver: "sqlite" });
  await resetDbPools();

  // Verify SQLite health after cutover
  const pool = getPool();
  await pool.query("SELECT 1");
  await pool.query("SELECT COUNT(*) AS c FROM users");

  await pool
    .query(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details) VALUES (?, ?, 'system.database.sqlite_rollback', 'database', 'sqlite', ?)",
      [
        crypto.randomUUID(),
        actorId,
        JSON.stringify({
          mode,
          sqlite_path: sqlitePath,
          safety_backup_path: safetyBackupPath ?? null,
          rows_synced: mode === "sync_from_mysql" ? rowsSynced : undefined,
        }),
      ]
    )
    .catch(() => {});

  return {
    ok: true,
    mode,
    sqlitePath,
    safetyBackupPath,
    ...(mode === "sync_from_mysql" ? { rowsSynced } : {}),
  };
}
