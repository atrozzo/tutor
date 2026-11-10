import { NextResponse, type NextRequest } from "next/server";

/**
 * Fast, optimistic check only: send visitors without a session cookie to the
 * login page. The real check (valid session, correct role) happens in the
 * Data Access Layer (src/lib/auth/dal.ts) on every page and action.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has("tutor_session")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/learn/:path*"],
};
