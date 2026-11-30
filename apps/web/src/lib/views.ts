// Pure view logic for the dashboard (unit-tested).
import { tabFor, type Tab } from "../../../../supabase/functions/_shared/core/status.ts";

export interface Row {
  id: string;
  preparation_status: any; form_status: any; submission_status: any; response_status: any;
  submitted_at: string | null; approved_at: string | null; requested_at: string | null;
  job: { id: string; status: "open" | "closed"; dismissed: boolean; possible_duplicate_of: string | null; title: string; company_name: string; ranking_score: number | null; first_seen_at: string };
}

export const tab = (r: Row): Tab => tabFor({ ...r, job_status: r.job.status, dismissed: r.job.dismissed, possible_duplicate: !!r.job.possible_duplicate_of });

export type ApplyFilter = "all" | "ready" | "needs_input" | "not_prepared";
export function applyNow(rows: Row[], f: ApplyFilter): Row[] {
  return rows
    .filter((r) => tab(r) === "apply_now")
    .filter((r) =>
      f === "all" ? true
      : f === "ready" ? r.preparation_status === "ready"
      : f === "needs_input" ? r.preparation_status === "needs_input" || r.preparation_status === "error"
      : ["not_requested", "queued", "preparing"].includes(r.preparation_status))
    .sort((a, b) => (b.preparation_status === "ready" ? 1 : 0) - (a.preparation_status === "ready" ? 1 : 0) || (b.job.ranking_score ?? 0) - (a.job.ranking_score ?? 0));
}

export type RespFilter = "all" | "moved_ahead" | "rejected" | "action_needed";
export const responded = (rows: Row[], f: RespFilter) => rows.filter((r) => tab(r) === "responded" && (f === "all" || r.response_status === f));
export const applied = (rows: Row[]) => rows.filter((r) => tab(r) === "applied");

export function daysWaiting(submittedAt: string | null, now = new Date()): number | null {
  if (!submittedAt) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(submittedAt).getTime()) / 86400000));
}

export interface RunInfo { task: "inbox" | "jobs"; status: string; started_at: string; finished_at: string | null }
// Warn if a task hasn't succeeded for 26 hours (or ever).
export function runWarnings(runs: RunInfo[], now = new Date()): string[] {
  const out: string[] = [];
  for (const task of ["inbox", "jobs"] as const) {
    const ok = runs.filter((r) => r.task === task && r.status === "succeeded").map((r) => new Date(r.finished_at || r.started_at).getTime());
    const last = ok.length ? Math.max(...ok) : null;
    if (last === null) out.push(`The ${task} task has never succeeded.`);
    else if (now.getTime() - last > 26 * 3600000) out.push(`The ${task} task hasn't succeeded for ${Math.floor((now.getTime() - last) / 3600000)} hours.`);
  }
  return out;
}

export function gmailLink(threadId: string): string | null {
  return /^[A-Za-z0-9_-]+$/.test(threadId) ? `https://mail.google.com/mail/u/0/#all/${threadId}` : null;
}

export function safeHttpUrl(u: string | null | undefined): string | null {
  try {
    const x = new URL(u || "");
    return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : null;
  } catch {
    return null;
  }
}

// Random task key, shown once. Only its SHA-256 hash is stored.
export async function newAgentKey(): Promise<{ key: string; hash: string }> {
  const b = crypto.getRandomValues(new Uint8Array(32));
  const key = "odk_" + btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return { key, hash: [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("") };
}
