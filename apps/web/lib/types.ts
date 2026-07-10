export type MissionStatus =
  | "draft"
  | "queued"
  | "running"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "completed"
  | "failed";

export type StageStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "rejected"
  | "blocked";

export type StageKey =
  | "explore"
  | "detect"
  | "diagnose"
  | "patch"
  | "deploy"
  | "verify"
  | "approval"
  | "create_pr";

export type Persona =
  | "keyboard-only"
  | "screen-reader"
  | "low-vision"
  | "combined";

export type Severity = "critical" | "serious" | "moderate" | "minor";

export type CheckStatus = "passed" | "failed" | "running" | "pending";

export interface TokenUsage {
  input: number;
  output: number;
}

export interface MissionStage {
  key: StageKey;
  name: string;
  description: string;
  status: StageStatus;
  model: string;
  toolCalls: string[];
  latencyMs?: number;
  tokens?: TokenUsage;
  result?: string;
}

export interface MissionSummary {
  id: string;
  name: string;
  websiteUrl: string;
  repository: string;
  status: MissionStatus;
  progress: number;
  issueCount: number;
  currentStage: string;
  updatedAt: string;
}

export interface AccessibilityIssue {
  id?: string;
  title?: string;
  severity?: Severity;
  wcag: string[];
  description?: string;
  userImpact?: string;
  selector?: string;
  sourceLocation?: string;
}

export interface TraceEvent {
  id: string;
  timestamp: string;
  action: string;
  target?: string;
  result: "success" | "failure" | "observation";
  detail: string;
}

export interface DiffLine {
  type: "context" | "addition" | "deletion";
  oldNumber?: number;
  newNumber?: number;
  content: string;
}

export interface Patch {
  id: string;
  file?: string;
  additions?: number;
  deletions?: number;
  rationale?: string;
  risk?: "low" | "medium" | "high";
  diff: DiffLine[];
}

export interface VerificationCheck {
  id: string;
  name: string;
  layer: "Code" | "Accessibility" | "Task" | "Visual" | "Security";
  status: CheckStatus;
  detail: string;
  durationMs?: number;
}

export interface EvidencePack {
  issue?: AccessibilityIssue;
  trace: TraceEvent[];
  accessibilityTree: {
    before: string[];
    after: string[];
  };
  observations: {
    before: string[];
    after: string[];
  };
  reasoning: {
    observedBehavior?: string;
    rootCause?: string;
    repairRationale?: string;
  };
  artifacts: EvidenceArtifact[];
}

export interface EvidenceArtifact {
  id: string;
  title: string;
  kind: string;
  beforeUrl?: string;
  afterUrl?: string;
  metadata: Record<string, unknown>;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  title: string;
  detail: string;
  tone: "neutral" | "success" | "warning" | "danger";
}

export interface RiskItem {
  id: string;
  title: string;
  detail: string;
  level: "low" | "medium" | "high";
  mitigated: boolean;
}

export interface Mission extends MissionSummary {
  dataMode: "demo" | "live";
  journey: string;
  persona: Persona;
  constraints: string[];
  pullRequestPermission: boolean;
  createdAt: string;
  branch?: string;
  previewUrl?: string;
  pullRequestUrl?: string;
  stages: MissionStage[];
  evidence: EvidencePack;
  patch: Patch | null;
  verification: VerificationCheck[];
  activity: ActivityEvent[];
  risks: RiskItem[];
  telemetry: {
    elapsedMs?: number;
    totalToolCalls?: number;
    totalTokens?: number;
    estimatedCostUsd?: number;
  };
}

export interface CreateMissionInput {
  website_url: string;
  repository_url: string;
  journey: string;
  persona: Persona;
  constraints: string[];
  allow_pull_request: boolean;
}

export interface MissionActionInput {
  note?: string;
  title?: string;
}

export interface MissionActionResult {
  missionId: string;
  status: MissionStatus;
  message: string;
  pullRequestUrl?: string;
}

export interface ApiEnvelope<T> {
  data: T;
  request_id?: string;
}
