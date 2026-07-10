"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Eye,
  Github,
  Keyboard,
  LoaderCircle,
  MonitorUp,
  Radio,
  ShieldCheck,
} from "lucide-react";
import { ApiError, createMission, isDemoMode, startMission } from "@/lib/api";
import type { Persona } from "@/lib/types";
import { buildCreateMissionInput, validateMissionForm, type MissionFormErrors } from "@/lib/validation";

const personaOptions: Array<{
  value: Persona;
  label: string;
  description: string;
  icon: typeof Keyboard;
}> = [
  {
    value: "keyboard-only",
    label: "Keyboard only",
    description: "Tab order, focus, dialogs, and task completion",
    icon: Keyboard,
  },
  {
    value: "screen-reader",
    label: "Screen reader",
    description: "Names, roles, states, structure, and announcements",
    icon: Radio,
  },
  {
    value: "low-vision",
    label: "Low vision",
    description: "Contrast, zoom, focus visibility, and reflow",
    icon: Eye,
  },
  {
    value: "combined",
    label: "Combined review",
    description: "Route the journey across all three specialists",
    icon: ShieldCheck,
  },
];

const initialValues = {
  website: "",
  repository: "",
  journey: "",
  persona: "" as Persona | "",
  constraints: "Do not change the visual design\nDo not merge automatically",
  pullRequestPermission: true,
};

export function MissionForm() {
  const router = useRouter();
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState<MissionFormErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdId, setCreatedId] = useState<string>();

  function update<K extends keyof typeof values>(field: K, value: (typeof values)[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setSubmitError("");
  }

  function loadExample() {
    setValues({
      website: "https://commerce-demo.accessforge.dev/checkout",
      repository: "https://github.com/accessforge-labs/commerce-demo",
      journey: "Complete checkout using only a keyboard and reach the order confirmation page.",
      persona: "keyboard-only",
      constraints: "Do not change the visual design\nCreate a pull request, but never merge automatically",
      pullRequestPermission: true,
    });
    setErrors({});
    setSubmitError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateMissionForm(values);
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      window.setTimeout(() => errorSummaryRef.current?.focus(), 0);
      return;
    }

    setSubmitting(true);
    setSubmitError("");
    try {
      const input = buildCreateMissionInput({
        ...values,
        persona: values.persona as Persona,
      });
      const mission = await createMission(input);
      setCreatedId(mission.id);
      await startMission(mission.id);
      router.push(`/missions/${mission.id}`);
    } catch (error) {
      setSubmitError(error instanceof ApiError ? error.message : "Unable to start this mission. Try again.");
      setSubmitting(false);
      window.setTimeout(() => errorSummaryRef.current?.focus(), 0);
    }
  }

  const hasErrors = Object.values(errors).some(Boolean) || Boolean(submitError);

  return (
    <form className="mission-form" onSubmit={handleSubmit} noValidate>
      {hasErrors ? (
        <div ref={errorSummaryRef} className="error-summary" role="alert" tabIndex={-1}>
          <strong>Mission needs attention</strong>
          <p>{submitError || "Review the highlighted fields and try again."}</p>
          {createdId ? <Link href={`/missions/${createdId}`}>Open the created mission</Link> : null}
        </div>
      ) : null}

      <section className="form-section" aria-labelledby="target-heading">
        <div className="form-section-heading">
          <span className="step-number">01</span>
          <div>
            <h2 id="target-heading">Connect the target</h2>
            <p>AccessForge runs only against the URL and repository you provide.</p>
          </div>
          {isDemoMode() ? (
            <button type="button" className="text-button" onClick={loadExample}>Load demo scenario</button>
          ) : null}
        </div>

        <div className="form-grid">
          <div className="field-group">
            <label htmlFor="website">Website URL <span aria-hidden="true">*</span></label>
            <div className={`input-with-icon ${errors.website ? "field-invalid" : ""}`}>
              <MonitorUp size={18} aria-hidden="true" />
              <input
                id="website"
                name="website"
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="https://app.example.com/account"
                value={values.website}
                onChange={(event) => update("website", event.target.value)}
                aria-describedby={`website-hint${errors.website ? " website-error" : ""}`}
                aria-invalid={Boolean(errors.website)}
                required
              />
            </div>
            <p id="website-hint" className="field-hint">HTTPS is required except for localhost benchmarks.</p>
            {errors.website ? <p id="website-error" className="field-error">{errors.website}</p> : null}
          </div>

          <div className="field-group">
            <label htmlFor="repository">GitHub repository <span aria-hidden="true">*</span></label>
            <div className={`input-with-icon ${errors.repository ? "field-invalid" : ""}`}>
              <Github size={18} aria-hidden="true" />
              <input
                id="repository"
                name="repository"
                type="url"
                inputMode="url"
                placeholder="https://github.com/acme/storefront"
                value={values.repository}
                onChange={(event) => update("repository", event.target.value)}
                aria-describedby={`repository-hint${errors.repository ? " repository-error" : ""}`}
                aria-invalid={Boolean(errors.repository)}
                required
              />
            </div>
            <p id="repository-hint" className="field-hint">The agent creates an isolated branch; it never edits your default branch.</p>
            {errors.repository ? <p id="repository-error" className="field-error">{errors.repository}</p> : null}
          </div>
        </div>
      </section>

      <section className="form-section" aria-labelledby="journey-heading">
        <div className="form-section-heading">
          <span className="step-number">02</span>
          <div>
            <h2 id="journey-heading">Define success</h2>
            <p>Describe what the user needs to accomplish, not a list of rules to scan.</p>
          </div>
        </div>
        <div className="field-group field-full">
          <label htmlFor="journey">Target user journey <span aria-hidden="true">*</span></label>
          <textarea
            id="journey"
            name="journey"
            rows={4}
            maxLength={4_000}
            placeholder="Update account settings using only a keyboard and confirm the saved change."
            value={values.journey}
            onChange={(event) => update("journey", event.target.value)}
            aria-describedby={`journey-hint${errors.journey ? " journey-error" : ""}`}
            aria-invalid={Boolean(errors.journey)}
            required
          />
          <div className="field-meta"><p id="journey-hint" className="field-hint">Include the start point, goal, and observable success condition.</p><span>{values.journey.length}/4,000</span></div>
          {errors.journey ? <p id="journey-error" className="field-error">{errors.journey}</p> : null}
        </div>
      </section>

      <section className="form-section" aria-labelledby="persona-heading">
        <div className="form-section-heading">
          <span className="step-number">03</span>
          <div>
            <h2 id="persona-heading">Choose an accessibility persona</h2>
            <p>The primary persona controls exploration strategy and evidence collection.</p>
          </div>
        </div>
        <fieldset className="persona-fieldset" aria-describedby={errors.persona ? "persona-error" : undefined}>
          <legend className="sr-only">Accessibility persona</legend>
          <div className="persona-grid">
            {personaOptions.map((option) => {
              const Icon = option.icon;
              const selected = values.persona === option.value;
              return (
                <label key={option.value} className={`persona-card ${selected ? "persona-card-selected" : ""}`}>
                  <input
                    type="radio"
                    name="persona"
                    value={option.value}
                    checked={selected}
                    onChange={() => update("persona", option.value)}
                  />
                  <span className="persona-icon"><Icon size={20} aria-hidden="true" /></span>
                  <span className="persona-copy"><strong>{option.label}</strong><small>{option.description}</small></span>
                  <span className="radio-indicator" aria-hidden="true">{selected ? <Check size={13} /> : null}</span>
                </label>
              );
            })}
          </div>
          {errors.persona ? <p id="persona-error" className="field-error">{errors.persona}</p> : null}
        </fieldset>
      </section>

      <section className="form-section" aria-labelledby="guardrails-heading">
        <div className="form-section-heading">
          <span className="step-number">04</span>
          <div>
            <h2 id="guardrails-heading">Set repair guardrails</h2>
            <p>Every line becomes an explicit constraint in the agent plan.</p>
          </div>
        </div>
        <div className="field-group field-full">
          <label htmlFor="constraints">Modification constraints</label>
          <textarea
            id="constraints"
            name="constraints"
            rows={4}
            maxLength={1_000}
            value={values.constraints}
            onChange={(event) => update("constraints", event.target.value)}
            aria-describedby={`constraints-hint${errors.constraints ? " constraints-error" : ""}`}
            aria-invalid={Boolean(errors.constraints)}
          />
          <p id="constraints-hint" className="field-hint">One instruction per line. AccessForge always blocks production deploys and automatic merges.</p>
          {errors.constraints ? <p id="constraints-error" className="field-error">{errors.constraints}</p> : null}
        </div>

        <label className="permission-card">
          <input
            type="checkbox"
            checked={values.pullRequestPermission}
            onChange={(event) => update("pullRequestPermission", event.target.checked)}
          />
          <span className="permission-check" aria-hidden="true">{values.pullRequestPermission ? <Check size={14} /> : null}</span>
          <span>
            <strong>Allow pull request creation after approval</strong>
            <small>The agent may open a PR only after verification and human approval. It can never merge.</small>
          </span>
        </label>
      </section>

      <footer className="form-footer">
        <div className="form-assurance">
          <ShieldCheck size={18} aria-hidden="true" />
          <span><strong>Human gate enforced</strong><small>No source change is published without review.</small></span>
        </div>
        <button className="button button-primary button-large" type="submit" disabled={submitting}>
          {submitting ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : null}
          {submitting ? "Starting mission…" : "Start repair mission"}
          {!submitting ? <ArrowRight size={18} aria-hidden="true" /> : null}
        </button>
      </footer>
    </form>
  );
}
