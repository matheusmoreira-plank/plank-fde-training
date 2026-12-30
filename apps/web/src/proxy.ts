import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth-model";
import { isVisitorId, VISITOR_COOKIE } from "@/lib/visitor";

const ONE_YEAR = 60 * 60 * 24 * 365;

// The employees' pages: the admin's, the requests and the dashboards.
const STAFF = /^\/(admin|requests|dashboards)(\/|$)/;

// Next.js 16 runs this before each matching request (earlier versions called
// it middleware). It gives a visitor without a valid visitor cookie a new
// random id.
export function proxy(request: NextRequest) {
  // An employee's page with no session at all goes to sign in, back to the
  // page after. This only checks the cookie is there: each page, action
  // and route checks the caller itself (src/lib/auth.ts).
  if (
    STAFF.test(request.nextUrl.pathname) &&
    !request.cookies.has(SESSION_COOKIE)
  ) {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set(
      "next",
      `${request.nextUrl.pathname}${request.nextUrl.search}`,
    );
    return NextResponse.redirect(signIn);
  }
  if (isVisitorId(request.cookies.get(VISITOR_COOKIE)?.value)) {
    return NextResponse.next();
  }

  const id = crypto.randomUUID();
  // The page that renders this same request may read the cookie, so it goes
  // on the request as well as on the response.
  request.cookies.set(VISITOR_COOKIE, id);
  const response = NextResponse.next({
    request: { headers: request.headers },
  });
  response.cookies.set(VISITOR_COOKIE, id, {
    // Only the server reads it.
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: ONE_YEAR,
  });
  return response;
}

export const config = {
  // Every page and Server Action, but not the API, Next.js's own files or
  // the favicon.
  matcher: ["/((?!api|_next|favicon.ico).*)"],
};
