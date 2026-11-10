import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";

/** Fresh in-memory database with all migrations applied. */
export function testDb(): Db {
  const db = openDb(":memory:");
  runMigrations(db);
  return db;
}
