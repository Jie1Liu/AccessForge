import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { EvidenceCenter } from "@/components/evidence-center";
import { PageHeader } from "@/components/page-header";
import { getMissionForPage } from "@/lib/server-api";

export const metadata: Metadata = { title: "Evidence center" };
export const dynamic = "force-dynamic";

export default async function EvidencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const mission = await getMissionForPage(id);
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Evidence center"
        title="Proof before approval."
        description="Behavior, semantics, source, and verification are bound into one reviewable evidence pack."
        breadcrumbs={[{ label: "Mission control", href: "/" }, { label: mission.name, href: `/missions/${id}` }, { label: "Evidence" }]}
        actions={<><Link className="button button-secondary" href={`/missions/${id}`}><ArrowLeft size={16} aria-hidden="true" />Live graph</Link><Link className="button button-primary" href={`/missions/${id}/review`}>Review patch <ArrowRight size={16} aria-hidden="true" /></Link></>}
      />
      <EvidenceCenter mission={mission} />
    </div>
  );
}
