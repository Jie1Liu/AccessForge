"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Bot,
  BrainCircuit,
  Check,
  CircleDot,
  Clock3,
  CloudCog,
  Code2,
  ExternalLink,
  Eye,
  FileSearch,
  GitPullRequest,
  Hammer,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SquareTerminal,
  Wrench,
  Zap,
} from "lucide-react";
import { getMission } from "@/lib/api";
import { formatDuration, formatTokens } from "@/lib/format";
import type { Mission, MissionStage, StageKey } from "@/lib/types";
import { StatusBadge } from "@/components/status-badge";

const stageIcons: Record<StageKey, typeof Eye> = {
  explore: Eye,
  detect: FileSearch,
  diagnose: BrainCircuit,
  patch: Hammer,
  deploy: CloudCog,
  verify: ShieldCheck,
  approval: KeyRound,
  create_pr: GitPullRequest,
};

function StageCard({ stage, index, last }: { stage: MissionStage; index: number; last: boolean }) {
  const Icon = stageIcons[stage.key];
  const tokens = (stage.tokens?.input ?? 0) + (stage.tokens?.output ?? 0);
  return (
    <li className={`stage-row stage-${stage.status}`}>
      <div className="stage-rail" aria-hidden="true">
        <span className="stage-index">{stage.status === "completed" ? <Check size={15} /> : String(index + 1).padStart(2, "0")}</span>
        {!last ? <span className="stage-connector" /> : null}
      </div>
      <article className="stage-card">
        <div className="stage-card-main">
          <span className="stage-icon"><Icon size={19} aria-hidden="true" /></span>
          <div className="stage-copy">
            <div className="stage-title-row">
              <h3>{stage.name}</h3>
              <StatusBadge status={stage.status} />
            </div>
            <p>{stage.description}</p>
            {stage.result ? <div className="stage-result"><CircleDot size={14} aria-hidden="true" />{stage.result}</div> : null}
          </div>
        </div>
        <dl className="stage-metadata">
          <div><dt><Bot size={13} aria-hidden="true" />Model</dt><dd>{stage.model}</dd></div>
          <div><dt><Wrench size={13} aria-hidden="true" />Tools</dt><dd>{stage.toolCalls.length || "—"}</dd></div>
          <div><dt><Clock3 size={13} aria-hidden="true" />Latency</dt><dd>{formatDuration(stage.latencyMs)}</dd></div>
          <div><dt><Zap size={13} aria-hidden="true" />Tokens</dt><dd>{formatTokens(tokens || undefined)}</dd></div>
        </dl>
        {stage.toolCalls.length ? (
          <div className="tool-list" aria-label="Tool calls">
            {stage.toolCalls.map((tool) => <code key={tool}>{tool}</code>)}
          </div>
        ) : null}
      </article>
    </li>
  );
}

export function LiveMission({ initialMission }: { initialMission: Mission }) {
  const [mission, setMission] = useState(initialMission);
  const [refreshing, setRefreshing] = useState(false);
  const [connectionError, setConnectionError] = useState("");

  async function refresh() {
    setRefreshing(true);
    try {
      setMission(await getMission(mission.id, { forceLive: mission.dataMode === "live" }));
      setConnectionError("");
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : "Live updates are temporarily unavailable.");
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (mission.dataMode === "demo" || !["draft", "queued", "running"].includes(mission.status)) return;
    const interval = window.setInterval(refresh, 5_000);
    return () => window.clearInterval(interval);
    // mission status intentionally controls the polling lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission.id, mission.status]);

  const passedChecks = mission.verification.filter((check) => check.status === "passed").length;
  const verificationPassed = mission.verification.length > 0 && passedChecks === mission.verification.length;
  const recoveryEvent = mission.activity.find((event) => /reject|roll.?back/i.test(`${event.title} ${event.detail}`));

  return (
    <>
      <section className="mission-hero panel" aria-labelledby="mission-summary-title">
        <div className="mission-hero-main">
          <div className="mission-state-line">
            <StatusBadge status={mission.status} />
            <span className="live-connection"><span aria-hidden="true" />{mission.dataMode === "demo" ? "Evidence replay" : "Live stream"}</span>
          </div>
          <h2 id="mission-summary-title">{mission.journey}</h2>
          <div className="mission-context-list">
            <span><Activity size={14} aria-hidden="true" />{mission.currentStage}</span>
            {mission.branch ? <span><Code2 size={14} aria-hidden="true" />{mission.branch}</span> : null}
          </div>
        </div>
        <div className="mission-progress-block">
          <div className="progress-label"><span>Mission progress</span><strong>{mission.progress}%</strong></div>
          <div className="progress-track" role="progressbar" aria-label="Mission progress" aria-valuenow={mission.progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${mission.progress}%` }} />
          </div>
          <p>{mission.verification.length ? `${passedChecks} of ${mission.verification.length} verification checks passed` : "Verification checks pending"}</p>
        </div>
      </section>

      {connectionError ? <div className="inline-alert inline-alert-danger" role="alert">{connectionError}</div> : null}

      <div className="mission-layout">
        <section className="mission-graph" aria-labelledby="graph-title">
          <div className="section-heading-row">
            <div><p className="eyebrow">Agent orchestration</p><h2 id="graph-title">Live mission graph</h2></div>
            <button type="button" className="button button-secondary button-small" onClick={refresh} disabled={refreshing}>
              <RefreshCw className={refreshing ? "spin" : ""} size={15} aria-hidden="true" />
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>

          <ol className="stage-list">
            {mission.stages.map((stage, index) => (
              <StageCard key={stage.key} stage={stage} index={index} last={index === mission.stages.length - 1} />
            ))}
          </ol>
        </section>

        <aside className="mission-aside" aria-label="Mission telemetry and activity">
          <section className="panel telemetry-panel">
            <div className="panel-heading"><div><p className="eyebrow">Run telemetry</p><h2>Resource use</h2></div><SquareTerminal size={18} aria-hidden="true" /></div>
            <dl className="telemetry-grid">
              <div><dt>Elapsed</dt><dd>{formatDuration(mission.telemetry.elapsedMs)}</dd></div>
              <div><dt>Tool calls</dt><dd>{mission.telemetry.totalToolCalls ?? "—"}</dd></div>
              <div><dt>Total tokens</dt><dd>{formatTokens(mission.telemetry.totalTokens)}</dd></div>
              <div><dt>Est. cost</dt><dd>{mission.telemetry.estimatedCostUsd !== undefined ? `$${mission.telemetry.estimatedCostUsd.toFixed(2)}` : "—"}</dd></div>
            </dl>
          </section>

          {mission.dataMode === "demo" || recoveryEvent ? <section className="recovery-card" aria-labelledby="recovery-title">
            <div className="recovery-icon"><RotateCcw size={18} aria-hidden="true" /></div>
            <div>
              <p className="eyebrow">Autonomous recovery</p>
              <h2 id="recovery-title">{mission.dataMode === "demo" ? "Unsafe patch rejected" : "Validator recovery recorded"}</h2>
              <p>{mission.dataMode === "demo" ? "The first candidate removed the visible focus outline. Validator rolled it back and produced a safer repair." : recoveryEvent?.detail}</p>
              {mission.dataMode === "demo" ? <span className="recovery-status"><Check size={13} aria-hidden="true" />Recovered on attempt 2</span> : null}
            </div>
          </section> : null}

          <section className="panel activity-panel" aria-labelledby="activity-title">
            <div className="panel-heading"><div><p className="eyebrow">Audit trail</p><h2 id="activity-title">Recent activity</h2></div></div>
            {mission.activity.length ? (
              <ol className="activity-list">
                {mission.activity.map((event) => (
                  <li key={event.id} className={`activity-${event.tone}`}>
                    <span className="activity-marker" aria-hidden="true" />
                    <div><time>{event.timestamp}</time><strong>{event.title}</strong><p>{event.detail}</p></div>
                  </li>
                ))}
              </ol>
            ) : <p className="empty-copy">Activity will appear when the mission starts.</p>}
          </section>

          <section className="next-step-card">
            <div className="next-step-icon"><GitPullRequest size={20} aria-hidden="true" /></div>
            <div><p className="eyebrow">{verificationPassed ? "Ready for review" : "Mission evidence"}</p><h2>{verificationPassed ? "Verification contract passed" : "Evidence collection in progress"}</h2><p>{verificationPassed ? "Inspect the reported evidence and source diff before making a decision." : "Open the evidence center to inspect the API data available so far."}</p></div>
            <Link className="button button-primary" href={`/missions/${mission.id}/evidence`}>Open evidence <ArrowRight size={16} aria-hidden="true" /></Link>
            {mission.previewUrl ? <a href={mission.previewUrl} className="text-link" target="_blank" rel="noreferrer">Open isolated preview <ExternalLink size={14} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a> : null}
          </section>
        </aside>
      </div>
    </>
  );
}
