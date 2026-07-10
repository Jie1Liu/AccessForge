/** Exact JSON wire contract exposed by the FastAPI `/api/v1` routes. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export const MISSION_STAGES = [
  "draft",
  "plan",
  "explore",
  "detect",
  "diagnose",
  "patch",
  "deploy",
  "verify",
  "approval",
  "pull_request",
  "completed",
  "failed",
  "cancelled",
] as const;

export type MissionStage = (typeof MISSION_STAGES)[number] | string;

export type MissionStatus =
  | "draft"
  | "planning"
  | "exploring"
  | "detecting"
  | "diagnosing"
  | "patching"
  | "deploying"
  | "verifying"
  | "awaiting_approval"
  | "creating_pr"
  | "completed"
  | "failed"
  | "cancelled";

export type Persona = "keyboard-only" | "screen-reader" | "low-vision" | "combined";
export type Severity = "critical" | "serious" | "moderate" | "minor" | "unknown";

export interface CreateMissionInput {
  website_url: string;
  repository_url: string;
  journey: string;
  persona: Persona | string;
  constraints: string[];
  allow_pull_request: boolean;
}

export interface MissionIssue {
  id: string;
  rule_id: string;
  fingerprint: string;
  title: string;
  description: string;
  severity: Severity | string;
  status: string;
  selector: string | null;
  source_file: string | null;
  source_lines: string | null;
  user_impact: string;
  wcag: string[];
  created_at: string;
}

export interface MissionEvent {
  id: number;
  sequence: number;
  type: string;
  stage: MissionStage;
  message: string;
  payload: JsonObject;
  created_at: string;
}

export interface EvidenceRecord {
  id: string;
  issue_id: string | null;
  kind: string;
  title: string;
  content: JsonObject;
  /** Opaque same-origin artifact route; never a persisted presigned URL. */
  before_url: string | null;
  /** Opaque same-origin artifact route; never a persisted presigned URL. */
  after_url: string | null;
  created_at: string;
}

export interface PatchAttempt {
  [key: string]: JsonValue | undefined;
  attempt: number;
  status: "proposed" | "rejected" | "rejected_and_rolled_back" | "verified" | string;
  summary: string;
  branch: string;
  files_changed: JsonValue[];
  diff: string;
  risk: string;
  additions?: number;
  deletions?: number;
  rationale?: string;
  stat?: string;
  checks?: JsonObject;
  commit_sha?: string;
}

export interface VerificationLayer {
  passed: boolean;
  checks?: JsonValue;
  rationale?: string;
  journey_completed?: boolean;
  violations_before?: number;
  violations_after?: number;
  remaining_fingerprints?: JsonValue[];
}

export interface VerificationReport {
  passed: boolean;
  decision: string;
  reason?: string;
  layers: {
    code?: VerificationLayer;
    accessibility?: VerificationLayer;
    task?: VerificationLayer;
    visual?: VerificationLayer;
    [key: string]: VerificationLayer | undefined;
  };
}

export interface Approval {
  id: string;
  status: "pending" | "approved" | "rejected" | string;
  requested_at: string;
  resolved_at: string | null;
  note: string | null;
  actor: string | null;
}

export interface MissionMetrics {
  [key: string]: JsonValue | undefined;
  tool_calls?: number;
  total_tokens?: number;
  elapsed_ms?: number;
  estimated_cost_usd?: number;
  issues_found?: number;
  issues_fixed?: number;
  patch_attempts?: number;
  rollback_count?: number;
}

export interface Mission {
  id: string;
  title: string;
  status: MissionStatus;
  progress: number;
  created_at: string;
  updated_at: string;
  website_url: string;
  repository_url: string;
  journey: string;
  persona: Persona | string;
  constraints: string[];
  allow_pull_request: boolean;
  current_stage: MissionStage;
  issues: MissionIssue[];
  events: MissionEvent[];
  evidence_packs: EvidenceRecord[];
  patch: PatchAttempt | null;
  verification: VerificationReport | null;
  approval: Approval | null;
  preview_url: string | null;
  pull_request_url: string | null;
  metrics: MissionMetrics;
}

/** GET /missions returns a bare array by design; pagination uses limit/offset query params. */
export type MissionListResponse = Mission[];
export type MissionActionResponse = Mission;

export interface ApprovalAction {
  note?: string | null;
  actor?: string | null;
}

export interface RegenerateAction {
  instructions?: string | null;
}

export interface CreatePullRequestAction {
  title?: string | null;
  base_branch?: string | null;
}

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
}
