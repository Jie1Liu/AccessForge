import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, ExternalLink } from "lucide-react";
import { LiveMission } from "@/components/live-mission";
import { PageHeader } from "@/components/page-header";
import { getMissionForPage } from "@/lib/server-api";

export const metadata: Metadata = { title: "Live mission graph" };
export const dynamic = "force-dynamic";

export default async function MissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const mission = await getMissionForPage(id);
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow={`Mission ${mission.id}`}
        title={mission.name}
        description={`${mission.websiteUrl} · ${mission.repository.replace(/^https?:\/\/github\.com\//, "")}`}
        breadcrumbs={[{ label: "Mission control", href: "/" }, { label: mission.name }]}
        actions={<><Link className="button button-secondary" href={`/missions/${id}/evidence`}><BookOpen size={16} aria-hidden="true" />Evidence</Link>{mission.previewUrl ? <a className="button button-secondary" href={mission.previewUrl} target="_blank" rel="noreferrer">Preview <ExternalLink size={15} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a> : null}</>}
      />
      <LiveMission initialMission={mission} />
    </div>
  );
}
