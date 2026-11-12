import type { ChatMessage } from "@/db/schema";
import { openDb, type Db } from "@/db/client";
import { runMigrations } from "@/db/migrate";

/** Fresh in-memory database with all migrations applied. */
export function testDb(): Db {
  const db = openDb(":memory:");
  runMigrations(db);
  return db;
}

/** A chat message object for pure functions, with every column defaulted. */
export function fakeMessage(overrides: Partial<ChatMessage> & Pick<ChatMessage, "id" | "role">): ChatMessage {
  return {
    studentId: 1,
    topicId: 1,
    sessionId: null,
    content: `${overrides.role}${overrides.id}`,
    hidden: false,
    fromApp: false,
    guardVerdict: null,
    guardReason: null,
    guardMs: null,
    acknowledgedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}
