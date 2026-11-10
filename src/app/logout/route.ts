import { cookies } from "next/headers";
import { db } from "@/db";
import { SESSION_COOKIE } from "@/lib/auth/dal";
import { deleteSession } from "@/lib/auth/sessions";

/**
 * POST /logout ends the session and answers with a 303 redirect.
 *
 * This is deliberately a full page load, not a client-side navigation:
 * Next keeps recently visited pages mounted (hidden) in the browser, and a
 * fresh document guarantees nothing of the previous user's pages survives
 * when someone else signs in on the same device.
 */
export async function POST() {
  const store = await cookies();
  deleteSession(db(), store.get(SESSION_COOKIE)?.value);
  store.delete(SESSION_COOKIE);
  // Relative Location: the server's own idea of its URL (request.url) is its
  // internal address (e.g. http://localhost:3000), not the one the browser
  // used (e.g. https://tutor.<tailnet>.ts.net behind Tailscale).
  return new Response(null, { status: 303, headers: { Location: "/login" } });
}
