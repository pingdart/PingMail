/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and escapes quotes/newlines for RFC 4180 CSV.
 */
export function sanitizeCsvCell(val: unknown): string {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}
