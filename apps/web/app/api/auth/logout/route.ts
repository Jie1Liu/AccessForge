import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { AUTH_REQUEST_HEADER, authCookieNames } from "@/lib/auth/constants";
import {
  authenticateRequest,
  requestCsrfIsValid,
  resolveAuthConfig,
} from "@/lib/auth/server";
import { sameOriginMutationAllowed } from "@/lib/proxy-policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function problem(status: number, code: string, detail: string): NextResponse {
  return NextResponse.json(
    { title: "Unable to sign out", status, code, detail },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

function expire(response: NextResponse, name: string, secure: boolean, httpOnly: boolean): void {
  response.cookies.set(name, "", {
    httpOnly,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = resolveAuthConfig();
  const authentication = authenticateRequest(request, config);
  if (!authentication.ok) {
    return problem(authentication.status, authentication.code, authentication.detail);
  }
  if (!sameOriginMutationAllowed(
    request.url,
    request.method,
    request.headers.get("origin"),
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
    request.headers.get("x-forwarded-proto"),
    request.headers.get(AUTH_REQUEST_HEADER),
  ) || !requestCsrfIsValid(request, authentication)) {
    return problem(403, "csrf_validation_failed", "The sign-out request could not be verified.");
  }

  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  const names = config.mode === "enabled" ? config.cookies : authCookieNames(false);
  expire(response, names.session, config.secureCookies, true);
  expire(response, names.csrf, config.secureCookies, false);
  return response;
}
