import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ReviewWorkspace } from "@/components/review-workspace";
import { getMissionForPage } from "@/lib/server-api";

export const metadata: Metadata = { title: "Human approval" };
export const dynamic = "force-dynamic";

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const mission = await getMissionForPage(id);
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Human approval"
        title="Review the repair, not a promise."
        description="Approve, reject, or ask AccessForge to regenerate with precise feedback. Every decision is audited."
        breadcrumbs={[{ label: "Mission control", href: "/" }, { label: mission.name, href: `/missions/${id}` }, { label: "Review" }]}
        actions={<Link className="button button-secondary" href={`/missions/${id}/evidence`}><ArrowLeft size={16} aria-hidden="true" />Back to evidence</Link>}
      />
      <ReviewWorkspace mission={mission} />
    </div>
  );
}
