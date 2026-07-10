import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EvidenceCenter } from "@/components/evidence-center";
import { ReviewWorkspace } from "@/components/review-workspace";
import { normalizeMission } from "@/lib/api";

function liveMission() {
  return normalizeMission({
    id: "live-truth-test",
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
  });
}

describe("live-mode evidence truthfulness", () => {
  it("renders pending API states instead of the built-in checkout narrative", () => {
    const evidence = render(<EvidenceCenter mission={liveMission()} />);
    expect(evidence.getByText("Visual artifacts pending")).toBeInTheDocument();
    expect(evidence.container.querySelector(".checkout-canvas")).toBeNull();
    expect(evidence.container.textContent).not.toMatch(/shipping address|document body|18 hours|200% zoom/i);
    evidence.unmount();

    const review = render(<ReviewWorkspace mission={liveMission()} />);
    expect(review.getByText("Repair candidate pending")).toBeInTheDocument();
    expect(review.getByText("Risk assessment data has not been supplied by the API.")).toBeInTheDocument();
    expect(review.container.querySelector(".preview-abstract")).toBeNull();
    expect(review.container.textContent).not.toMatch(/shipping address|document body|18 hours|200% zoom/i);
  });
});
