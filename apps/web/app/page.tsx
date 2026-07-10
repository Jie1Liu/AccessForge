import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  ExternalLink,
  GitPullRequest,
  Plus,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { isDemoMode } from "@/lib/api";
import { listMissionsForPage } from "@/lib/server-api";
import { compactRepository, formatRelativeDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  let missions = [] as Awaited<ReturnType<typeof listMissionsForPage>>;
  let loadError = "";
  try {
    missions = await listMissionsForPage();
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Unable to load missions.";
  }
  const activeMission = missions.find((mission) => mission.status === "awaiting_approval") ?? missions.find((mission) => mission.status === "running") ?? missions[0];
  const completed = missions.filter((mission) => mission.status === "completed").length;
  const issues = missions.reduce((total, mission) => total + mission.issueCount, 0);
  const demoMode = isDemoMode();

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Mission control"
        title="Accessibility repair, end to end."
        description="Deploy autonomous agents that experience barriers, repair source code, and prove the original user journey works."
        actions={<Link className="button button-primary" href="/missions/new"><Plus size={17} aria-hidden="true" />New repair mission</Link>}
      />

      {demoMode ? (
        <section className="demo-banner" aria-label="Demonstration workspace">
          <span className="demo-icon"><Sparkles size={17} aria-hidden="true" /></span>
          <div><strong>You’re viewing a complete evidence-backed demo.</strong><p>Connect <code>NEXT_PUBLIC_API_URL</code> to run missions against the orchestrator.</p></div>
          <Link href={`/missions/${activeMission?.id ?? "af_demo_7f3c9"}`}>Watch the agent run <ArrowRight size={15} aria-hidden="true" /></Link>
        </section>
      ) : null}

      {loadError ? (
        <div className="inline-alert inline-alert-danger" role="alert"><CircleAlert size={18} aria-hidden="true" /><div><strong>Missions could not be loaded</strong><p>{loadError}</p></div></div>
      ) : null}

      <section className="metric-grid" aria-label="Workspace summary">
        <article className="metric-card"><span className="metric-icon metric-icon-violet"><Activity size={19} aria-hidden="true" /></span><div><p>Active missions</p><strong>{missions.filter((mission) => ["running", "awaiting_approval", "queued"].includes(mission.status)).length}</strong><small>Across isolated branches</small></div></article>
        <article className="metric-card"><span className="metric-icon metric-icon-green"><CheckCircle2 size={19} aria-hidden="true" /></span><div><p>Verified repairs</p><strong>{demoMode ? 12 : completed}</strong><small>Four-layer contract passed</small></div></article>
        <article className="metric-card"><span className="metric-icon metric-icon-amber"><Wrench size={19} aria-hidden="true" /></span><div><p>Barriers found</p><strong>{issues}</strong><small>Behavioral + semantic evidence</small></div></article>
        <article className="metric-card"><span className="metric-icon metric-icon-blue"><GitPullRequest size={19} aria-hidden="true" /></span><div><p>Acceptance rate</p><strong>{demoMode ? "92%" : "—"}</strong><small>{demoMode ? "Human-approved patches" : "No aggregate data yet"}</small></div></article>
      </section>

      {activeMission ? (
        <section className="active-mission-card" aria-labelledby="active-mission-title">
          <div className="active-mission-glow" aria-hidden="true" />
          <div className="active-mission-top">
            <div><p className="eyebrow">Attention required</p><h2 id="active-mission-title">{activeMission.name}</h2></div>
            <StatusBadge status={activeMission.status} />
          </div>
          <p className="active-target">{activeMission.websiteUrl}</p>
          <div className="active-progress-row">
            <div className="active-progress-copy"><span>{activeMission.currentStage}</span><strong>{activeMission.progress}%</strong></div>
            <div className="progress-track" role="progressbar" aria-label={`${activeMission.name} progress`} aria-valuenow={activeMission.progress} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${activeMission.progress}%` }} /></div>
          </div>
          <div className="active-mission-foot">
            <div className="active-details"><span><ShieldCheck size={15} aria-hidden="true" />{activeMission.issueCount} issues evidenced</span><span><Clock3 size={15} aria-hidden="true" />Updated {formatRelativeDate(activeMission.updatedAt)}</span></div>
            <div className="active-actions"><Link className="button button-secondary" href={`/missions/${activeMission.id}/evidence`}>Review evidence</Link><Link className="button button-primary" href={`/missions/${activeMission.id}`}>Open live graph <ArrowRight size={15} aria-hidden="true" /></Link></div>
          </div>
        </section>
      ) : !loadError ? (
        <section className="empty-state panel"><ShieldCheck size={28} aria-hidden="true" /><h2>No repair missions yet</h2><p>Create a mission to explore, repair, and verify an accessibility journey.</p><Link className="button button-primary" href="/missions/new">Create first mission</Link></section>
      ) : null}

      <section className="mission-list-section" aria-labelledby="recent-title">
        <div className="section-heading-row"><div><p className="eyebrow">Workspace history</p><h2 id="recent-title">Recent missions</h2></div><span className="result-count">{missions.length} missions</span></div>
        {missions.length ? (
          <div className="mission-table-wrap">
            <table className="mission-table">
              <thead><tr><th scope="col">Mission</th><th scope="col">Status</th><th scope="col">Stage</th><th scope="col">Issues</th><th scope="col">Updated</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
              <tbody>{missions.map((mission) => (
                <tr key={mission.id}>
                  <td><Link className="mission-name-link" href={`/missions/${mission.id}`}>{mission.name}</Link><span>{compactRepository(mission.repository)}</span></td>
                  <td><StatusBadge status={mission.status} /></td>
                  <td>{mission.currentStage}</td>
                  <td><span className="issue-count">{mission.issueCount}</span></td>
                  <td>{formatRelativeDate(mission.updatedAt)}</td>
                  <td><Link className="table-open" href={`/missions/${mission.id}`} aria-label={`Open ${mission.name}`}><ArrowRight size={16} /></Link></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="empty-copy">Mission history will appear here.</p>}
      </section>

      <section className="product-proof" aria-labelledby="proof-title">
        <div><p className="eyebrow">Not another scanner</p><h2 id="proof-title">The work starts where reports stop.</h2><p>AccessForge traces observed user behavior to source code, validates its own patches, recovers from unsafe attempts, and stops for human judgment.</p></div>
        <ol><li><span>01</span>Experience the barrier</li><li><span>02</span>Repair the source</li><li><span>03</span>Prove the journey</li><li><span>04</span>Create a reviewed PR</li></ol>
        <Link className="text-link" href="/missions/new">Launch a repair agent <ExternalLink size={14} aria-hidden="true" /></Link>
      </section>
    </div>
  );
}
