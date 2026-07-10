"use client";

import Image from "next/image";
import { KeyboardEvent, useState } from "react";
import {
  Accessibility,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Clock3,
  Code2,
  Download,
  FileJson2,
  Footprints,
  ImageIcon,
  ScanSearch,
} from "lucide-react";
import type { EvidenceArtifact, Mission } from "@/lib/types";
import { artifactDownloadUrl, isImageArtifact } from "@/lib/artifacts";
import { formatDuration } from "@/lib/format";
import { DiffViewer } from "@/components/diff-viewer";
import { StatusBadge } from "@/components/status-badge";

const tabs = [
  { id: "overview", label: "Before & after", icon: ScanSearch },
  { id: "trace", label: "Interaction trace", icon: Footprints },
  { id: "tree", label: "Accessibility tree", icon: Accessibility },
  { id: "source", label: "Source diff", icon: Code2 },
  { id: "verification", label: "Verification", icon: CheckCircle2 },
] as const;

type TabId = (typeof tabs)[number]["id"];

function PendingEvidence({ title, description }: { title: string; description: string }) {
  return (
    <div className="empty-state evidence-pending">
      <ScanSearch size={24} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}

function DemoBrowserEvidence({ state, observations }: { state: "before" | "after"; observations: string[] }) {
  const after = state === "after";
  return (
    <figure className={`browser-evidence browser-${state}`}>
      <div className="browser-titlebar" aria-hidden="true">
        <span /><span /><span />
        <div>commerce-demo.accessforge.dev/checkout</div>
      </div>
      <div className="checkout-canvas" role="img" aria-label={after ? "Demo after repair: focus visibly returns to Change shipping address" : "Demo before repair: no control is focused after the dialog closes"}>
        <div className="checkout-topline"><span>Checkout</span><span>Secure payment</span></div>
        <div className="checkout-columns">
          <div className="checkout-form-preview">
            <span className="skeleton-label" />
            <span className="skeleton-input" />
            <div className="address-row">
              <span><b>Shipping address</b><small>320 Market Street, San Francisco</small></span>
              <span className={`mock-change-button ${after ? "mock-focused" : ""}`}>Change shipping address</span>
            </div>
            <span className="skeleton-label short" />
            <span className="skeleton-input" />
            <span className="mock-primary">Continue to payment</span>
          </div>
          <div className="order-summary-preview"><span /><span /><span /><b /></div>
        </div>
        {!after ? <div className="focus-lost-callout"><AlertTriangle size={15} aria-hidden="true" />Focus moved to document body</div> : <div className="focus-restored-callout"><Check size={15} aria-hidden="true" />Focus restored to trigger</div>}
      </div>
      <figcaption>
        <div><span className={`comparison-label comparison-${state}`}>{after ? "After repair" : "Before repair"}</span><strong>{after ? "Journey continues in place" : "Keyboard context is lost"}</strong></div>
        <ul>{observations.slice(0, 2).map((item) => <li key={item}>{item}</li>)}</ul>
      </figcaption>
    </figure>
  );
}

interface VisualArtifact {
  artifact: EvidenceArtifact;
  state: "before" | "after";
  url: string;
}

function artifactMetadata(artifact: EvidenceArtifact): string | undefined {
  const value = artifact.metadata.bounded_viewport ?? artifact.metadata.viewport;
  if (!value) return undefined;
  return typeof value === "string" ? value : JSON.stringify(value);
}

function ArtifactFigure({ item }: { item: VisualArtifact }) {
  const metadata = artifactMetadata(item.artifact);
  return (
    <figure className="artifact-figure">
      <div className="artifact-image-wrap">
        <Image
          src={item.url}
          alt={`${item.state === "before" ? "Before" : "After"} evidence artifact: ${item.artifact.title}`}
          width={1440}
          height={900}
          sizes="(max-width: 960px) 100vw, 45vw"
          unoptimized
        />
      </div>
      <figcaption>
        <div><span className={`comparison-label comparison-${item.state}`}>{item.state}</span><strong>{item.artifact.title}</strong></div>
        {metadata ? <code>{metadata}</code> : null}
        <a href={artifactDownloadUrl(item.url)}><Download size={13} aria-hidden="true" />Download artifact</a>
      </figcaption>
    </figure>
  );
}

function LiveArtifactOverview({ artifacts }: { artifacts: EvidenceArtifact[] }) {
  const visuals: VisualArtifact[] = [];
  for (const artifact of artifacts) {
    if (artifact.beforeUrl && isImageArtifact(artifact.beforeUrl)) visuals.push({ artifact, state: "before", url: artifact.beforeUrl });
    if (artifact.afterUrl && isImageArtifact(artifact.afterUrl)) visuals.push({ artifact, state: "after", url: artifact.afterUrl });
  }
  const selectedBefore = visuals.find((item) => item.state === "before");
  const selectedAfter = visuals.find((item) => item.state === "after");
  const links = artifacts.flatMap((artifact) => [
    artifact.beforeUrl ? { artifact, state: "Before", url: artifact.beforeUrl } : undefined,
    artifact.afterUrl ? { artifact, state: "After", url: artifact.afterUrl } : undefined,
  ]).filter((item): item is { artifact: EvidenceArtifact; state: string; url: string } => Boolean(item));

  return (
    <div>
      {selectedBefore || selectedAfter ? (
        <div className="artifact-comparison">
          {selectedBefore ? <ArtifactFigure item={selectedBefore} /> : <PendingEvidence title="Before screenshot pending" description="The API has not supplied a renderable before-image artifact." />}
          {selectedAfter ? <ArtifactFigure item={selectedAfter} /> : <PendingEvidence title="After screenshot pending" description="The API has not supplied a renderable after-image artifact." />}
        </div>
      ) : (
        <PendingEvidence title="Visual artifacts pending" description="No authenticated before or after screenshot URL has been reported by the API." />
      )}

      {links.length ? (
        <section className="artifact-downloads" aria-labelledby="artifact-downloads-title">
          <div><ImageIcon size={17} aria-hidden="true" /><h3 id="artifact-downloads-title">Reported evidence artifacts</h3></div>
          <ul>{links.map((item, index) => (
            <li key={`${item.artifact.id}-${item.state}-${index}`}>
              <span><strong>{item.artifact.title}</strong><small>{item.state} · {item.artifact.kind}</small></span>
              <a className="button button-secondary button-small" href={artifactDownloadUrl(item.url)}><Download size={13} aria-hidden="true" />Download</a>
            </li>
          ))}</ul>
        </section>
      ) : null}
    </div>
  );
}

export function EvidenceCenter({ mission }: { mission: Mission }) {
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const issue = mission.evidence.issue;
  const isDemo = mission.dataMode === "demo";

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    setActiveTab(tabs[next].id);
    document.getElementById(`evidence-tab-${tabs[next].id}`)?.focus();
  }

  const liveReasoning = [
    { title: "Observed behavior", value: mission.evidence.reasoning.observedBehavior },
    { title: "DOM / diagnosis evidence", value: mission.evidence.reasoning.rootCause },
    { title: "Patch rationale", value: mission.evidence.reasoning.repairRationale },
  ].filter((item): item is { title: string; value: string } => Boolean(item.value));

  return (
    <div className="evidence-workspace">
      {issue ? (
        <section className="issue-banner panel" aria-labelledby="issue-title">
          <div className="issue-severity"><AlertTriangle size={18} aria-hidden="true" /><span>{issue.severity ?? "pending"}</span></div>
          <div className="issue-banner-copy">
            <p className="eyebrow">Primary reported issue{issue.id ? ` · ${issue.id}` : ""}</p>
            <h2 id="issue-title">{issue.title ?? "Issue title pending"}</h2>
            <p>{issue.userImpact ?? "User impact has not been reported yet."}</p>
            {issue.wcag.length ? <div className="issue-tags">{issue.wcag.map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
          </div>
          <dl className="issue-location">
            <div><dt>DOM target</dt><dd>{issue.selector ? <code>{issue.selector}</code> : <span>Mapping pending</span>}</dd></div>
            <div><dt>Mapped source</dt><dd>{issue.sourceLocation ? <code>{issue.sourceLocation}</code> : <span>Source mapping pending</span>}</dd></div>
          </dl>
        </section>
      ) : (
        <section className="panel"><PendingEvidence title="Issue evidence pending" description="The API has not reported a diagnosed accessibility issue for this mission yet." /></section>
      )}

      <div className="evidence-tabs-wrap">
        <div className="evidence-tabs" role="tablist" aria-label="Evidence categories">
          {tabs.map((tab, index) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                id={`evidence-tab-${tab.id}`}
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`evidence-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                <Icon size={16} aria-hidden="true" />{tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <section id={`evidence-panel-${activeTab}`} role="tabpanel" aria-labelledby={`evidence-tab-${activeTab}`} tabIndex={0} className="evidence-panel">
        {activeTab === "overview" ? (
          <div>
            {isDemo ? (
              <>
                <div className="section-heading-row evidence-heading"><div><p className="eyebrow">Built-in behavioral proof</p><h2>Same journey. Measurably better outcome.</h2><p>Demonstration evidence captured with the same keyboard script.</p></div><span className="evidence-confidence"><CheckCircle2 size={15} aria-hidden="true" />Demo narrative</span></div>
                <div className="browser-comparison">
                  <DemoBrowserEvidence state="before" observations={mission.evidence.observations.before} />
                  <div className="comparison-arrow" aria-hidden="true"><ArrowRight size={20} /></div>
                  <DemoBrowserEvidence state="after" observations={mission.evidence.observations.after} />
                </div>
                <div className="reasoning-grid">
                  <article className="reasoning-card"><span className="reasoning-number">01</span><h3>Observed behavior</h3><p>{issue?.description}</p></article>
                  <article className="reasoning-card"><span className="reasoning-number">02</span><h3>Root cause</h3><p>{mission.evidence.reasoning.rootCause}</p></article>
                  <article className="reasoning-card"><span className="reasoning-number">03</span><h3>Repair rationale</h3><p>{mission.patch?.rationale}</p></article>
                </div>
              </>
            ) : (
              <>
                <div className="section-heading-row evidence-heading"><div><p className="eyebrow">Authenticated artifacts</p><h2>API-reported before and after evidence</h2><p>Files below are fetched through the same-origin artifact proxy; credentials remain on the server.</p></div></div>
                <LiveArtifactOverview artifacts={mission.evidence.artifacts} />
                {liveReasoning.length ? <div className="reasoning-grid live-reasoning">{liveReasoning.map((item, index) => (
                  <article key={item.title} className="reasoning-card"><span className="reasoning-number">{String(index + 1).padStart(2, "0")}</span><h3>{item.title}</h3><p>{item.value}</p></article>
                ))}</div> : <PendingEvidence title="Reasoning evidence pending" description="No behavioral diagnosis or patch rationale has been supplied by the API." />}
              </>
            )}
          </div>
        ) : null}

        {activeTab === "trace" ? (
          <div className="trace-panel">
            <div className="section-heading-row evidence-heading"><div><p className="eyebrow">Browser replay</p><h2>{isDemo ? "Keyboard interaction trace" : "API-reported interaction trace"}</h2><p>{isDemo ? "Demonstration actions are timestamped and bound to observed outcomes." : "Only steps returned in the mission evidence pack are shown."}</p></div></div>
            {mission.evidence.trace.length ? <ol className="trace-list">
              {mission.evidence.trace.map((event, index) => (
                <li key={event.id} className={`trace-${event.result}`}>
                  <div className="trace-step"><span>{String(index + 1).padStart(2, "0")}</span><i aria-hidden="true" /></div>
                  <div className="trace-time"><Clock3 size={13} aria-hidden="true" />{event.timestamp}</div>
                  <div className="trace-content"><strong>{event.action}</strong>{event.target ? <code>{event.target}</code> : null}<p>{event.detail}</p></div>
                  <span className="trace-result">{event.result}</span>
                </li>
              ))}
            </ol> : <PendingEvidence title="Interaction trace pending" description="The API has not supplied replay steps for this mission yet." />}
          </div>
        ) : null}

        {activeTab === "tree" ? (
          <div>
            <div className="section-heading-row evidence-heading"><div><p className="eyebrow">Semantic evidence</p><h2>{isDemo ? "Accessibility tree comparison" : "Reported accessibility tree states"}</h2><p>{isDemo ? "Focus ownership and accessible state after the dialog closes." : "Tree content is rendered verbatim from API evidence."}</p></div></div>
            <div className="tree-comparison">
              {(["before", "after"] as const).map((state) => {
                const lines = mission.evidence.accessibilityTree[state];
                return (
                  <section key={state} className="tree-card">
                    <header><FileJson2 size={17} aria-hidden="true" /><span>{state === "before" ? "Before repair" : "After repair"}</span><span className={`tree-state tree-${state}`}>{isDemo ? state === "before" ? "Focus lost" : "Focus owned" : lines.length ? "Reported" : "Pending"}</span></header>
                    {lines.length ? <pre tabIndex={0}>{lines.map((line, index) => <span key={`${line}-${index}`} className={isDemo && (line.includes("←") || line.includes("focused=true")) ? "tree-highlight" : ""}>{line}{"\n"}</span>)}</pre> : <PendingEvidence title={`${state === "before" ? "Before" : "After"} tree pending`} description={`The API has not supplied the ${state} accessibility tree.`} />}
                  </section>
                );
              })}
            </div>
          </div>
        ) : null}

        {activeTab === "source" ? (
          <div>
            <div className="section-heading-row evidence-heading"><div><p className="eyebrow">Responsible source</p><h2>Reported repair patch</h2><p>{mission.patch?.rationale ?? "Patch rationale has not been reported yet."}</p></div>{mission.patch?.risk ? <span className="risk-pill">{mission.patch.risk} risk</span> : null}</div>
            {mission.patch?.diff.length ? <DiffViewer patch={mission.patch} /> : <PendingEvidence title="Source diff pending" description={mission.patch ? "The API reported a patch summary but no unified diff." : "The API has not reported a repair patch yet."} />}
          </div>
        ) : null}

        {activeTab === "verification" ? (
          <div>
            <div className="section-heading-row evidence-heading"><div><p className="eyebrow">Verification contract</p><h2>{isDemo ? "Four layers of proof" : "Reported verification layers"}</h2><p>Approval remains locked until every reported verification layer passes.</p></div></div>
            <div className="verification-list">
              {mission.verification.length ? mission.verification.map((check) => (
                <article key={check.id} className="verification-row">
                  <span className={`verification-icon verification-${check.status}`}>{check.status === "passed" ? <Check size={17} aria-hidden="true" /> : <Circle size={17} aria-hidden="true" />}</span>
                  <div><span className="verification-layer">Layer · {check.layer}</span><h3>{check.name}</h3><p>{check.detail}</p></div>
                  <div className="verification-meta"><StatusBadge status={check.status} />{check.durationMs ? <span>{formatDuration(check.durationMs)}</span> : null}</div>
                </article>
              )) : <PendingEvidence title="Verification pending" description="No verification checks have been supplied by the API." />}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
