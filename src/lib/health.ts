import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";

export type HealthReport = {
  status: "ok" | "error";
  db: { ok: boolean; error?: string };
  version: string;
};

/** Checks that the database answers a trivial query. Never throws. */
export function checkHealth(db: () => Db, version: string): HealthReport {
  try {
    db().get(sql`select 1 as ok`);
    return { status: "ok", db: { ok: true }, version };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { status: "error", db: { ok: false, error: message }, version };
  }
}
