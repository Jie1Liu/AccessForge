import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { resolveAuthConfig } from "@/lib/auth/config";
import {
  csrfMatchesSession,
  issueSession,
  verifySession,
} from "@/lib/auth/session";

const sessionSecret = "session-secret-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789";
const csrfToken = "csrf-token-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789";

describe("console session authentication", () => {
  it("issues a short reviewer session bound to the CSRF token", () => {
    const token = issueSession(sessionSecret, csrfToken, 3600, 1_000);
    const result = verifySession(token, sessionSecret, 1_001);

    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.claims).toMatchObject({ v: 1, role: "reviewer", iat: 1_000, exp: 4_600 });
    expect(csrfMatchesSession(result.claims, csrfToken, csrfToken)).toBe(true);
    expect(csrfMatchesSession(result.claims, csrfToken, "different-csrf-token")).toBe(false);
    expect(csrfMatchesSession(result.claims, undefined, csrfToken)).toBe(false);
  });

  it("rejects a tampered session signature or payload", () => {
    const token = issueSession(sessionSecret, csrfToken, 3600, 1_000);
    const [payload, signature] = token.split(".");
    const changedSignature = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
    const changedPayload = `${payload.slice(0, -1)}${payload.endsWith("A") ? "B" : "A"}`;

    expect(verifySession(`${payload}.${changedSignature}`, sessionSecret, 1_001)).toMatchObject({ valid: false });
    expect(verifySession(`${changedPayload}.${signature}`, sessionSecret, 1_001)).toMatchObject({ valid: false });
  });

  it("rejects a correctly signed session with any role other than reviewer", () => {
    const token = issueSession(sessionSecret, csrfToken, 3600, 1_000);
    const [payload] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    claims.role = "administrator";
    const changedPayload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
    const signature = createHmac("sha256", sessionSecret).update(changedPayload).digest("base64url");

    expect(verifySession(`${changedPayload}.${signature}`, sessionSecret, 1_001)).toEqual({
      valid: false,
      reason: "malformed",
    });
  });

  it("rejects an expired session", () => {
    const token = issueSession(sessionSecret, csrfToken, 300, 1_000);
    expect(verifySession(token, sessionSecret, 1_300)).toEqual({ valid: false, reason: "expired" });
  });
});

describe("console auth configuration", () => {
  const strongToken = "console-token-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789";
  const strongSecret = "different-secret-ABCDEFGHIJKLMNOPQRSTUVWXYZ-9876543210";

  it("fails closed when production token or secret configuration is missing", () => {
    expect(resolveAuthConfig({ NODE_ENV: "production", ACCESSFORGE_ENVIRONMENT: "production" })).toMatchObject({
      mode: "misconfigured",
      code: "auth_configuration_missing",
    });
    expect(resolveAuthConfig({
      NODE_ENV: "production",
      ACCESSFORGE_ENVIRONMENT: "production",
      ACCESSFORGE_AUTH_DISABLED: "true",
      ACCESSFORGE_CONSOLE_ACCESS_TOKEN: strongToken,
      ACCESSFORGE_SESSION_SECRET: strongSecret,
    })).toMatchObject({ mode: "misconfigured", code: "auth_disable_forbidden" });
  });

  it("allows disabling auth only when a non-production environment explicitly requests it", () => {
    expect(resolveAuthConfig({ NODE_ENV: "production", ACCESSFORGE_ENVIRONMENT: "development" })).toMatchObject({
      mode: "misconfigured",
      code: "auth_configuration_missing",
    });
    expect(resolveAuthConfig({
      NODE_ENV: "production",
      ACCESSFORGE_ENVIRONMENT: "development",
      ACCESSFORGE_AUTH_DISABLED: "true",
    })).toMatchObject({ mode: "disabled", secureCookies: false });
  });

  it("rejects weak, reused, and invalid-lifetime secrets", () => {
    expect(resolveAuthConfig({
      ACCESSFORGE_ENVIRONMENT: "test",
      ACCESSFORGE_CONSOLE_ACCESS_TOKEN: "short",
      ACCESSFORGE_SESSION_SECRET: strongSecret,
    })).toMatchObject({ mode: "misconfigured", code: "auth_configuration_weak" });
    expect(resolveAuthConfig({
      ACCESSFORGE_ENVIRONMENT: "test",
      ACCESSFORGE_CONSOLE_ACCESS_TOKEN: strongToken,
      ACCESSFORGE_SESSION_SECRET: strongToken,
    })).toMatchObject({ mode: "misconfigured", code: "auth_configuration_weak" });
    expect(resolveAuthConfig({
      ACCESSFORGE_ENVIRONMENT: "test",
      ACCESSFORGE_CONSOLE_ACCESS_TOKEN: strongToken,
      ACCESSFORGE_SESSION_SECRET: strongSecret,
      ACCESSFORGE_SESSION_TTL_SECONDS: "86400",
    })).toMatchObject({ mode: "misconfigured", code: "auth_session_ttl_invalid" });
  });
});
