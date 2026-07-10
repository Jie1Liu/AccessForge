"use client";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  ExternalLink,
  GitPullRequest,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  approveMission,
  createPullRequest,
  regenerateMission,
  rejectMission,
} from "@/lib/api";
import type { Mission, MissionStatus } from "@/lib/types";
import { DiffViewer } from "@/components/diff-viewer";
import { StatusBadge } from "@/components/status-badge";

type Decision = "approve" | "reject" | "regenerate" | "create-pr";

const decisionCopy: Record<Decision, { title: string; description: string; confirm: string }> = {
  approve: {
    title: "Approve this verified patch?",
    description: "Approval unlocks pull request creation. It does not merge or deploy the patch.",
    confirm: "Approve patch",
  },
  reject: {
    title: "Reject this patch?",
    description: "The mission stops at the human gate and the patch remains unpublished.",
    confirm: "Reject patch",
  },
  regenerate: {
    title: "Request another repair?",
    description: "AccessForge will preserve this evidence, roll back the candidate, and re-enter diagnosis.",
    confirm: "Regenerate patch",
  },
  "create-pr": {
    title: "Create a pull request?",
    description: "The verified branch will be published for team review. Automatic merging is never permitted.",
    confirm: "Create pull request",
  },
};

export function ReviewWorkspace({ mission }: { mission: Mission }) {
  const [status, setStatus] = useState<MissionStatus>(mission.status);
  const [decision, setDecision] = useState<Decision>();
  const [note, setNote] = useState("");
  const [processing, setProcessing] = useState(false);
  const [actionError, setActionError] = useState("");
  const [message, setMessage] = useState("");
  const [pullRequestUrl, setPullRequestUrl] = useState(mission.pullRequestUrl);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  function openDecision(next: Decision) {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setDecision(next);
    setNote(next === "create-pr"
      ? mission.dataMode === "demo"
        ? "fix(a11y): restore focus after shipping address dialog"
        : `fix(accessibility): ${mission.name}`
      : "");
    setActionError("");
  }

  function closeDecision() {
    if (processing) return;
    setDecision(undefined);
    window.setTimeout(() => previousFocusRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (decision) closeButtonRef.current?.focus();
  }, [decision]);

  useEffect(() => {
    if (!decision) return;
    const application = document.querySelector<HTMLElement>(".app-shell");
    application?.setAttribute("inert", "");
    application?.setAttribute("aria-hidden", "true");
    return () => {
      application?.removeAttribute("inert");
      application?.removeAttribute("aria-hidden");
    };
  }, [decision]);

  function trapDialogFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDecision();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), a[href]',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function submitDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision) return;
    const requiresDetail = decision === "reject" || decision === "regenerate";
    if (requiresDetail && note.trim().length < 10) {
      setActionError("Add at least 10 characters so the agent can act on your feedback.");
      return;
    }

    setProcessing(true);
    setActionError("");
    const liveOptions = { forceLive: mission.dataMode === "live" };
    try {
      const result =
        decision === "approve"
          ? await approveMission(mission.id, note.trim() || undefined, liveOptions)
          : decision === "reject"
            ? await rejectMission(mission.id, note.trim(), liveOptions)
            : decision === "regenerate"
              ? await regenerateMission(mission.id, note.trim(), liveOptions)
              : await createPullRequest(mission.id, note.trim() || undefined, liveOptions);
      setStatus(result.status);
      setMessage(result.message);
      setPullRequestUrl(result.pullRequestUrl ?? pullRequestUrl);
      setProcessing(false);
      setDecision(undefined);
      window.setTimeout(() => previousFocusRef.current?.focus(), 0);
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : "The review action could not be completed.");
      setProcessing(false);
    }
  }

  const passed = mission.verification.filter((check) => check.status === "passed").length;
  const verificationPassed = mission.verification.length > 0 && passed === mission.verification.length;
  const hasReviewablePatch = Boolean(mission.patch?.diff.length);
  const canApprove = status === "awaiting_approval" && verificationPassed && hasReviewablePatch;
  const readyForPr = status === "approved" && mission.pullRequestPermission;
  const gateReason = !hasReviewablePatch
    ? "Approval is locked until the API supplies a reviewable source diff."
    : !verificationPassed
    ? "Approval is locked until every verification check passes."
    : status !== "awaiting_approval" && status !== "approved"
      ? `Approval is unavailable while the mission is ${status.replaceAll("_", " ")}.`
      : status === "approved" && !mission.pullRequestPermission
        ? "Pull request creation was not authorized for this mission."
        : "";
  const isDemo = mission.dataMode === "demo";
  const liveRationale = [
    { title: "Observed behavior", detail: mission.evidence.reasoning.observedBehavior },
    { title: "DOM / diagnosis evidence", detail: mission.evidence.reasoning.rootCause },
    { title: "Mapped source", detail: mission.evidence.issue?.sourceLocation },
    { title: "Patch rationale", detail: mission.patch?.rationale },
  ].filter((item): item is { title: string; detail: string } => Boolean(item.detail));
  const changedLines = mission.patch?.additions !== undefined && mission.patch.deletions !== undefined
    ? mission.patch.additions + mission.patch.deletions
    : undefined;

  return (
    <div className="review-layout">
      <div className="review-main">
        {message ? (
          <div className="success-banner" role="status">
            <CheckCircle2 size={18} aria-hidden="true" />
            <div><strong>{message}</strong>{pullRequestUrl ? <a href={pullRequestUrl} target="_blank" rel="noreferrer">Open pull request <ExternalLink size={14} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a> : null}</div>
          </div>
        ) : null}

        <section className="review-summary panel" aria-labelledby="review-summary-title">
          <div>
            <p className="eyebrow">Human approval gate</p>
            <h2 id="review-summary-title">{isDemo ? "A minimal repair with a complete proof chain" : mission.patch ? "Review the API-reported repair candidate" : "Repair candidate pending"}</h2>
            <p>{mission.patch?.rationale ?? "The API has not supplied a patch summary yet."}</p>
          </div>
          <div className="review-summary-stats">
            <div><strong>{changedLines ?? "—"}</strong><span>{changedLines === undefined ? "line count not reported" : "changed lines"}</span></div>
            <div><strong>{passed}/{mission.verification.length}</strong><span>checks passed</span></div>
            <div><strong>{mission.patch?.risk ?? "—"}</strong><span>{mission.patch?.risk ? "patch risk" : "risk not reported"}</span></div>
          </div>
        </section>

        <div className="section-heading-row review-diff-heading"><div><p className="eyebrow">Proposed change</p><h2>Source diff</h2></div>{mission.branch ? <span className="branch-pill">{mission.branch}</span> : null}</div>
        {mission.patch?.diff.length ? <DiffViewer patch={mission.patch} /> : <div className="panel review-pending"><Code2 size={22} aria-hidden="true" /><h3>Source diff pending</h3><p>{mission.patch ? "A patch summary was reported, but the API did not include diff content." : "The API has not supplied a repair patch for review."}</p></div>}

        <section className="review-rationale panel" aria-labelledby="rationale-title">
          <div className="panel-heading"><div><p className="eyebrow">Agent evidence</p><h2 id="rationale-title">{isDemo ? "Why this repair is safe" : "Reported reasoning and source evidence"}</h2></div><ShieldCheck size={20} aria-hidden="true" /></div>
          {isDemo ? <ol>
            <li><span>1</span><div><strong>Behavior reproduced</strong><p>Focus moved to the document body every time the shipping address dialog closed.</p></div></li>
            <li><span>2</span><div><strong>Source mapped</strong><p>The unmount path in <code>{mission.patch?.file}</code> did not preserve the opening trigger.</p></div></li>
            <li><span>3</span><div><strong>Scope constrained</strong><p>The accepted patch changes one component and preserves layout, interaction styling, and public API.</p></div></li>
          </ol> : liveRationale.length ? <ol>{liveRationale.map((item, index) => (
            <li key={item.title}><span>{index + 1}</span><div><strong>{item.title}</strong><p>{item.detail}</p></div></li>
          ))}</ol> : <p className="empty-copy">No diagnosis, source mapping, or patch rationale has been supplied by the API.</p>}
        </section>
      </div>

      <aside className="review-aside" aria-label="Review controls">
        <section className="decision-card panel" aria-labelledby="decision-title">
          <div className="decision-status"><StatusBadge status={status} /></div>
          <h2 id="decision-title">Review decision</h2>
          <p>{canApprove || readyForPr ? "The review gate is ready. Your decision is recorded in the mission audit trail." : "The review gate remains locked while required API evidence is pending."}</p>

          <div className="decision-actions">
            {readyForPr ? (
              <button type="button" className="button button-primary button-full" onClick={() => openDecision("create-pr")}>
                <GitPullRequest size={17} aria-hidden="true" />Create pull request
              </button>
            ) : (
              <button type="button" className="button button-primary button-full" onClick={() => openDecision("approve")} disabled={!canApprove} aria-describedby={gateReason ? "review-gate-reason" : undefined}>
                <Check size={17} aria-hidden="true" />Approve patch
              </button>
            )}
            <button type="button" className="button button-secondary button-full" onClick={() => openDecision("regenerate")} disabled={status === "completed"}>
              <RefreshCw size={16} aria-hidden="true" />Request regeneration
            </button>
            <button type="button" className="button button-danger-quiet button-full" onClick={() => openDecision("reject")} disabled={status === "rejected" || status === "completed"}>
              <XCircle size={16} aria-hidden="true" />Reject patch
            </button>
          </div>
          {gateReason ? <p id="review-gate-reason" className="gate-reason"><AlertTriangle size={13} aria-hidden="true" />{gateReason}</p> : null}
          <div className="decision-policy"><ShieldCheck size={16} aria-hidden="true" /><span><strong>Protected operation</strong><small>AccessForge can create a PR. It cannot merge one.</small></span></div>
        </section>

        {mission.previewUrl ? (
          <section className={`preview-card ${isDemo ? "" : "preview-card-live"}`} aria-labelledby="preview-title">
            {isDemo ? <div className="preview-abstract" aria-hidden="true"><div /><div /><span className="preview-focus" /></div> : <div className="live-preview-icon" aria-hidden="true"><ExternalLink size={24} /></div>}
            <div><p className="eyebrow">API-reported preview</p><h2 id="preview-title">Test the repair yourself</h2><p>{isDemo ? "Demo preview expires in 18 hours." : "This preview URL was supplied by the orchestrator; no expiration policy was reported."}</p>
              <a className="button button-secondary button-full" href={mission.previewUrl} target="_blank" rel="noreferrer">Open preview <ExternalLink size={15} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a>
            </div>
          </section>
        ) : null}

        <section className="panel risk-panel" aria-labelledby="risk-title">
          <div className="panel-heading"><div><p className="eyebrow">Residual risk</p><h2 id="risk-title">Risk assessment</h2></div><AlertTriangle size={18} aria-hidden="true" /></div>
          {mission.risks.length ? <ul>{mission.risks.map((risk) => (
            <li key={risk.id}><span className={`risk-level risk-${risk.level}`}>{risk.level}</span><div><strong>{risk.title}</strong><p>{risk.detail}</p>{risk.mitigated ? <small><Check size={12} aria-hidden="true" />Mitigated by verification</small> : <small className="risk-open"><AlertTriangle size={12} aria-hidden="true" />Review recommended</small>}</div></li>
          ))}</ul> : <p className="empty-copy">{isDemo ? "No residual risks have been recorded." : "Risk assessment data has not been supplied by the API."}</p>}
        </section>
      </aside>

      {decision && typeof document !== "undefined" ? createPortal(
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDecision(); }}>
          <div ref={dialogRef} className="decision-dialog" role="dialog" aria-modal="true" aria-label={decisionCopy[decision].title} aria-describedby="dialog-description" onKeyDown={trapDialogFocus}>
            <header>
              <span className={`dialog-icon dialog-${decision}`}>{decision === "approve" || decision === "create-pr" ? <CheckCircle2 size={21} aria-hidden="true" /> : decision === "regenerate" ? <RefreshCw size={21} aria-hidden="true" /> : <XCircle size={21} aria-hidden="true" />}</span>
              <div><h2>{decisionCopy[decision].title}</h2><p id="dialog-description">{decisionCopy[decision].description}</p></div>
              <button ref={closeButtonRef} type="button" className="icon-button" onClick={closeDecision} aria-label="Close review dialog" disabled={processing}><X size={19} /></button>
            </header>
            <form onSubmit={submitDecision}>
              <div className="field-group">
                <label htmlFor="review-note">{decision === "create-pr" ? "Pull request title" : decision === "approve" ? "Reviewer note (optional)" : "Instructions for the agent"}</label>
                <textarea id="review-note" rows={4} value={note} onChange={(event) => { setNote(event.target.value); setActionError(""); }} required={decision === "reject" || decision === "regenerate"} aria-invalid={Boolean(actionError)} aria-describedby={actionError ? "dialog-error" : "dialog-note-hint"} />
                <p id="dialog-note-hint" className="field-hint">This note becomes part of the immutable mission audit trail.</p>
                {actionError ? <p id="dialog-error" className="field-error" role="alert">{actionError}</p> : null}
              </div>
              <footer><button type="button" className="button button-secondary" onClick={closeDecision} disabled={processing}>Cancel</button><button type="submit" className={`button ${decision === "reject" ? "button-danger" : "button-primary"}`} disabled={processing}>{processing ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : null}{processing ? "Working…" : decisionCopy[decision].confirm}</button></footer>
            </form>
          </div>
        </div>,
        document.body,
      ) : null}

      <div className="sr-only" aria-live="polite">{message}</div>
    </div>
  );
}
