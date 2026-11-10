import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { sessions, users, type User } from "@/db/schema";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Start a session; returns the raw token for the cookie (only its hash is stored). */
export function createSession(db: Db, userId: number, now: Date = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt, createdAt: now }).run();
  return { token, expiresAt };
}

/** The signed-in user for a cookie token, or null if missing/expired. */
export function validateSession(db: Db, token: string | undefined, now: Date = new Date()): User | null {
  if (!token) return null;
  const row = db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, now)))
    .get();
  return row?.user ?? null;
}

export function deleteSession(db: Db, token: string | undefined): void {
  if (!token) return;
  db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
}

/** Housekeeping: drop expired sessions (run at login). */
export function purgeExpiredSessions(db: Db, now: Date = new Date()): void {
  db.delete(sessions).where(lte(sessions.expiresAt, now)).run();
}
