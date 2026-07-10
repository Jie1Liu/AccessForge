import { describe, expect, it } from "vitest";
import { buildCreateMissionInput, validateMissionForm } from "@/lib/validation";

describe("mission form validation", () => {
  it("rejects insecure URLs and vague journeys", () => {
    const errors = validateMissionForm({
      website: "http://shop.example.com",
      repository: "https://gitlab.com/acme/storefront",
      journey: "Fix checkout",
      persona: "",
      constraints: "",
    });

    expect(errors.website).toMatch(/HTTPS/);
    expect(errors.repository).toMatch(/GitHub/);
    expect(errors.journey).toBeTruthy();
    expect(errors.persona).toBeTruthy();
  });

  it("normalizes newline-delimited constraints", () => {
    const input = buildCreateMissionInput({
      website: " https://shop.example.com/checkout ",
      repository: " https://github.com/acme/storefront ",
      journey: "Complete checkout using only a keyboard and reach confirmation.",
      persona: "keyboard-only",
      constraints: "- Preserve visual design\n• Do not merge automatically\n",
      pullRequestPermission: true,
    });

    expect(input.constraints).toEqual([
      "Preserve visual design",
      "Do not merge automatically",
    ]);
    expect(input.website_url).toBe("https://shop.example.com/checkout");
  });

  it("allows HTTP only for local benchmark targets", () => {
    const localErrors = validateMissionForm({
      website: "http://127.0.0.1:4173/checkout",
      repository: "https://github.com/acme/benchmark",
      journey: "Complete the local checkout benchmark using only the keyboard.",
      persona: "keyboard-only",
      constraints: "",
    });
    const remoteErrors = validateMissionForm({
      website: "http://shop.example.com/checkout",
      repository: "https://github.com/acme/benchmark",
      journey: "Complete the remote checkout flow using only the keyboard.",
      persona: "keyboard-only",
      constraints: "",
    });

    expect(localErrors.website).toBeUndefined();
    expect(remoteErrors.website).toMatch(/HTTPS/);
  });
});
