import { createDemoMission, demoActionResult, getDemoMission, getDemoMissions } from "@/lib/demo-data";
import { artifactProxyUrl, safeHttpUrl } from "@/lib/artifacts";
import { AUTH_REQUEST_HEADER, CSRF_HEADER, readBrowserCsrfToken } from "@/lib/auth/constants";
import type {
  ActivityEvent,
  CheckStatus,
  CreateMissionInput,
  DiffLine,
  Mission,
  MissionActionResult,
  MissionStage,
  MissionStatus,
  MissionSummary,
  Persona,
  Severity,
  StageKey,
} from "@/lib/types";

const configuredBase = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");
const API_ROOT = configuredBase
  ? configuredBase.startsWith("/")
    ? configuredBase
    : configuredBase.endsWith("/api/v1")
      ? configuredBase
      : `${configuredBase}/api/v1`
  : "/api/accessforge";
const usesSameOriginProxy = API_ROOT.startsWith("/api/accessforge");

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isDemoMode(): boolean {
  return !configuredBase;
}

async function demoDelay(milliseconds = 420): Promise<void> {
  if (typeof window !== "undefined") {
    await new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  }
}

function unwrap<T>(payload: T | { data: T }): T {
  if (payload && typeof payload === "object" && "data" in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const mutation = Boolean(init?.method && !["GET", "HEAD"].includes(init.method.toUpperCase()));
  const csrfToken = usesSameOriginProxy && mutation ? readBrowserCsrfToken() : undefined;

  try {
    const response = await fetch(`${API_ROOT}${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(usesSameOriginProxy && mutation
          ? {
              [AUTH_REQUEST_HEADER]: "1",
              ...(csrfToken ? { [CSRF_HEADER]: csrfToken } : {}),
            }
          : {}),
        ...init?.headers,
      },
      signal: controller.signal,
    });

    const payload = (await response.json().catch(() => undefined)) as
      | { detail?: string; title?: string; code?: string }
      | T
      | undefined;

    if (!response.ok) {
      const problem = payload as { detail?: string; title?: string; code?: string } | undefined;
      throw new ApiError(
        problem?.detail ?? problem?.title ?? `AccessForge API returned ${response.status}.`,
        response.status,
        problem?.code,
      );
    }

    if (payload === undefined) {
      throw new ApiError("The AccessForge API returned an empty response.", response.status);
    }

    return payload as T;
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

type WireObject = Record<string, unknown>;

function object(value: unknown): WireObject {
  return value && typeof value === "object" ? (value as WireObject) : {};
}

function string(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalizeStatus(value: unknown): MissionStatus {
  const status = string(value);
  if (["planning", "exploring", "detecting", "diagnosing", "patching", "deploying", "verifying", "creating_pr"].includes(status)) {
    return "running";
  }
  if (status === "cancelled") return "failed";
  if (["draft", "queued", "running", "awaiting_approval", "completed", "failed"].includes(status)) {
    return status as MissionStatus;
  }
  return "draft";
}

function stageKey(value: unknown): StageKey | undefined {
  const key = string(value);
  const aliases: Record<string, StageKey> = {
    planning: "explore",
    exploring: "explore",
    detecting: "detect",
    diagnosing: "diagnose",
    patching: "patch",
    deploying: "deploy",
    verifying: "verify",
    awaiting_approval: "approval",
    creating_pr: "create_pr",
    pull_request: "create_pr",
  };
  if (aliases[key]) return aliases[key];
  if (["explore", "detect", "diagnose", "patch", "deploy", "verify", "approval", "create_pr"].includes(key)) {
    return key as StageKey;
  }
  return undefined;
}

function missionTitle(raw: WireObject): string {
  return string(raw.title, "Accessibility repair mission");
}

export function normalizeSummary(value: unknown): MissionSummary {
  const raw = object(value);
  const issues = array(raw.issues);
  const current = stageKey(raw.current_stage);
  const rawStatus = normalizeStatus(raw.status);
  const approvalStatus = string(object(raw.approval).status);
  const status = approvalStatus === "approved" && rawStatus !== "completed"
    ? "approved"
    : approvalStatus === "rejected"
      ? "rejected"
      : rawStatus;
  return {
    id: string(raw.id, "unknown-mission"),
    name: missionTitle(raw),
    websiteUrl: string(raw.website_url),
    repository: string(raw.repository_url),
    status,
    progress: number(raw.progress),
    issueCount: issues.length || number(object(raw.metrics).issues_found),
    currentStage: current ? stageLabels[current] : string(raw.current_stage, "Planning"),
    updatedAt: string(raw.updated_at, new Date().toISOString()),
  };
}

const stageLabels: Record<StageKey, string> = {
  explore: "Explore",
  detect: "Detect",
  diagnose: "Diagnose",
  patch: "Patch",
  deploy: "Deploy",
  verify: "Verify",
  approval: "Human approval",
  create_pr: "Create PR",
};

const stageDescriptions: Record<StageKey, string> = {
  explore: "Replay the target journey in a real browser.",
  detect: "Fuse behavioral, DOM, and visual accessibility signals.",
  diagnose: "Trace each barrier to the responsible source.",
  patch: "Generate and test the smallest safe repair.",
  deploy: "Create an isolated preview deployment.",
  verify: "Replay the journey and check for regressions.",
  approval: "Wait for an evidence-backed human decision.",
  create_pr: "Publish the approved patch as a pull request.",
};

const orderedStages = Object.keys(stageLabels) as StageKey[];

function normalizeStages(raw: WireObject): MissionStage[] {
  const current = stageKey(raw.current_stage) ?? "explore";
  const currentIndex = orderedStages.indexOf(current);
  const missionStatus = normalizeStatus(raw.status);
  const approvalStatus = string(object(raw.approval).status);
  const events = array(raw.events).map(object);

  return orderedStages.map((key, index) => {
    const relevant = events.filter((event) => stageKey(event.stage) === key);
    const payloads = relevant.map((event) => object(event.payload));
    const tools = relevant
      .map((event) => string(event.tool) || string(object(event.payload).tool))
      .filter(Boolean);
    let status: MissionStage["status"] = "pending";
    if (missionStatus === "completed") status = "completed";
    else if (approvalStatus === "rejected") {
      if (key === "approval") status = "rejected";
      else if (index < orderedStages.indexOf("approval")) status = "completed";
      else status = "blocked";
    }
    else if (["draft", "queued"].includes(missionStatus)) status = "pending";
    else if (index < currentIndex) status = "completed";
    else if (index === currentIndex) status = missionStatus === "failed" ? "failed" : "running";

    return {
      key,
      name: stageLabels[key],
      description: stageDescriptions[key],
      status,
      model: relevant.map((event) => string(event.model) || string(object(event.payload).model)).find(Boolean) ?? "Pending route",
      toolCalls: [...new Set(tools)],
      latencyMs: relevant.reduce(
        (total, event, eventIndex) => total + number(event.latency_ms, number(payloads[eventIndex]?.latency_ms)),
        0,
      ) || undefined,
      tokens: {
        input: 0,
        output: relevant.reduce(
          (total, event, eventIndex) => total + number(event.tokens, number(payloads[eventIndex]?.tokens)),
          0,
        ),
      },
      result: relevant.length ? string(relevant.at(-1)?.message) : undefined,
    };
  });
}

function parseDiff(diff: string): DiffLine[] {
  let oldNumber = 0;
  let newNumber = 0;
  return diff.split("\n").map((content) => {
    const hunk = content.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (hunk) {
      oldNumber = Number(hunk[1]);
      newNumber = Number(hunk[2]);
      return { type: "context", content };
    }
    if (content.startsWith("+") && !content.startsWith("+++")) {
      return { type: "addition", newNumber: newNumber++, content: content.slice(1) };
    }
    if (content.startsWith("-") && !content.startsWith("---")) {
      return { type: "deletion", oldNumber: oldNumber++, content: content.slice(1) };
    }
    const line = { type: "context" as const, oldNumber, newNumber, content: content.replace(/^ /, "") };
    if (!content.startsWith("@@")) {
      oldNumber += 1;
      newNumber += 1;
    }
    return line;
  });
}

function checkStatus(value: unknown): CheckStatus {
  const status = string(value);
  return ["passed", "failed", "running", "pending"].includes(status)
    ? (status as CheckStatus)
    : "pending";
}

function evidenceLines(value: unknown): string[] {
  if (typeof value === "string") return value.split("\n");
  if (value && typeof value === "object") return JSON.stringify(value, null, 2).split("\n");
  return [];
}

function evidenceText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object") return JSON.stringify(value, null, 2);
  return undefined;
}

function firstEvidenceValue(packs: WireObject[], keys: string[]): unknown {
  for (const pack of packs) {
    const content = object(pack.content);
    for (const key of keys) {
      if (content[key] !== undefined && content[key] !== null) return content[key];
    }
  }
  return undefined;
}

const verificationNames: Record<string, string> = {
  code: "TypeScript, lint, and unit tests",
  accessibility: "Target accessibility rules",
  task: "Original user journey",
  visual: "Visual regression",
  security: "Security boundary checks",
};

function verificationDetail(layer: string, value: WireObject): string {
  if (layer === "code") {
    const checks = object(value.checks);
    const entries = Object.entries(checks).map(([name, result]) => `${name.replaceAll("_", " ")}: ${string(result, String(result))}`);
    return entries.join(" · ") || "Code check details have not been reported yet.";
  }
  if (layer === "accessibility") {
    if (typeof value.violations_before !== "number" || typeof value.violations_after !== "number") {
      return "Accessibility violation counts have not been reported yet.";
    }
    return `${value.violations_before} violations before · ${value.violations_after} after`;
  }
  if (layer === "task") {
    if (value.journey_completed === undefined) return "Journey completion has not been reported yet.";
    if (value.journey_completed !== true) return "The API reports that the target journey did not complete.";
    return typeof value.keyboard_steps === "number"
      ? `Journey completed in ${value.keyboard_steps} keyboard steps`
      : "The API reports that the target journey completed.";
  }
  if (layer === "visual") {
    if (typeof value.pixel_delta !== "number") return "Visual comparison metrics have not been reported yet.";
    const delta = value.pixel_delta * 100;
    const threshold = typeof value.threshold === "number" ? value.threshold * 100 : 0;
    return `${delta.toFixed(2)}% pixel delta${threshold ? ` · ${threshold.toFixed(2)}% threshold` : ""}`;
  }
  return "Verification layer completed.";
}

export function normalizeMission(value: unknown): Mission {
  const raw = object(value);
  const summary = normalizeSummary(raw);
  const issues = array(raw.issues).map(object);
  const firstIssue = issues[0] ?? {};
  const packs = array(raw.evidence_packs).map(object);
  const issuePack = packs.find((pack) => string(pack.kind) === "evidence_pack") ?? {};
  const tracePack = packs.find((pack) => string(pack.kind) === "interaction_trace") ?? {};
  const sourcePack = packs.find((pack) => string(pack.kind) === "source_mapping") ?? {};
  const comparisonPack = packs.find((pack) => string(pack.kind) === "visual_comparison") ?? {};
  const evidenceContent = object(issuePack.content);
  const traceContent = object(tracePack.content);
  const sourceContent = object(sourcePack.content);
  const comparisonContent = object(comparisonPack.content);
  const patch = object(raw.patch);
  const diff = string(patch.diff);
  const verification = object(raw.verification);
  const checks = array(verification.checks).map(object);
  const layers = object(verification.layers);
  const events = array(raw.events).map(object);
  const metrics = object(raw.metrics);
  const sourceFile = string(firstIssue.source_file) || string(sourceContent.file);
  const sourceLines = string(firstIssue.source_lines) || string(sourceContent.lines);
  const patchFiles = array(patch.files_changed).map((item) => string(item)).filter(Boolean);
  const hasPatch = Object.keys(patch).length > 0 && Boolean(
    string(patch.summary) || diff || patchFiles.length || number(patch.attempt),
  );
  const artifacts = packs.map((pack, index) => ({
    id: string(pack.id, `artifact-${index + 1}`),
    title: string(pack.title, "Untitled evidence artifact"),
    kind: string(pack.kind, "evidence"),
    beforeUrl: artifactProxyUrl(pack.before_url),
    afterUrl: artifactProxyUrl(pack.after_url),
    metadata: object(pack.content),
  })).filter((artifact) => artifact.beforeUrl || artifact.afterUrl);
  const beforeTreeValue = firstEvidenceValue(packs, [
    "accessibility_tree_before",
    "accessibility_tree",
    "before_tree",
  ]);
  const afterTreeValue = firstEvidenceValue(packs, [
    "accessibility_tree_after",
    "after_tree",
  ]);
  const observedBehavior = evidenceText(evidenceContent.behavioral_evidence) ?? evidenceText(firstIssue.description);
  const rootCause = evidenceText(evidenceContent.root_cause)
    ?? evidenceText(evidenceContent.diagnosis)
    ?? evidenceText(evidenceContent.dom_evidence);
  const beforeObservations = [
    evidenceText(evidenceContent.behavioral_evidence),
    evidenceText(evidenceContent.visual_evidence),
  ].filter((item): item is string => Boolean(item));
  const afterObservations = [
    evidenceText(comparisonContent.summary),
    evidenceText(comparisonContent.after_observation),
    evidenceText(comparisonContent.visual_evidence_after),
  ].filter((item): item is string => Boolean(item));
  const severity = string(firstIssue.severity);
  const hasIssue = Object.keys(firstIssue).length > 0;

  return {
    ...summary,
    dataMode: "live",
    journey: string(raw.journey, "No journey description was provided."),
    persona: string(raw.persona, "combined") as Persona,
    constraints: array(raw.constraints).map((item) => string(item)).filter(Boolean),
    pullRequestPermission: Boolean(raw.allow_pull_request),
    createdAt: string(raw.created_at, summary.updatedAt),
    branch: string(patch.branch) || undefined,
    previewUrl: safeHttpUrl(raw.preview_url),
    pullRequestUrl: safeHttpUrl(raw.pull_request_url, { httpsOnly: true }),
    stages: normalizeStages(raw),
    evidence: {
      issue: hasIssue ? {
        id: string(firstIssue.id) || undefined,
        title: string(firstIssue.title) || undefined,
        severity: (["critical", "serious", "moderate", "minor"].includes(severity) ? severity : undefined) as Severity | undefined,
        wcag: array(firstIssue.wcag).map((item) => string(item)).filter(Boolean),
        description: string(firstIssue.description) || undefined,
        userImpact: string(firstIssue.user_impact) || undefined,
        selector: string(firstIssue.selector) || undefined,
        sourceLocation: [sourceFile, sourceLines].filter(Boolean).join(":") || undefined,
      } : undefined,
      trace: (array(traceContent.steps).length ? array(traceContent.steps) : array(evidenceContent.trace)).map((entry, index) => {
        const item = object(entry);
        const result = string(item.result);
        const generatedDetail = item.condition
          ? string(item.condition)
          : item.key
            ? `${string(item.key)}${number(item.count) ? ` × ${number(item.count)}` : ""}`
            : result;
        return {
          id: string(item.id, `trace-${index}`),
          timestamp: string(item.timestamp, `Step ${number(item.step, index + 1)}`),
          action: string(item.action, "Observation"),
          target: string(item.target) || undefined,
          result: ["failure", "failed"].includes(result) ? "failure" : ["success", "ok", "passed"].includes(result) ? "success" : "observation",
          detail: string(item.detail, generatedDetail) || "No additional detail was reported.",
        };
      }),
      accessibilityTree: {
        before: evidenceLines(beforeTreeValue),
        after: evidenceLines(afterTreeValue),
      },
      observations: {
        before: beforeObservations,
        after: afterObservations,
      },
      reasoning: {
        observedBehavior,
        rootCause,
        repairRationale: hasPatch ? string(patch.summary) || undefined : undefined,
      },
      artifacts,
    },
    patch: hasPatch ? {
      id: string(patch.id, "pending-patch"),
      file: patchFiles[0] || undefined,
      additions: optionalNumber(patch.additions),
      deletions: optionalNumber(patch.deletions),
      rationale: string(patch.summary) || undefined,
      risk: (["low", "medium", "high"].includes(string(patch.risk)) ? string(patch.risk) : undefined) as NonNullable<Mission["patch"]>["risk"],
      diff: diff ? parseDiff(diff) : [],
    } : null,
    verification: checks.length
      ? checks.map((check, index) => ({
          id: string(check.id, `check-${index}`),
          name: string(check.name, "Verification check"),
          layer: (string(check.layer, "Code").replace(/^./, (letter) => letter.toUpperCase()) as Mission["verification"][number]["layer"]),
          status: checkStatus(check.status),
          detail: string(check.detail),
          durationMs: number(check.duration_ms) || undefined,
        }))
      : Object.entries(layers).map(([layer, layerValue]) => {
          const layerObject = object(layerValue);
          return {
            id: `check-${layer}`,
            name: verificationNames[layer] ?? `${layer} verification`,
            layer: (layer.replace(/^./, (letter) => letter.toUpperCase()) as Mission["verification"][number]["layer"]),
            status: (layerObject.passed === true ? "passed" : layerObject.passed === false ? "failed" : "pending") as CheckStatus,
            detail: verificationDetail(layer, layerObject),
          };
        }),
    activity: events.map((event, index): ActivityEvent => ({
      id: string(event.id, `event-${index}`),
      timestamp: new Date(string(event.created_at, new Date().toISOString())).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      title: string(event.type, "Mission event").replaceAll("_", " "),
      detail: string(event.message),
      tone: string(event.status) === "failed" ? "danger" : string(event.status) === "passed" ? "success" : "neutral",
    })),
    risks: array(raw.risks).flatMap((entry, index) => {
      const risk = object(entry);
      const level = string(risk.level);
      if (!["low", "medium", "high"].includes(level)) return [];
      return [{
        id: string(risk.id, `risk-${index + 1}`),
        title: string(risk.title, "Untitled reported risk"),
        detail: string(risk.detail),
        level: level as "low" | "medium" | "high",
        mitigated: risk.mitigated === true,
      }];
    }),
    telemetry: {
      elapsedMs: optionalNumber(metrics.elapsed_ms),
      totalToolCalls: optionalNumber(metrics.tool_calls),
      totalTokens: optionalNumber(metrics.total_tokens),
      estimatedCostUsd: optionalNumber(metrics.estimated_cost_usd),
    },
  };
}

function actionFromPayload(value: unknown, fallbackMessage: string): MissionActionResult {
  const raw = object(unwrap(value as WireObject | { data: WireObject }));
  if (string(raw.status) === "accepted" && string(raw.missionId)) {
    return {
      missionId: string(raw.missionId),
      status: "running",
      message: string(raw.message, fallbackMessage),
    };
  }
  const missionRaw = raw.mission ? object(raw.mission) : raw;
  const mission = normalizeSummary(missionRaw);
  const approvalStatus = string(object(missionRaw.approval).status);
  const actionStatus = approvalStatus === "approved"
    ? "approved"
    : approvalStatus === "rejected"
      ? "rejected"
      : mission.status;
  return {
    missionId: mission.id,
    status: actionStatus,
    message: string(raw.message, fallbackMessage),
    pullRequestUrl: string(missionRaw.pull_request_url) || undefined,
  };
}

export async function listMissions(): Promise<MissionSummary[]> {
  if (isDemoMode()) return getDemoMissions();
  const payload = await request<unknown>("/missions");
  const unwrapped = unwrap(payload as unknown[] | { data: unknown[] | WireObject });
  const items = Array.isArray(unwrapped) ? unwrapped : array(object(unwrapped).items);
  return items.map(normalizeSummary);
}

export async function getMission(id: string, options: { forceLive?: boolean } = {}): Promise<Mission> {
  if (isDemoMode() && !options.forceLive) return getDemoMission(id);
  const payload = await request<unknown>(`/missions/${encodeURIComponent(id)}`);
  return normalizeMission(unwrap(payload as WireObject | { data: WireObject }));
}

export async function createMission(input: CreateMissionInput): Promise<MissionSummary> {
  if (isDemoMode()) {
    await demoDelay();
    return createDemoMission(input);
  }
  const payload = await request<unknown>("/missions", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return normalizeSummary(unwrap(payload as WireObject | { data: WireObject }));
}

export async function startMission(id: string): Promise<MissionActionResult> {
  if (isDemoMode()) {
    await demoDelay(520);
    return demoActionResult(id, "running", "Mission started in the demonstration workspace.");
  }
  const payload = await request<unknown>(`/missions/${encodeURIComponent(id)}/start`, { method: "POST" });
  return actionFromPayload(payload, "Mission started.");
}

export async function approveMission(id: string, note?: string, options: { forceLive?: boolean } = {}): Promise<MissionActionResult> {
  if (isDemoMode() && !options.forceLive) {
    await demoDelay();
    return demoActionResult(id, "approved", "Patch approved. Pull request creation is now unlocked.");
  }
  const payload = await request<unknown>(`/missions/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
  return actionFromPayload(payload, "Patch approved.");
}

export async function rejectMission(id: string, note: string, options: { forceLive?: boolean } = {}): Promise<MissionActionResult> {
  if (isDemoMode() && !options.forceLive) {
    await demoDelay();
    return demoActionResult(id, "rejected", "Patch rejected and mission stopped at the approval gate.");
  }
  const payload = await request<unknown>(`/missions/${encodeURIComponent(id)}/reject`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
  return actionFromPayload(payload, "Patch rejected.");
}

export async function regenerateMission(id: string, instructions: string, options: { forceLive?: boolean } = {}): Promise<MissionActionResult> {
  if (isDemoMode() && !options.forceLive) {
    await demoDelay(640);
    return demoActionResult(id, "running", "Regeneration started with the reviewer instructions.");
  }
  const payload = await request<unknown>(`/missions/${encodeURIComponent(id)}/regenerate`, {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ instructions }),
  });
  return actionFromPayload(payload, "Patch regeneration started.");
}

export async function createPullRequest(id: string, title?: string, options: { forceLive?: boolean } = {}): Promise<MissionActionResult> {
  if (isDemoMode() && !options.forceLive) {
    await demoDelay(720);
    return demoActionResult(
      id,
      "completed",
      "Verified pull request created successfully.",
      "https://github.com/accessforge-labs/commerce-demo/pull/42",
    );
  }
  const payload = await request<unknown>(`/missions/${encodeURIComponent(id)}/create-pr`, {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
  return actionFromPayload(payload, "Pull request created.");
}
