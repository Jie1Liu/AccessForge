import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { authenticateRequest, resolveAuthConfig } from "@/lib/auth/server";
import { safeReturnTo } from "@/lib/auth/return-to";

const PUBLIC_AUTH_PATHS = new Set(["/login", "/api/auth/login"]);

function noStore(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.append("Vary", "Cookie");
  return response;
}

function authProblem(
  status: 401 | 503,
  code: string,
  detail: string,
): NextResponse {
  return noStore(NextResponse.json(
    { title: "AccessForge console authentication error", status, code, detail },
    { status },
  ));
}

export function proxy(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname;
  const config = resolveAuthConfig();
  if (config.mode === "disabled") return NextResponse.next();

  const authentication = authenticateRequest(request, config);
  if (PUBLIC_AUTH_PATHS.has(pathname)) {
    if (pathname === "/login" && authentication.ok) {
      return noStore(NextResponse.redirect(new URL("/", request.url), 303));
    }
    return noStore(NextResponse.next());
  }

  if (authentication.ok) return noStore(NextResponse.next());
  if (pathname.startsWith("/api/")) {
    return authProblem(authentication.status, authentication.code, authentication.detail);
  }

  const login = new URL("/login", request.url);
  if (authentication.status === 503) {
    login.searchParams.set("reason", "configuration");
  } else {
    if (authentication.code === "session_expired") login.searchParams.set("reason", "expired");
    const returnTo = safeReturnTo(`${request.nextUrl.pathname}${request.nextUrl.search}`);
    if (returnTo.length <= 2048) login.searchParams.set("returnTo", returnTo);
  }
  return noStore(NextResponse.redirect(login, 303));
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg).*)",
  ],
};
