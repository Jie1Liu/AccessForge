import { CSRF_HEADER } from "@/lib/auth/constants";
import { resolveAuthConfig, type AuthConfig } from "@/lib/auth/config";
import { csrfMatchesSession, verifySession, type SessionClaims } from "@/lib/auth/session";

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

interface AuthenticatedRequest {
  cookies: CookieReader;
  headers: Headers;
  method: string;
}

export type RequestAuthentication =
  | { ok: true; disabled: true; config: Extract<AuthConfig, { mode: "disabled" }> }
  | { ok: true; disabled: false; config: Extract<AuthConfig, { mode: "enabled" }>; claims: SessionClaims }
  | {
      ok: false;
      status: 401 | 503;
      code: "console_auth_unavailable" | "session_required" | "session_expired" | "session_invalid";
      detail: string;
      config: AuthConfig;
    };

export function authenticateRequest(
  request: Pick<AuthenticatedRequest, "cookies">,
  config = resolveAuthConfig(),
  nowSeconds = Math.floor(Date.now() / 1000),
): RequestAuthentication {
  if (config.mode === "disabled") return { ok: true, disabled: true, config };
  if (config.mode === "misconfigured") {
    return {
      ok: false,
      status: 503,
      code: "console_auth_unavailable",
      detail: "Console authentication is unavailable because the server configuration is incomplete.",
      config,
    };
  }

  const verification = verifySession(request.cookies.get(config.cookies.session)?.value, config.sessionSecret, nowSeconds);
  if (verification.valid) {
    return { ok: true, disabled: false, config, claims: verification.claims };
  }
  const expired = verification.reason === "expired";
  const missing = verification.reason === "missing";
  return {
    ok: false,
    status: 401,
    code: expired ? "session_expired" : missing ? "session_required" : "session_invalid",
    detail: expired
      ? "Your AccessForge console session expired. Sign in again."
      : "A valid AccessForge console session is required.",
    config,
  };
}

export function requestCsrfIsValid(
  request: AuthenticatedRequest,
  authentication: RequestAuthentication,
): boolean {
  if (!authentication.ok || authentication.disabled) return authentication.ok && authentication.disabled;
  const cookie = request.cookies.get(authentication.config.cookies.csrf)?.value;
  return csrfMatchesSession(authentication.claims, cookie, request.headers.get(CSRF_HEADER));
}

export function methodRequiresCsrf(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}
