/**
 * Parses database timestamps (SQLite CURRENT_TIMESTAMP "YYYY-MM-DD HH:MM:SS"
 * or ISO strings without timezone suffix) as UTC, while preserving strings
 * that already carry an explicit timezone offset or "Z".
 */
export function parseUtcTimestamp(raw: string | Date | null | undefined): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  const s = String(raw).trim();
  if (!s) return null;

  // Match "YYYY-MM-DD HH:MM:SS(.sss)" or "YYYY-MM-DDTHH:MM:SS(.sss)" without TZ
  const bareSqlOrIso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
  const normalized = bareSqlOrIso.test(s) ? `${s.replace(" ", "T")}Z` : s;

  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatLocalDateTime(
  raw: string | Date | null | undefined,
  timeZone?: string
): string {
  const d = parseUtcTimestamp(raw);
  if (!d) return "";
  return d.toLocaleString(undefined, timeZone ? { timeZone } : undefined);
}

export function formatLocalTime(
  raw: string | Date | null | undefined,
  timeZone?: string
): string {
  const d = parseUtcTimestamp(raw);
  if (!d) return "";
  return d.toLocaleTimeString(undefined, timeZone ? { timeZone } : undefined);
}

export function formatMailListDate(
  raw: string | Date | null | undefined,
  timeZone?: string,
  now: Date = new Date()
): string {
  const d = parseUtcTimestamp(raw);
  if (!d) return "";

  const tzOpt = timeZone ? { timeZone } : {};
  const dayKey = (dt: Date) =>
    dt.toLocaleDateString("en-CA", { ...tzOpt, year: "numeric", month: "2-digit", day: "2-digit" });

  if (dayKey(d) === dayKey(now)) {
    return d.toLocaleTimeString(undefined, {
      ...tzOpt,
      hour: "numeric",
      minute: "2-digit",
    });
  }

  return d.toLocaleDateString(undefined, {
    ...tzOpt,
    month: "short",
    day: "numeric",
  });
}
