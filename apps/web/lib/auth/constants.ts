export const AUTH_REQUEST_HEADER = "X-AccessForge-Request";
export const CSRF_HEADER = "X-AccessForge-CSRF";

export const DEVELOPMENT_SESSION_COOKIE = "accessforge-session";
export const DEVELOPMENT_CSRF_COOKIE = "accessforge-csrf";
export const PRODUCTION_SESSION_COOKIE = "__Host-accessforge-session";
export const PRODUCTION_CSRF_COOKIE = "__Host-accessforge-csrf";

export interface AuthCookieNames {
  session: string;
  csrf: string;
}

export function authCookieNames(secure: boolean): AuthCookieNames {
  return secure
    ? { session: PRODUCTION_SESSION_COOKIE, csrf: PRODUCTION_CSRF_COOKIE }
    : { session: DEVELOPMENT_SESSION_COOKIE, csrf: DEVELOPMENT_CSRF_COOKIE };
}

export function readBrowserCsrfToken(cookie = typeof document === "undefined" ? "" : document.cookie): string | undefined {
  const values = new Map(
    cookie.split(";").flatMap((part) => {
      const separator = part.indexOf("=");
      if (separator < 0) return [];
      const name = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      try {
        return [[name, decodeURIComponent(value)] as const];
      } catch {
        return [];
      }
    }),
  );
  return values.get(PRODUCTION_CSRF_COOKIE) ?? values.get(DEVELOPMENT_CSRF_COOKIE);
}
