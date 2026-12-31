import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { getRuntimeConfig } from "./runtime-config.ts";

export interface SqliteResultSetHeader {
  affectedRows: number;
  insertId: number;
}

export type QueryResult = [Record<string, unknown>[] | SqliteResultSetHeader, unknown[]];

export interface DbConnectionLike {
  query<T = Record<string, unknown>[]>(sql: string, params?: unknown[]): Promise<[T, unknown[]]>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

export interface DbPoolLike {
  query<T = Record<string, unknown>[]>(sql: string, params?: unknown[]): Promise<[T, unknown[]]>;
  getConnection(): Promise<DbConnectionLike>;
  end(): Promise<void>;
}

let sqliteInstance: DatabaseSync | null = null;
let sqliteInstancePath: string | null = null;
let readOnlyGuard = false;

export function setDatabaseReadOnlyGuard(enabled: boolean): void {
  readOnlyGuard = enabled;
}

export function isDatabaseReadOnlyGuardEnabled(): boolean {
  return readOnlyGuard;
}

export function getSqlitePath(): string {
  return process.env.SQLITE_PATH ?? getRuntimeConfig().sqlite_path;
}

export function getSqliteDb(): DatabaseSync {
  const dbPath = getSqlitePath();
  if (!sqliteInstance || sqliteInstancePath !== dbPath) {
    if (sqliteInstance) {
      try {
        sqliteInstance.close();
      } catch {
        // Ignore close errors
      }
    }
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    sqliteInstance = new DatabaseSync(dbPath);
    sqliteInstancePath = dbPath;
    sqliteInstance.exec("PRAGMA journal_mode = WAL;");
    sqliteInstance.exec("PRAGMA foreign_keys = ON;");
    sqliteInstance.exec("PRAGMA busy_timeout = 5000;");
  }
  return sqliteInstance;
}

function normalizeParam(val: unknown): SQLInputValue {
  if (val === undefined || val === null) return null;
  if (typeof val === "boolean") return val ? 1 : 0;
  if (val instanceof Date) return val.toISOString().slice(0, 19).replace("T", " ");
  if (typeof val === "object" && !Buffer.isBuffer(val) && !(val instanceof Uint8Array)) {
    return JSON.stringify(val);
  }
  return val as SQLInputValue;
}

function translateMysqlQueryToSqlite(sql: string): string {
  let out = sql.trim();

  // Strip row-level locks unsupported by SQLite
  out = out.replace(/\bFOR\s+UPDATE\b/gi, "");
  out = out.replace(/\bLOCK\s+IN\s+SHARE\s+MODE\b/gi, "");

  // INSERT IGNORE -> INSERT OR IGNORE
  out = out.replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, "INSERT OR IGNORE INTO");

  // Timestamps
  out = out.replace(/\bUTC_TIMESTAMP\(\)/gi, "CURRENT_TIMESTAMP");
  out = out.replace(/\bNOW\(\)/gi, "CURRENT_TIMESTAMP");

  // DATE_SUB(CURRENT_TIMESTAMP, INTERVAL N UNIT)
  out = out.replace(
    /\bDATE_SUB\(\s*CURRENT_TIMESTAMP\s*,\s*INTERVAL\s+(\d+)\s+(SECOND|MINUTE|HOUR|DAY)S?\s*\)/gi,
    (_m, n: string, unit: string) => `datetime('now', '-${n} ${unit.toLowerCase()}s')`
  );
  out = out.replace(
    /\bDATE_ADD\(\s*CURRENT_TIMESTAMP\s*,\s*INTERVAL\s+(\d+)\s+(SECOND|MINUTE|HOUR|DAY)S?\s*\)/gi,
    (_m, n: string, unit: string) => `datetime('now', '+${n} ${unit.toLowerCase()}s')`
  );

  // GREATEST / LEAST
  out = out.replace(/\bGREATEST\(/gi, "MAX(");
  out = out.replace(/\bLEAST\(/gi, "MIN(");

  // ON DUPLICATE KEY UPDATE ... -> ON CONFLICT DO UPDATE SET ...
  const dupMatch = /\bON\s+DUPLICATE\s+KEY\s+UPDATE\s+([\s\S]+)$/i.exec(out);
  if (dupMatch) {
    const updateClause = dupMatch[1].replace(/\bVALUES\(([^)]+)\)/gi, "excluded.$1");
    out = out.slice(0, dupMatch.index) + "ON CONFLICT DO UPDATE SET " + updateClause;
  }

  return out.trim();
}

export function translateMysqlDdlToSqlite(sql: string): string[] {
  const cleaned = sql
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\bENGINE\s*=\s*\w+/gi, "")
    .replace(/\bDEFAULT\s+CHARSET\s*=\s*\w+/gi, "")
    .replace(/\bCOLLATE\s*=?\s*[\w_]+/gi, "")
    .replace(/\bCHARACTER\s+SET\s+\w+/gi, "")
    .replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP\b/gi, "")
    .replace(/\bENUM\s*\([^)]+\)/gi, "TEXT")
    .replace(/\b(MEDIUMTEXT|LONGTEXT|TINYTEXT|JSON)\b/gi, "TEXT")
    .replace(/\b(BIGINT|INT|SMALLINT|TINYINT)\s+UNSIGNED\b/gi, "INTEGER")
    .replace(/\b(BIGINT|INT|SMALLINT|TINYINT)\b/gi, "INTEGER")
    .replace(/\bAUTO_INCREMENT\b/gi, "")
    .replace(/\bBOOLEAN\b/gi, "INTEGER")
    .replace(/\bDEFAULT\s+TRUE\b/gi, "DEFAULT 1")
    .replace(/\bDEFAULT\s+FALSE\b/gi, "DEFAULT 0")
    .replace(/\bVARCHAR\(\d+\)/gi, "TEXT")
    .replace(/\bCHAR\(\d+\)/gi, "TEXT")
    .replace(/\bTIMESTAMP\b/gi, "TEXT")
    .replace(/\bDATETIME\b/gi, "TEXT");

  const rawStatements = cleaned
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

  const finalStatements: string[] = [];

  for (const stmt of rawStatements) {
    // SQLite stores all string columns as unbounded TEXT; MySQL MODIFY COLUMN is a no-op
    if (/^ALTER\s+TABLE\s+\S+\s+MODIFY\b/i.test(stmt)) {
      continue;
    }
    if (/^CREATE\s+TABLE/i.test(stmt)) {
      const tableMatch = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\(([\s\S]+)\)$/i.exec(
        stmt
      );
      if (!tableMatch) {
        finalStatements.push(stmt);
        continue;
      }
      const tableName = tableMatch[1];
      const body = tableMatch[2];
      const extraIndexes: string[] = [];

      // Split top-level comma-separated clauses
      const parts: string[] = [];
      let depth = 0;
      let current = "";
      for (const ch of body) {
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        if (ch === "," && depth === 0) {
          parts.push(current.trim());
          current = "";
        } else {
          current += ch;
        }
      }
      if (current.trim()) parts.push(current.trim());

      const keptParts: string[] = [];
      for (const part of parts) {
        const idxMatch = /^(?:INDEX|KEY)\s+`?(\w+)`?\s*\(([^)]+)\)$/i.exec(part);
        if (idxMatch) {
          extraIndexes.push(
            `CREATE INDEX IF NOT EXISTS ${idxMatch[1]} ON ${tableName} (${idxMatch[2]})`
          );
          continue;
        }
        const uqMatch = /^UNIQUE\s+(?:KEY|INDEX)\s+`?\w+`?\s*\(([^)]+)\)$/i.exec(part);
        if (uqMatch) {
          keptParts.push(`UNIQUE (${uqMatch[1]})`);
          continue;
        }
        keptParts.push(part);
      }

      finalStatements.push(`CREATE TABLE IF NOT EXISTS ${tableName} (\n  ${keptParts.join(",\n  ")}\n)`);
      finalStatements.push(...extraIndexes);
    } else if (/^ALTER\s+TABLE/i.test(stmt)) {
      const alterMatch = /^ALTER\s+TABLE\s+`?(\w+)`?\s+([\s\S]+)$/i.exec(stmt);
      if (!alterMatch) {
        finalStatements.push(stmt);
        continue;
      }
      const tableName = alterMatch[1];
      const clauses = alterMatch[2]
        .split(/,\s*(?=ADD\s+COLUMN)/i)
        .map((c) => c.trim().replace(/\s+AFTER\s+`?\w+`?$/i, ""));

      for (const clause of clauses) {
        finalStatements.push(`ALTER TABLE ${tableName} ${clause}`);
      }
    } else {
      finalStatements.push(stmt);
    }
  }

  return finalStatements;
}

function executeOnSqlite<T = Record<string, unknown>[]>(
  db: DatabaseSync,
  rawSql: string,
  params: unknown[] = []
): [T, unknown[]] {
  const sql = translateMysqlQueryToSqlite(rawSql);
  const normalizedParams = params.map(normalizeParam);
  const isReader = /^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(sql);

  if (readOnlyGuard && !isReader) {
    throw new Error("Database is in read-only maintenance mode during MySQL migration.");
  }

  const stmt = db.prepare(sql);
  if (isReader) {
    const rows = stmt.all(...normalizedParams) as Record<string, unknown>[];
    return [rows as unknown as T, []];
  }

  const info = stmt.run(...normalizedParams);
  const header: SqliteResultSetHeader = {
    affectedRows: Number(info.changes ?? 0),
    insertId: Number(info.lastInsertRowid ?? 0),
  };
  return [header as unknown as T, []];
}

export function createSqlitePool(): DbPoolLike {
  const db = getSqliteDb();
  let txLock: Promise<void> = Promise.resolve();

  const makeConnection = (): DbConnectionLike => {
    let releaseTx: (() => void) | null = null;
    const unlockTx = () => {
      if (releaseTx) {
        const fn = releaseTx;
        releaseTx = null;
        fn();
      }
    };

    return {
      async query<T = Record<string, unknown>[]>(sql: string, params: unknown[] = []) {
        return executeOnSqlite<T>(db, sql, params);
      },
      async beginTransaction() {
        const prev = txLock;
        let nextResolve!: () => void;
        txLock = new Promise<void>((res) => {
          nextResolve = res;
        });
        await prev;
        releaseTx = nextResolve;
        try {
          db.exec("BEGIN IMMEDIATE");
        } catch (err) {
          unlockTx();
          throw err;
        }
      },
      async commit() {
        try {
          db.exec("COMMIT");
        } finally {
          unlockTx();
        }
      },
      async rollback() {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore if no transaction is active
        } finally {
          unlockTx();
        }
      },
      release() {
        unlockTx();
      },
    };
  };

  return {
    async query<T = Record<string, unknown>[]>(sql: string, params: unknown[] = []) {
      return executeOnSqlite<T>(db, sql, params);
    },
    async getConnection() {
      return makeConnection();
    },
    async end() {
      // Keep shared SQLite connection open across requests
    },
  };
}
