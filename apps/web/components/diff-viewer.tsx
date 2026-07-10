import type { Patch } from "@/lib/types";
import { FileCode2, Minus, Plus } from "lucide-react";

export function DiffViewer({ patch, compact = false }: { patch: Patch; compact?: boolean }) {
  const fileLabel = patch.file || "Source file not reported";
  const hasStats = patch.additions !== undefined || patch.deletions !== undefined;
  return (
    <section className={`diff-viewer ${compact ? "diff-compact" : ""}`} aria-label={`Code changes in ${fileLabel}`}>
      <header className="diff-header">
        <div>
          <FileCode2 size={17} aria-hidden="true" />
          <code>{fileLabel}</code>
        </div>
        {hasStats ? <div className="diff-stats" aria-label={`${patch.additions ?? "unreported"} additions and ${patch.deletions ?? "unreported"} deletions`}>
          {patch.additions !== undefined ? <span className="diff-add"><Plus size={13} aria-hidden="true" />{patch.additions}</span> : null}
          {patch.deletions !== undefined ? <span className="diff-delete"><Minus size={13} aria-hidden="true" />{patch.deletions}</span> : null}
        </div> : null}
      </header>
      <div className="diff-code" role="region" aria-label="Unified source diff" tabIndex={0}>
        {patch.diff.map((line, index) => (
          <div key={`${line.type}-${index}`} className={`diff-line diff-line-${line.type}`}>
            <span className="sr-only">{line.type === "addition" ? "Added line" : line.type === "deletion" ? "Removed line" : "Context line"}: </span>
            <span className="line-number" aria-hidden="true">{line.oldNumber ?? ""}</span>
            <span className="line-number" aria-hidden="true">{line.newNumber ?? ""}</span>
            <span className="diff-prefix" aria-hidden="true">{line.type === "addition" ? "+" : line.type === "deletion" ? "−" : " "}</span>
            <code>{line.content || " "}</code>
          </div>
        ))}
      </div>
    </section>
  );
}
