import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast, optimistic check only: send visitors without a session cookie to the
 * login page. The real check (valid session, correct role) happens in the
 * Data Access Layer (src/lib/auth/dal.ts) on every page and action.
 *
 * Every request through here gets an x-request-id (S34), passed on to the page
 * or server action and returned in the response, so log lines can be matched up.
 * (API routes aren't matched: the proxy would cut large uploads at 10 MB. The
 * chat route makes its own id.)
 */
export function proxy(request: NextRequest) {
  // A caller's id is kept only if it is short and plain (it ends up in logs and the error page).
  const own = request.headers.get("x-request-id");
  const requestId = own && /^[\w.:-]{1,100}$/.test(own) ? own : crypto.randomUUID();
  if (!request.cookies.has("tutor_session")) {
    const res = NextResponse.redirect(new URL("/login", request.url));
    res.headers.set("x-request-id", requestId);
    return res;
  }
  const headers = new Headers(request.headers);
  headers.set("x-request-id", requestId);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("x-request-id", requestId);
  return res;
}

export const config = {
  matcher: ["/admin/:path*", "/learn/:path*"],
};
