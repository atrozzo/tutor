import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Key/value application settings (e.g. cost cap overrides set from the admin UI).
 */
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const USER_ROLES = ["parent", "student"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SECRET_KINDS = ["password", "pin"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** People who can sign in: one parent (admin) and the students. */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  role: text("role", { enum: USER_ROLES }).notNull(),
  displayName: text("display_name").notNull().unique(),
  /** School year for students, e.g. "3rd Year"; null for the parent. */
  schoolYear: text("school_year"),
  /** Whether the user signs in with a password or a numeric PIN. */
  secretKind: text("secret_kind", { enum: SECRET_KINDS }).notNull(),
  /** scrypt hash of the password/PIN, never the secret itself. */
  secretHash: text("secret_hash").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

/**
 * Server-side sessions. The browser holds a random token in an httpOnly cookie;
 * only its SHA-256 hash is stored here, so a leaked database can't be used to log in.
 */
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export type User = typeof users.$inferSelect;
