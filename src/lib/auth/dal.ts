import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import type { UserRole } from "@/db/schema";
import { accessRedirect } from "./access";
import { hasAccounts } from "./accounts";
import { validateSession } from "./sessions";

/**
 * Data Access Layer for authentication. Every protected page and server
 * action goes through here; never trust the UI or the proxy for access.
 */

export const SESSION_COOKIE = "tutor_session";

/** The user as pages may see it: no hashes or lockout fields. */
export type SessionUser = {
  id: number;
  role: UserRole;
  displayName: string;
  schoolYear: string | null;
};

export async function getSessionUser(): Promise<SessionUser | null> {
  // Session checks depend on the current time and the database, so they must
  // run per request and never be prerendered.
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = validateSession(db(), token);
  if (!user) return null;
  return { id: user.id, role: user.role, displayName: user.displayName, schoolYear: user.schoolYear };
}

/** Returns the signed-in user, or redirects (/setup, /login, or the user's own home). */
export async function requireUser(role?: UserRole): Promise<SessionUser> {
  const user = await getSessionUser();
  const target = accessRedirect({ hasAccounts: hasAccounts(db()), user }, role);
  if (target) redirect(target);
  return user!;
}

/** Cookies are marked Secure when the app is reached over HTTPS (e.g. via Tailscale). */
async function isHttps(): Promise<boolean> {
  const h = await headers();
  return h.get("x-forwarded-proto") === "https" || process.env.COOKIE_SECURE === "true";
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isHttps(),
    path: "/",
    expires: expiresAt,
  });
}

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
