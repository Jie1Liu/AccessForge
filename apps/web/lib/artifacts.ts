const UPSTREAM_ARTIFACT_PREFIX = "/api/v1/artifacts/";
const PROXY_ARTIFACT_PREFIX = "/api/accessforge/artifacts/";

function encodedArtifactKey(reference: string): string | undefined {
  let pathname: string;
  try {
    pathname = new URL(reference, "https://accessforge.invalid").pathname;
  } catch {
    return undefined;
  }

  const prefix = pathname.startsWith(UPSTREAM_ARTIFACT_PREFIX)
    ? UPSTREAM_ARTIFACT_PREFIX
    : pathname.startsWith(PROXY_ARTIFACT_PREFIX)
      ? PROXY_ARTIFACT_PREFIX
      : undefined;
  if (!prefix) return undefined;

  const rawSegments = pathname.slice(prefix.length).split("/");
  if (!rawSegments.length) return undefined;
  const encodedSegments: string[] = [];
  for (const rawSegment of rawSegments) {
    let segment: string;
    try {
      segment = decodeURIComponent(rawSegment);
    } catch {
      return undefined;
    }
    if (!segment || segment === "." || segment === ".." || segment.includes("\\") || segment.includes("\0")) {
      return undefined;
    }
    encodedSegments.push(encodeURIComponent(segment));
  }
  return encodedSegments.join("/");
}

export function artifactProxyUrl(reference: unknown): string | undefined {
  if (typeof reference !== "string" || !reference.trim()) return undefined;
  const key = encodedArtifactKey(reference.trim());
  return key ? `${PROXY_ARTIFACT_PREFIX}${key}` : undefined;
}

export function artifactDownloadUrl(proxyUrl: string): string {
  return `${proxyUrl}${proxyUrl.includes("?") ? "&" : "?"}download=1`;
}

export function isImageArtifact(proxyUrl: string): boolean {
  try {
    return /\.(?:png|jpe?g|webp|gif)$/i.test(new URL(proxyUrl, "https://accessforge.invalid").pathname);
  } catch {
    return false;
  }
}

export function safeHttpUrl(value: unknown, options: { httpsOnly?: boolean } = {}): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const parsed = new URL(value.trim());
    if (parsed.username || parsed.password) return undefined;
    if (options.httpsOnly ? parsed.protocol !== "https:" : !["http:", "https:"].includes(parsed.protocol)) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
