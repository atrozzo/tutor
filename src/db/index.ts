import fs from "node:fs";
import { dataPaths } from "@/lib/env";
import { getDb } from "./client";
import { runMigrations } from "./migrate";

/** The app's database connection (file under DATA_DIR/db). */
export function db() {
  return getDb(dataPaths().dbFile);
}

/**
 * Prepare persistent storage: create the data folders and apply migrations.
 * Called once at server start from src/instrumentation.ts.
 */
export function initStorage(): void {
  const paths = dataPaths();
  fs.mkdirSync(paths.dbDir, { recursive: true });
  fs.mkdirSync(paths.uploadsDir, { recursive: true });
  runMigrations(db());
}
