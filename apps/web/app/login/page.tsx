import type { Metadata } from "next";
import { resolveAuthConfig } from "@/lib/auth/server";
import { safeReturnTo } from "@/lib/auth/return-to";
import { LoginForm } from "@/app/login/login-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to the AccessForge control center.",
};

interface LoginPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const config = resolveAuthConfig();
  const reason = first(params.reason);
  const initialMessage = config.mode === "misconfigured" || reason === "configuration"
    ? "Console authentication is not configured safely. Contact the AccessForge operator."
    : config.mode === "disabled"
      ? "Authentication is explicitly disabled for this development environment."
      : reason === "expired"
        ? "Your session expired. Sign in again to continue."
        : undefined;

  return (
    <LoginForm
      enabled={config.mode === "enabled"}
      initialMessage={initialMessage}
      returnTo={safeReturnTo(first(params.returnTo))}
    />
  );
}
