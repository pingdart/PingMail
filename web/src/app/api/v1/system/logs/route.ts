import type mysql from "mysql2/promise";
import { ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";
import { requireAdmin } from "@/lib/rbac";

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();

  const where = q ? "WHERE action LIKE ? OR target_type LIKE ? OR target_id LIKE ?" : "";
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];

  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT id, actor_id, action, target_type, target_id, metadata, created_at
     FROM audit_logs ${where}
     ORDER BY created_at DESC LIMIT 100`,
    params
  );

  return ok({ logs: rows });
}
