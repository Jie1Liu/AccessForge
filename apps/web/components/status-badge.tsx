import type { CheckStatus, MissionStatus, StageStatus } from "@/lib/types";
import { humanizeStatus } from "@/lib/format";

type Status = MissionStatus | StageStatus | CheckStatus;

const tones: Record<Status, string> = {
  draft: "neutral",
  queued: "neutral",
  running: "info",
  awaiting_approval: "warning",
  approved: "success",
  rejected: "danger",
  completed: "success",
  failed: "danger",
  pending: "neutral",
  blocked: "warning",
  passed: "success",
};

export function StatusBadge({ status, label }: { status: Status; label?: string }) {
  return (
    <span className={`status-badge status-${tones[status]}`}>
      <span className="status-dot" aria-hidden="true" />
      {label ?? humanizeStatus(status)}
    </span>
  );
}
