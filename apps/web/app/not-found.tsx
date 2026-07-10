import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";

export default function NotFound() {
  return (
    <section className="fatal-state">
      <span><SearchX size={28} aria-hidden="true" /></span>
      <p className="eyebrow">404 · Not found</p>
      <h1>This AccessForge view does not exist.</h1>
      <p>The mission may have expired or the address may be incorrect.</p>
      <Link className="button button-primary" href="/"><ArrowLeft size={16} aria-hidden="true" />Return to mission control</Link>
    </section>
  );
}
