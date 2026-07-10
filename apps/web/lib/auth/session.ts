import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { MAXIMUM_SESSION_TTL_SECONDS } from "@/lib/auth/config";

const SESSION_VERSION = 1;
const MAXIMUM_SESSION_TOKEN_BYTES = 4096;
const MAXIMUM_CLOCK_SKEW_SECONDS = 30;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface SessionClaims {
  v: 1;
  role: "reviewer";
  iat: number;
  exp: number;
  sid: string;
  csrf: string;
}

export type SessionVerification =
  | { valid: true; claims: SessionClaims }
  | { valid: false; reason: "missing" | "malformed" | "tampered" | "expired" };

function hmac(secret: string, value: string): Buffer {
  return createHmac("sha256", secret).update(value, "utf8").digest();
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

function equalStrings(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left, "utf8").digest();
  const rightHash = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(leftHash, rightHash) && left.length === right.length;
}

function decodeBase64Url(value: string): Buffer | undefined {
  if (!BASE64URL.test(value)) return undefined;
  try {
    const decoded = Buffer.from(value, "base64url");
    return decoded.toString("base64url") === value ? decoded : undefined;
  } catch {
    return undefined;
  }
}

function claimsAreValid(value: unknown, nowSeconds: number): value is SessionClaims {
  if (!value || typeof value !== "object") return false;
  const claims = value as Partial<SessionClaims>;
  if (
    claims.v !== SESSION_VERSION
    || claims.role !== "reviewer"
    || !Number.isSafeInteger(claims.iat)
    || !Number.isSafeInteger(claims.exp)
    || typeof claims.sid !== "string"
    || typeof claims.csrf !== "string"
    || !BASE64URL.test(claims.sid)
    || !BASE64URL.test(claims.csrf)
  ) return false;
  const issuedAt = claims.iat as number;
  const expiresAt = claims.exp as number;
  return claims.sid.length >= 32
    && claims.sid.length <= 128
    && claims.csrf.length === 43
    && issuedAt <= nowSeconds + MAXIMUM_CLOCK_SKEW_SECONDS
    && expiresAt > issuedAt
    && expiresAt - issuedAt <= MAXIMUM_SESSION_TTL_SECONDS;
}

export function newCsrfToken(): string {
  return randomBytes(32).toString("base64url");
}

export function accessTokensEqual(provided: string, expected: string): boolean {
  if (!provided || Buffer.byteLength(provided, "utf8") > MAXIMUM_SESSION_TOKEN_BYTES) return false;
  return equalStrings(provided, expected);
}

export function issueSession(
  secret: string,
  csrfToken: string,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const claims: SessionClaims = {
    v: SESSION_VERSION,
    role: "reviewer",
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
    sid: randomBytes(24).toString("base64url"),
    csrf: digest(csrfToken),
  };
  const encoded = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${encoded}.${hmac(secret, encoded).toString("base64url")}`;
}

export function verifySession(
  token: string | null | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): SessionVerification {
  if (!token) return { valid: false, reason: "missing" };
  if (Buffer.byteLength(token, "utf8") > MAXIMUM_SESSION_TOKEN_BYTES) {
    return { valid: false, reason: "malformed" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) return { valid: false, reason: "malformed" };
  const [encoded, signature] = parts;
  const payload = decodeBase64Url(encoded);
  const providedSignature = decodeBase64Url(signature);
  if (!payload || !providedSignature || providedSignature.byteLength !== 32) {
    return { valid: false, reason: "malformed" };
  }
  const expectedSignature = hmac(secret, encoded);
  if (!timingSafeEqual(providedSignature, expectedSignature)) {
    return { valid: false, reason: "tampered" };
  }

  let claims: unknown;
  try {
    claims = JSON.parse(payload.toString("utf8"));
  } catch {
    return { valid: false, reason: "malformed" };
  }
  if (!claimsAreValid(claims, nowSeconds)) return { valid: false, reason: "malformed" };
  if (claims.exp <= nowSeconds) return { valid: false, reason: "expired" };
  return { valid: true, claims };
}

export function csrfMatchesSession(
  claims: SessionClaims,
  cookieToken: string | null | undefined,
  headerToken: string | null | undefined,
): boolean {
  if (!cookieToken || !headerToken || cookieToken.length > 128 || headerToken.length > 128) return false;
  if (!BASE64URL.test(cookieToken) || !BASE64URL.test(headerToken)) return false;
  return equalStrings(cookieToken, headerToken) && equalStrings(digest(cookieToken), claims.csrf);
}
