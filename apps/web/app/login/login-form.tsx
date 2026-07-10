"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { AUTH_REQUEST_HEADER } from "@/lib/auth/constants";

interface LoginFormProps {
  enabled: boolean;
  initialMessage?: string;
  returnTo: string;
}

export function LoginForm({ enabled, initialMessage, returnTo }: LoginFormProps) {
  const [error, setError] = useState(initialMessage ?? "");
  const [submitting, setSubmitting] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || submitting) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const accessToken = formData.get("accessToken");
    if (typeof accessToken !== "string" || !accessToken) return;

    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          [AUTH_REQUEST_HEADER]: "1",
        },
        body: JSON.stringify({ accessToken }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => undefined) as { detail?: string } | undefined;
        setError(payload?.detail ?? "Sign in failed. Check the access token and try again.");
        return;
      }
      window.location.replace(returnTo);
    } catch {
      setError("The console could not complete sign in. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="main-content" className="login-page" tabIndex={-1}>
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand" aria-hidden="true">
          <ShieldCheck size={27} strokeWidth={2.1} />
        </div>
        <p className="login-eyebrow">AccessForge control center</p>
        <h1 id="login-title">Sign in to the repair workspace</h1>
        <p className="login-intro">
          Use the operator-issued console token. It is exchanged for a short-lived, signed browser session and is never persisted in browser storage or bundled client code.
        </p>

        {error ? (
          <div ref={errorRef} className="login-alert" role="alert" tabIndex={-1}>
            {error}
          </div>
        ) : null}

        <form className="login-form" onSubmit={submit} aria-busy={submitting}>
          <label htmlFor="access-token">Console access token</label>
          <div className="login-input-wrap">
            <KeyRound size={18} aria-hidden="true" />
            <input
              id="access-token"
              name="accessToken"
              type="password"
              autoComplete="current-password"
              spellCheck={false}
              required
              disabled={!enabled || submitting}
              aria-describedby="access-token-help"
              aria-invalid={Boolean(error)}
              autoFocus={enabled && !initialMessage}
            />
          </div>
          <p id="access-token-help" className="login-help">
            Tokens are case-sensitive. Ask your AccessForge operator if you do not have one.
          </p>
          <button className="login-submit" type="submit" disabled={!enabled || submitting}>
            {submitting ? "Signing in…" : "Sign in securely"}
          </button>
        </form>
        <p className="login-security-note">
          Session cookies are host-bound, HTTP-only, and protected against cross-site requests.
        </p>
      </section>
    </main>
  );
}
