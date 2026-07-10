import type { CheckStatus, MissionStatus, StageStatus } from "@/lib/types";

export function formatDuration(milliseconds?: number): string {
  if (milliseconds === undefined) return "—";
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  if (milliseconds < 60_000) return `${(milliseconds / 1_000).toFixed(1)} s`;
  const minutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.round((milliseconds % 60_000) / 1_000);
  return `${minutes}m ${seconds}s`;
}

export function formatTokens(value?: number): string {
  if (value === undefined) return "—";
  if (value < 1_000) return value.toLocaleString();
  return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
}

export function formatRelativeDate(value: string): string {
  const date = new Date(value);
  const delta = date.getTime() - Date.now();
  const minutes = Math.round(delta / 60_000);
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}

export function humanizeStatus(status: MissionStatus | StageStatus | CheckStatus): string {
  return status
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function compactRepository(repository: string): string {
  return repository.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\.git$/, "");
}
