import { describe, expect, it } from "vitest";
import { normalizeMission } from "@/lib/api";

const baseMission = {
  id: "mission-live-1",
  title: "Repair account settings",
  status: "awaiting_approval",
  progress: 92,
  current_stage: "approval",
  website_url: "https://product.example/settings",
  repository_url: "https://github.com/acme/product",
  journey: "Update account settings using only the keyboard.",
  persona: "keyboard-only",
  constraints: [],
  allow_pull_request: true,
  created_at: "2026-07-09T10:00:00Z",
  updated_at: "2026-07-09T10:02:00Z",
  issues: [],
  evidence_packs: [],
  patch: null,
  verification: null,
  approval: { status: "pending" },
  events: [],
  metrics: {},
};

describe("live mission normalization", () => {
  it("does not invent evidence, patch, branch, risk, or unsafe links", () => {
    const mission = normalizeMission({
      ...baseMission,
      preview_url: "javascript:alert(1)",
      pull_request_url: "http://github.com/acme/product/pull/4",
    });

    expect(mission.dataMode).toBe("live");
    expect(mission.evidence.issue).toBeUndefined();
    expect(mission.evidence.trace).toEqual([]);
    expect(mission.evidence.accessibilityTree).toEqual({ before: [], after: [] });
    expect(mission.evidence.artifacts).toEqual([]);
    expect(mission.patch).toBeNull();
    expect(mission.branch).toBeUndefined();
    expect(mission.previewUrl).toBeUndefined();
    expect(mission.pullRequestUrl).toBeUndefined();
    expect(mission.risks).toEqual([]);
  });

  it("maps reported artifacts to the authenticated proxy without exposing upstream URLs", () => {
    const mission = normalizeMission({
      ...baseMission,
      issues: [{
        id: "issue-1",
        title: "Missing field label",
        severity: "serious",
        wcag: ["3.3.2"],
        description: "The API reported a missing programmatic label.",
        user_impact: "The field purpose is not announced.",
      }],
      evidence_packs: [{
        id: "evidence-1",
        kind: "visual_comparison",
        title: "Bounded visual comparison",
        before_url: "/api/v1/artifacts/missions/mission-live-1/before.png",
        after_url: "/api/v1/artifacts/missions/mission-live-1/after.png",
        content: { bounded_viewport: { width: 1440, height: 900 } },
      }],
      patch: {
        attempt: 2,
        summary: "Associate the reported field with its visible label.",
        files_changed: ["src/AccountForm.tsx"],
        additions: 2,
        deletions: 1,
        diff: "@@ -4,1 +4,2 @@\n-<input />\n+<label htmlFor=\"name\">Name</label>\n+<input id=\"name\" />",
      },
      verification: { passed: true, layers: { task: { passed: true, journey_completed: true } } },
      preview_url: "https://preview.example.dev/run",
      pull_request_url: "https://github.com/acme/product/pull/4",
    });

    expect(mission.evidence.artifacts[0].beforeUrl).toBe(
      "/api/accessforge/artifacts/missions/mission-live-1/before.png",
    );
    expect(mission.evidence.artifacts[0].afterUrl).toBe(
      "/api/accessforge/artifacts/missions/mission-live-1/after.png",
    );
    expect(mission.patch?.risk).toBeUndefined();
    expect(mission.patch?.file).toBe("src/AccountForm.tsx");
    expect(mission.previewUrl).toBe("https://preview.example.dev/run");
    expect(mission.pullRequestUrl).toBe("https://github.com/acme/product/pull/4");
  });
});
