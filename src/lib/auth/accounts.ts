import { asc, count, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { users, type User } from "@/db/schema";
import { hashSecret, verifySecret } from "./password";
import type { SetupInput } from "./validation";

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 5 * 60 * 1000;

export class SetupAlreadyDoneError extends Error {
  override name = "SetupAlreadyDoneError";
  constructor() {
    super("Accounts already exist");
  }
}

export function hasAccounts(db: Db): boolean {
  const [row] = db.select({ n: count() }).from(users).all();
  return row.n > 0;
}

/** What the login screen shows: names only, no secrets. */
export type LoginProfile = Pick<User, "id" | "displayName" | "role" | "secretKind">;

export function listLoginProfiles(db: Db): LoginProfile[] {
  return db
    .select({ id: users.id, displayName: users.displayName, role: users.role, secretKind: users.secretKind })
    .from(users)
    .orderBy(asc(users.role), asc(users.id))
    .all();
}

/**
 * First-run setup: creates the parent and the two students in one transaction.
 * Refuses to run once any account exists.
 */
export async function createInitialAccounts(db: Db, input: SetupInput): Promise<User[]> {
  // Hash outside the transaction (scrypt is async and slow on purpose).
  const parentHash = await hashSecret(input.parent.password);
  const studentHashes = await Promise.all(input.students.map((s) => hashSecret(s.secret)));

  return db.transaction((tx) => {
    const [{ n }] = tx.select({ n: count() }).from(users).all();
    if (n > 0) throw new SetupAlreadyDoneError();

    const created = [
      tx
        .insert(users)
        .values({
          role: "parent",
          displayName: input.parent.displayName,
          secretKind: "password",
          secretHash: parentHash,
        })
        .returning()
        .get(),
    ];
    input.students.forEach((s, i) => {
      created.push(
        tx
          .insert(users)
          .values({
            role: "student",
            displayName: s.displayName,
            schoolYear: s.schoolYear,
            secretKind: s.secretKind,
            secretHash: studentHashes[i],
          })
          .returning()
          .get(),
      );
    });
    return created;
  });
}

export type AuthResult =
  | { ok: true; user: User }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "locked"; retryAt: Date };

/**
 * Check a user's password/PIN. After MAX_FAILED_ATTEMPTS wrong tries in a row
 * the account is locked for LOCKOUT_MS (protects short PINs from guessing).
 */
export async function authenticate(
  db: Db,
  userId: number,
  secret: string,
  now: Date = new Date(),
): Promise<AuthResult> {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return { ok: false, reason: "invalid" };

  if (user.lockedUntil && user.lockedUntil > now) {
    return { ok: false, reason: "locked", retryAt: user.lockedUntil };
  }

  if (await verifySecret(secret, user.secretHash)) {
    db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, userId)).run();
    return { ok: true, user };
  }

  // Count the failure atomically in SQL: concurrent wrong attempts must each
  // be counted, or rapid guessing could slip past the lockout. An expired
  // lock restarts the count.
  const nowSec = Math.floor(now.getTime() / 1000);
  const { failedAttempts } = db
    .update(users)
    .set({
      failedAttempts: sql`case when ${users.lockedUntil} is not null and ${users.lockedUntil} <= ${nowSec}
        then 1 else ${users.failedAttempts} + 1 end`,
      lockedUntil: null,
    })
    .where(eq(users.id, userId))
    .returning({ failedAttempts: users.failedAttempts })
    .get()!;

  if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
    const retryAt = new Date(now.getTime() + LOCKOUT_MS);
    db.update(users).set({ failedAttempts: 0, lockedUntil: retryAt }).where(eq(users.id, userId)).run();
    return { ok: false, reason: "locked", retryAt };
  }
  return { ok: false, reason: "invalid" };
}
