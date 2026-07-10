import { describe, expect, it } from "vitest";
import {
  allowedProxyTarget,
  fcAsyncInvocation,
  internalApiRoot,
  sameOriginMutationAllowed,
  UPSTREAM_REDIRECT_MODE,
} from "@/lib/proxy-policy";

describe("AccessForge proxy allowlist", () => {
  it("allows only the documented mission and artifact routes", () => {
    expect(allowedProxyTarget(["missions"], "GET")?.kind).toBe("api");
    expect(allowedProxyTarget(["missions", "m-1", "start"], "POST")?.kind).toBe("api");
    expect(allowedProxyTarget(["missions", "m-1", "events", "stream"], "GET")).toBeUndefined();
    expect(allowedProxyTarget(["artifacts", "missions", "m-1", "report.json"], "GET")?.kind).toBe("artifact");
    expect(allowedProxyTarget(["artifacts", "missions", "m-1"], "POST")).toBeUndefined();
    expect(allowedProxyTarget(["admin", "tokens"], "GET")).toBeUndefined();
    expect(allowedProxyTarget(["missions", "m-1", "delete"], "POST")).toBeUndefined();
  });

  it("fails closed on every upstream redirect", () => {
    expect(UPSTREAM_REDIRECT_MODE).toBe("error");
  });

  it("rejects cross-origin or unguarded state changes", () => {
    const url = "https://console.accessforge.dev/api/accessforge/missions/m-1/start";
    expect(sameOriginMutationAllowed(url, "POST", "https://console.accessforge.dev", "console.accessforge.dev", null, null, "1")).toBe(true);
    expect(sameOriginMutationAllowed(url, "POST", "https://evil.example", "console.accessforge.dev", null, null, "1")).toBe(false);
    expect(sameOriginMutationAllowed(url, "POST", "https://console.accessforge.dev", "console.accessforge.dev", null, null, null)).toBe(false);
    expect(sameOriginMutationAllowed(url, "POST", null, "console.accessforge.dev", null, null, "1")).toBe(false);
    expect(sameOriginMutationAllowed(url, "GET", null, null, null, null, null)).toBe(true);
  });

  it("accepts only credential-free HTTP internal API origins", () => {
    expect(internalApiRoot("http://api:8000")).toBe("http://api:8000/api/v1");
    expect(internalApiRoot("https://api.internal/api/v1/")).toBe("https://api.internal/api/v1");
    expect(internalApiRoot("https://user:secret@api.internal")).toBeUndefined();
    expect(internalApiRoot("file:///tmp/api")).toBeUndefined();
    expect(internalApiRoot("https://api.internal?redirect=elsewhere")).toBeUndefined();
  });

  it("enables Function Compute async invocation only for start and regenerate", () => {
    expect(fcAsyncInvocation(["missions", "mission-123", "start"], "POST", true, null, "generated")).toEqual({
      missionId: "mission-123",
      taskId: "mission-123",
      action: "start",
    });
    expect(fcAsyncInvocation(["missions", "mission-123", "regenerate"], "POST", true, "retry-key", "generated")?.taskId).toBe("retry-key");
    expect(fcAsyncInvocation(["missions", "mission-123", "approve"], "POST", true, null, "generated")).toBeUndefined();
    expect(fcAsyncInvocation(["missions", "mission-123", "start"], "POST", false, null, "generated")).toBeUndefined();
  });
});
