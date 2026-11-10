import type { User, UserRole } from "@/db/schema";

/** Each role's home page. */
export const HOME_FOR_ROLE: Record<UserRole, string> = {
  parent: "/admin",
  student: "/learn",
};

/**
 * Pure access rule used by every protected page and action:
 * returns null when access is allowed, otherwise where to redirect.
 */
export function accessRedirect(
  state: { hasAccounts: boolean; user: Pick<User, "role"> | null },
  required?: UserRole,
): string | null {
  if (!state.hasAccounts) return "/setup";
  if (!state.user) return "/login";
  if (required && state.user.role !== required) return HOME_FOR_ROLE[state.user.role];
  return null;
}
