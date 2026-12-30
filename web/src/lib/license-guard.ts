import type mysql from "mysql2/promise";
import { getPool } from "./db.ts";
import {
  BASIC_ENTITLEMENTS,
  ENTERPRISE_ENTITLEMENTS,
  FREE_ENTITLEMENTS,
  type LicenseEntitlements,
  type ProductEdition,
} from "./plans.ts";

export interface ActivePlanState {
  edition: ProductEdition;
  entitlements: LicenseEntitlements;
}

export async function getActivePlanState(): Promise<ActivePlanState> {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT edition, max_domains, max_mailboxes
       FROM licenses
       WHERE status = 'active'
         AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
       ORDER BY updated_at DESC
       LIMIT 1`
    );
    const row = rows[0];
    if (!row) {
      return { edition: "free", entitlements: FREE_ENTITLEMENTS };
    }
    const edition = (
      row.edition === "basic" || row.edition === "pro" ? row.edition : "free"
    ) as ProductEdition;
    const base =
      edition === "pro"
        ? ENTERPRISE_ENTITLEMENTS
        : edition === "basic"
        ? BASIC_ENTITLEMENTS
        : FREE_ENTITLEMENTS;
    return {
      edition,
      entitlements: {
        ...base,
        max_domains: Number(row.max_domains ?? base.max_domains),
        max_mailboxes: Number(row.max_mailboxes ?? base.max_mailboxes),
      },
    };
  } catch {
    return { edition: "free", entitlements: FREE_ENTITLEMENTS };
  }
}
