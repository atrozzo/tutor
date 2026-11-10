import { connection } from "next/server";
import { db } from "@/db";
import { checkHealth } from "@/lib/health";
import pkg from "../../../../package.json";

/** GET /api/health → 200 when the app and database are working, 503 otherwise. */
export async function GET() {
  // Synchronous SQLite queries would otherwise run at build time (prerendering).
  await connection();
  const report = checkHealth(db, pkg.version);
  return Response.json(report, { status: report.status === "ok" ? 200 : 503 });
}
