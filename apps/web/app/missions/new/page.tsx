import type { Metadata } from "next";
import { MissionForm } from "@/components/mission-form";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "New repair mission" };

export default function NewMissionPage() {
  return (
    <div className="page-stack page-narrow">
      <PageHeader
        eyebrow="New repair mission"
        title="Give the agent a user goal."
        description="AccessForge turns a target journey into a bounded plan, collects proof, and asks before it publishes anything."
        breadcrumbs={[{ label: "Mission control", href: "/" }, { label: "New mission" }]}
      />
      <MissionForm />
    </div>
  );
}
