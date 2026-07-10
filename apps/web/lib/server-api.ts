import "server-only";

import { getDemoMission, getDemoMissions } from "@/lib/demo-data";
import { ApiError, isDemoMode, normalizeMission, normalizeSummary } from "@/lib/api";
import { internalApiRoot } from "@/lib/proxy-policy";
import type { Mission, MissionSummary } from "@/lib/types";

type WireObject = Record<string, unknown>;

function object(value: unknown): WireObject {
  return value && typeof value === "object" ? value as WireObject : {};
}

function unwrap(value: unknown): unknown {
  const raw = object(value);
  return "data" in raw ? raw.data : value;
}

async function serverRequest(path: string): Promise<unknown> {
  const root = internalApiRoot(process.env.API_INTERNAL_URL ?? "");
  if (!root) {
    throw new ApiError("API_INTERNAL_URL is required when the AccessForge console is in live mode.");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const headers = new Headers({ Accept: "application/json" });
  const bearer = process.env.ACCESSFORGE_API_BEARER_TOKEN;
  if (bearer) headers.set("Authorization", `Bearer ${bearer}`);

  try {
    const response = await fetch(`${root}${path}`, {
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => undefined) as WireObject | undefined;
    if (!response.ok) {
      throw new ApiError(
        typeof payload?.detail === "string" ? payload.detail : `AccessForge API returned ${response.status}.`,
        response.status,
        typeof payload?.code === "string" ? payload.code : undefined,
      );
    }
    if (payload === undefined) throw new ApiError("The AccessForge API returned an empty response.", response.status);
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("The AccessForge API did not respond within 15 seconds.");
    }
    throw new ApiError(error instanceof Error ? error.message : "Unable to reach the AccessForge API.");
  } finally {
    clearTimeout(timeout);
  }
}

export async function listMissionsForPage(): Promise<MissionSummary[]> {
  if (isDemoMode()) return getDemoMissions();
  const unwrapped = unwrap(await serverRequest("/missions"));
  const items = Array.isArray(unwrapped) ? unwrapped : Array.isArray(object(unwrapped).items) ? object(unwrapped).items as unknown[] : [];
  return items.map(normalizeSummary);
}

export async function getMissionForPage(id: string): Promise<Mission> {
  if (isDemoMode()) return getDemoMission(id);
  return normalizeMission(unwrap(await serverRequest(`/missions/${encodeURIComponent(id)}`)));
}
