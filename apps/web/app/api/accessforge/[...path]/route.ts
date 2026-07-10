import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { AUTH_REQUEST_HEADER } from "@/lib/auth/constants";
import {
  authenticateRequest,
  methodRequiresCsrf,
  requestCsrfIsValid,
} from "@/lib/auth/server";
import {
  allowedProxyTarget,
  fcAsyncInvocation,
  internalApiRoot,
  sameOriginMutationAllowed,
  UPSTREAM_REDIRECT_MODE,
} from "@/lib/proxy-policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_REQUEST_BYTES = 1_000_000;

function problem(status: number, code: string, detail: string): NextResponse {
  return NextResponse.json(
    { title: "AccessForge proxy error", status, code, detail },
    { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
  );
}

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }): Promise<Response> {
  // This check is intentionally repeated here even though proxy.ts protects the
  // route. Route-level authorization prevents an internal rewrite or future
  // matcher change from exposing upstream data, including authenticated GETs.
  const authentication = authenticateRequest(request);
  if (!authentication.ok) {
    return problem(authentication.status, authentication.code, authentication.detail);
  }
  if (methodRequiresCsrf(request.method) && !requestCsrfIsValid(request, authentication)) {
    return problem(403, "csrf_validation_failed", "The request could not be bound to this console session.");
  }

  const { path } = await context.params;
  const target = allowedProxyTarget(path, request.method);
  if (!target) return problem(404, "proxy_path_not_allowed", "This API path is not exposed by the web proxy.");

  if (!sameOriginMutationAllowed(
    request.url,
    request.method,
    request.headers.get("origin"),
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
    request.headers.get("x-forwarded-proto"),
    request.headers.get(AUTH_REQUEST_HEADER),
  )) {
    return problem(403, "cross_origin_write_blocked", "State-changing requests must originate from this AccessForge console.");
  }

  const apiRoot = internalApiRoot(process.env.API_INTERNAL_URL ?? "");
  if (!apiRoot) {
    return problem(503, "api_proxy_not_configured", "API_INTERNAL_URL is not configured for the AccessForge web server.");
  }

  const incomingUrl = new URL(request.url);
  const query = target.kind === "artifact"
    ? ""
    : incomingUrl.search;
  const upstreamUrl = `${apiRoot}/${target.encodedPath}${query}`;
  const headers = new Headers({ Accept: request.headers.get("accept") ?? "application/json" });
  const contentType = request.headers.get("content-type");
  const idempotencyKey = request.headers.get("idempotency-key");
  const lastEventId = request.headers.get("last-event-id");
  if (contentType) headers.set("Content-Type", contentType);
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  if (lastEventId) headers.set("Last-Event-ID", lastEventId);

  const fcInvocation = fcAsyncInvocation(
    path,
    request.method,
    process.env.ACCESSFORGE_FC_ASYNC === "true",
    idempotencyKey,
    crypto.randomUUID(),
  );
  if (fcInvocation) {
    headers.set("X-Fc-Invocation-Type", "Async");
    headers.set("X-Fc-Async-Task-Id", fcInvocation.taskId);
  }

  const bearer = target.kind === "artifact"
    ? process.env.ACCESSFORGE_ARTIFACT_BEARER_TOKEN
    : target.kind === "api"
      ? process.env.ACCESSFORGE_API_BEARER_TOKEN
      : undefined;
  if (bearer) headers.set("Authorization", `Bearer ${bearer}`);

  let body: ArrayBuffer | undefined;
  if (!["GET", "HEAD"].includes(request.method)) {
    const declaredLength = Number(request.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_REQUEST_BYTES) {
      return problem(413, "request_too_large", "The proxied request exceeds the one megabyte limit.");
    }
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_REQUEST_BYTES) {
      return problem(413, "request_too_large", "The proxied request exceeds the one megabyte limit.");
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), target.kind === "artifact" ? 30_000 : 20_000);
  try {
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: body?.byteLength ? body : undefined,
      cache: "no-store",
      redirect: UPSTREAM_REDIRECT_MODE,
      signal: controller.signal,
    });
    if (fcInvocation && upstream.status === 202) {
      return NextResponse.json(
        {
          missionId: fcInvocation.missionId,
          status: "accepted",
          message: fcInvocation.action === "start"
            ? "Mission execution was accepted by Function Compute."
            : "Patch regeneration was accepted by Function Compute.",
        },
        { status: 202, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const responseHeaders = new Headers();
    for (const name of ["content-type", "etag", "last-modified", "x-request-id"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("Cache-Control", "private, no-store");
    responseHeaders.set("X-Content-Type-Options", "nosniff");
    responseHeaders.set("Referrer-Policy", "no-referrer");

    if (target.kind === "artifact") {
      responseHeaders.set("Content-Security-Policy", "sandbox; default-src 'none'");
      const download = incomingUrl.searchParams.get("download") === "1";
      const disposition = upstream.headers.get("content-disposition");
      const returnedType = upstream.headers.get("content-type") ?? "";
      if (download) {
        const fallbackName = path.at(-1)?.replace(/[^A-Za-z0-9._-]/g, "-") || "accessforge-artifact";
        responseHeaders.set("Content-Disposition", disposition || `attachment; filename="${fallbackName}"`);
      }
      else if (returnedType.startsWith("image/")) responseHeaders.set("Content-Disposition", "inline");
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    const detail = error instanceof DOMException && error.name === "AbortError"
      ? "The upstream AccessForge service timed out."
      : "The upstream AccessForge service could not be reached.";
    return problem(502, "upstream_unavailable", detail);
  } finally {
    clearTimeout(timeout);
  }
}

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
