"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section className="fatal-state" role="alert">
      <span><AlertTriangle size={28} aria-hidden="true" /></span>
      <p className="eyebrow">Connection interrupted</p>
      <h1>This mission view could not be loaded.</h1>
      <p>{error.message || "The orchestrator returned an unexpected response."}</p>
      <button type="button" className="button button-primary" onClick={reset}><RefreshCw size={16} aria-hidden="true" />Try again</button>
    </section>
  );
}
