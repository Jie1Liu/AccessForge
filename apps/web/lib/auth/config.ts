import { authCookieNames, type AuthCookieNames } from "@/lib/auth/constants";

export const MINIMUM_SECRET_BYTES = 32;
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60;
export const MINIMUM_SESSION_TTL_SECONDS = 5 * 60;
export const MAXIMUM_SESSION_TTL_SECONDS = 8 * 60 * 60;

type AuthEnvironment = Readonly<Record<string, string | undefined>>;

type AuthConfigurationError =
  | "auth_disable_forbidden"
  | "auth_environment_invalid"
  | "auth_configuration_missing"
  | "auth_configuration_weak"
  | "auth_session_ttl_invalid";

export type AuthConfig =
  | {
      mode: "enabled";
      accessToken: string;
      sessionSecret: string;
      sessionTtlSeconds: number;
      secureCookies: boolean;
      cookies: AuthCookieNames;
    }
  | { mode: "disabled"; secureCookies: false; cookies: AuthCookieNames }
  | { mode: "misconfigured"; code: AuthConfigurationError; secureCookies: boolean; cookies: AuthCookieNames };

function isStrongSecret(value: string | undefined): value is string {
  if (!value || Buffer.byteLength(value, "utf8") < MINIMUM_SECRET_BYTES) return false;
  if (/^(change[-_ ]?me|replace[-_ ]?me|secret|password)$/i.test(value.trim())) return false;
  return new Set(value).size >= 8;
}

function parseSessionTtl(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return DEFAULT_SESSION_TTL_SECONDS;
  if (!/^\d+$/.test(value.trim())) return undefined;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds)
    && seconds >= MINIMUM_SESSION_TTL_SECONDS
    && seconds <= MAXIMUM_SESSION_TTL_SECONDS
    ? seconds
    : undefined;
}

export function resolveAuthConfig(env: AuthEnvironment = process.env): AuthConfig {
  const declaredEnvironment = env.ACCESSFORGE_ENVIRONMENT?.trim().toLowerCase();
  if (declaredEnvironment && !["production", "development", "test"].includes(declaredEnvironment)) {
    const secureCookies = env.NODE_ENV === "production";
    return {
      mode: "misconfigured",
      code: "auth_environment_invalid",
      secureCookies,
      cookies: authCookieNames(secureCookies),
    };
  }
  const production = declaredEnvironment
    ? declaredEnvironment === "production"
    : env.NODE_ENV === "production";
  const cookies = authCookieNames(production);
  const disableRequested = env.ACCESSFORGE_AUTH_DISABLED?.trim().toLowerCase() === "true";

  if (production && disableRequested) {
    return { mode: "misconfigured", code: "auth_disable_forbidden", secureCookies: true, cookies };
  }
  if (!production && disableRequested) {
    return { mode: "disabled", secureCookies: false, cookies };
  }

  const accessToken = env.ACCESSFORGE_CONSOLE_ACCESS_TOKEN;
  const sessionSecret = env.ACCESSFORGE_SESSION_SECRET;
  if (!accessToken || !sessionSecret) {
    return { mode: "misconfigured", code: "auth_configuration_missing", secureCookies: production, cookies };
  }
  if (!isStrongSecret(accessToken) || !isStrongSecret(sessionSecret) || accessToken === sessionSecret) {
    return { mode: "misconfigured", code: "auth_configuration_weak", secureCookies: production, cookies };
  }

  const sessionTtlSeconds = parseSessionTtl(env.ACCESSFORGE_SESSION_TTL_SECONDS);
  if (sessionTtlSeconds === undefined) {
    return { mode: "misconfigured", code: "auth_session_ttl_invalid", secureCookies: production, cookies };
  }

  return {
    mode: "enabled",
    accessToken,
    sessionSecret,
    sessionTtlSeconds,
    secureCookies: production,
    cookies,
  };
}
