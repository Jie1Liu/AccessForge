import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { AUTH_REQUEST_HEADER } from "@/lib/auth/constants";
import {
  accessTokensEqual,
  issueSession,
  newCsrfToken,
  resolveAuthConfig,
} from "@/lib/auth/server";
import { sameOriginMutationAllowed } from "@/lib/proxy-policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAXIMUM_LOGIN_BODY_BYTES = 8_192;

function problem(status: number, code: string, detail: string): NextResponse {
  return NextResponse.json(
    { title: "Unable to sign in", status, code, detail },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!sameOriginMutationAllowed(
    request.url,
    request.method,
    request.headers.get("origin"),
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
    request.headers.get("x-forwarded-proto"),
    request.headers.get(AUTH_REQUEST_HEADER),
  )) {
    return problem(403, "login_origin_rejected", "Sign-in requests must originate from this AccessForge console.");
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAXIMUM_LOGIN_BODY_BYTES) {
    return problem(413, "login_request_too_large", "The sign-in request is too large.");
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return problem(415, "login_content_type_invalid", "Sign in using the AccessForge console form.");
  }

  const config = resolveAuthConfig();
  if (config.mode === "misconfigured") {
    return problem(503, "console_auth_unavailable", "Console authentication is unavailable. Contact the AccessForge operator.");
  }
  if (config.mode === "disabled") {
    return problem(409, "console_auth_disabled", "Console authentication is explicitly disabled in this development environment.");
  }

  let payload: unknown;
  try {
    const body = await request.arrayBuffer();
    if (body.byteLength > MAXIMUM_LOGIN_BODY_BYTES) {
      return problem(413, "login_request_too_large", "The sign-in request is too large.");
    }
    payload = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return problem(400, "login_request_invalid", "The sign-in request is invalid.");
  }
  const accessToken = payload && typeof payload === "object" && "accessToken" in payload
    ? (payload as { accessToken?: unknown }).accessToken
    : undefined;
  if (typeof accessToken !== "string" || !accessTokensEqual(accessToken, config.accessToken)) {
    return problem(401, "invalid_credentials", "The access token is invalid.");
  }

  const csrfToken = newCsrfToken();
  const session = issueSession(config.sessionSecret, csrfToken, config.sessionTtlSeconds);
  const response = NextResponse.json(
    { ok: true, role: "reviewer", expiresIn: config.sessionTtlSeconds },
    { headers: { "Cache-Control": "private, no-store" } },
  );
  response.cookies.set(config.cookies.session, session, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "strict",
    path: "/",
    maxAge: config.sessionTtlSeconds,
    priority: "high",
  });
  response.cookies.set(config.cookies.csrf, csrfToken, {
    httpOnly: false,
    secure: config.secureCookies,
    sameSite: "strict",
    path: "/",
    maxAge: config.sessionTtlSeconds,
    priority: "high",
  });
  return response;
}
