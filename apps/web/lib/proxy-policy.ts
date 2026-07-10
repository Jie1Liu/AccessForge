export type ProxyKind = "api" | "artifact" | "public";

export interface AllowedProxyTarget {
  kind: ProxyKind;
  encodedPath: string;
}

export interface FcAsyncInvocation {
  missionId: string;
  taskId: string;
  action: "start" | "regenerate";
}

export const UPSTREAM_REDIRECT_MODE = "error" as const;

const missionActions = new Set(["start", "approve", "reject", "regenerate", "create-pr"]);

function encodeSafeSegments(segments: string[]): string | undefined {
  if (!segments.length) return undefined;
  const encoded: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === "." || segment === ".." || segment.includes("\\") || segment.includes("\0")) {
      return undefined;
    }
    encoded.push(encodeURIComponent(segment));
  }
  return encoded.join("/");
}

export function allowedProxyTarget(segments: string[], method: string): AllowedProxyTarget | undefined {
  const verb = method.toUpperCase();
  const encodedPath = encodeSafeSegments(segments);
  if (!encodedPath) return undefined;

  if (segments[0] === "artifacts") {
    return segments.length > 1 && ["GET", "HEAD"].includes(verb)
      ? { kind: "artifact", encodedPath }
      : undefined;
  }

  if (["health", "ready"].includes(segments[0])) {
    return segments.length === 1 && verb === "GET"
      ? { kind: "public", encodedPath }
      : undefined;
  }

  if (segments[0] !== "missions") return undefined;
  const allowed =
    (segments.length === 1 && ["GET", "POST"].includes(verb)) ||
    (segments.length === 2 && verb === "GET") ||
    (segments.length === 3 && verb === "POST" && missionActions.has(segments[2])) ||
    (segments.length === 3 && verb === "GET" && segments[2] === "events");
  return allowed ? { kind: "api", encodedPath } : undefined;
}

export function sameOriginMutationAllowed(
  requestUrl: string,
  method: string,
  origin: string | null,
  host: string | null,
  forwardedHost: string | null,
  forwardedProto: string | null,
  requestGuard: string | null,
): boolean {
  if (["GET", "HEAD"].includes(method.toUpperCase())) return true;
  if (requestGuard !== "1" || !origin) return false;
  try {
    const request = new URL(requestUrl);
    const effectiveHost = (forwardedHost ?? host)?.split(",")[0]?.trim();
    if (!effectiveHost) return false;
    const effectiveProtocol = forwardedProto?.split(",")[0]?.trim() || request.protocol.replace(":", "");
    const expectedOrigin = `${effectiveProtocol}://${effectiveHost}`;
    return new URL(origin).origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

export function internalApiRoot(value: string): string | undefined {
  const trimmed = value.trim().replace(/\/$/, "");
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) return undefined;
    return parsed.pathname.endsWith("/api/v1") ? parsed.toString().replace(/\/$/, "") : `${parsed.toString().replace(/\/$/, "")}/api/v1`;
  } catch {
    return undefined;
  }
}

function fcTaskId(value: string | null | undefined, fallback: string): string {
  const normalized = (value ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "-")
    .slice(0, 128);
  return normalized || fallback;
}

export function fcAsyncInvocation(
  segments: string[],
  method: string,
  enabled: boolean,
  idempotencyKey: string | null,
  generatedId: string,
): FcAsyncInvocation | undefined {
  if (!enabled || method.toUpperCase() !== "POST" || segments.length !== 3 || segments[0] !== "missions") {
    return undefined;
  }
  const action = segments[2];
  if (action !== "start" && action !== "regenerate") return undefined;
  return {
    missionId: segments[1],
    action,
    taskId: action === "start"
      ? fcTaskId(segments[1], generatedId)
      : fcTaskId(idempotencyKey, generatedId),
  };
}
