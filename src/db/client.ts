import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Open (creating if needed) a SQLite database file and wrap it with Drizzle. */
export function openDb(file: string): Db {
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  return drizzle(sqlite, { schema });
}

// One connection per server process. Kept on globalThis so dev hot-reloads
// don't open a new connection on every change.
const globalForDb = globalThis as unknown as { __tutorDb?: Db };

export function getDb(file: string): Db {
  if (!globalForDb.__tutorDb) {
    globalForDb.__tutorDb = openDb(file);
  }
  return globalForDb.__tutorDb;
}
