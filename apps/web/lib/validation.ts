import type { CreateMissionInput, Persona } from "@/lib/types";

export type MissionFormErrors = Partial<
  Record<"website" | "repository" | "journey" | "persona" | "constraints", string>
>;

function parseHttpUrl(value: string): URL | undefined {
  try {
    const parsed = new URL(value);
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function validateMissionForm(values: {
  website: string;
  repository: string;
  journey: string;
  persona: Persona | "";
  constraints: string;
}): MissionFormErrors {
  const errors: MissionFormErrors = {};

  const websiteUrl = parseHttpUrl(values.website.trim());
  if (!websiteUrl) {
    errors.website = "Enter a complete HTTP or HTTPS website URL.";
  } else if (websiteUrl.protocol === "http:" && !isLocalHostname(websiteUrl.hostname)) {
    errors.website = "Use HTTPS for remote targets. HTTP is allowed only for local benchmarks.";
  }

  const repositoryUrl = parseHttpUrl(values.repository.trim());
  if (!repositoryUrl || repositoryUrl.protocol !== "https:") {
    errors.repository = "Enter a complete HTTPS GitHub repository URL.";
  } else {
    const hostname = repositoryUrl.hostname.toLowerCase();
    if (hostname !== "github.com" && !hostname.endsWith(".github.com")) {
      errors.repository = "The first release supports GitHub repositories only.";
    }
  }

  if (values.journey.trim().length < 20) {
    errors.journey = "Describe the user goal and success condition in at least 20 characters.";
  }

  if (!values.persona) {
    errors.persona = "Choose the accessibility perspective for this mission.";
  }

  if (values.constraints.length > 1_000) {
    errors.constraints = "Keep constraints under 1,000 characters.";
  }

  return errors;
}

export function buildCreateMissionInput(values: {
  website: string;
  repository: string;
  journey: string;
  persona: Persona;
  constraints: string;
  pullRequestPermission: boolean;
}): CreateMissionInput {
  return {
    website_url: values.website.trim(),
    repository_url: values.repository.trim(),
    journey: values.journey.trim(),
    persona: values.persona,
    constraints: values.constraints
      .split("\n")
      .map((constraint) => constraint.replace(/^[-•]\s*/, "").trim())
      .filter(Boolean),
    allow_pull_request: values.pullRequestPermission,
  };
}
