/**
 * Plain value lists shared by the database schema and the UI.
 * No imports here, so client components can use them without pulling in Drizzle.
 */
export const USER_ROLES = ["parent", "student"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SECRET_KINDS = ["password", "pin"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** Irish exam cycles and subject levels. */
export const SUBJECT_CYCLES = ["Junior Cycle", "Leaving Cert"] as const;
export const SUBJECT_LEVELS = ["Higher", "Ordinary", "Common", "Foundation"] as const;
export type SubjectCycle = (typeof SUBJECT_CYCLES)[number];
export type SubjectLevel = (typeof SUBJECT_LEVELS)[number];
