import { supabase } from "./supabase.ts";
import type { Row, RunInfo } from "./views.ts";

export async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

const APP_COLS = "id, preparation_status, form_status, submission_status, response_status, submitted_at, approved_at, requested_at, readiness, gmail_thread_ids, notes, job:jobs!inner(id, status, dismissed, possible_duplicate_of, title, company_name, ranking_score, ranking_reason, first_seen_at, url, apply_url, countries, sponsorship, sponsorship_evidence, sponsorship_checked_at, injection_flag)";

export const loadApplications = () => must<Row[]>(supabase.from("applications").select(APP_COLS).order("updated_at", { ascending: false }).limit(2000) as any);
export const loadRuns = () => must<RunInfo[]>(supabase.from("runs").select("task, status, started_at, finished_at, counts, summary, error").order("started_at", { ascending: false }).limit(60) as any);

export const updateApp = (id: string, patch: Record<string, unknown>) => must(supabase.from("applications").update(patch).eq("id", id).select("id") as any);
export const prepare = (id: string) => updateApp(id, { preparation_status: "queued", requested_at: new Date().toISOString() });
export const approve = (id: string) => updateApp(id, { approved_at: new Date().toISOString() });
export const dismiss = (jobId: string) => must(supabase.from("jobs").update({ dismissed: true }).eq("id", jobId).select("id") as any);

export async function signedDownload(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 60, { download: true });
  if (error || !data) throw new Error(error?.message || "no link");
  return data.signedUrl;
}

const EXPORT_TABLES = ["settings", "companies", "jobs", "applications", "documents", "questions", "answers", "career_facts", "email_events", "application_events", "runs", "board_checks"] as const;
export async function exportAll(): Promise<Blob> {
  const out: Record<string, unknown> = { exported_at: new Date().toISOString() };
  for (const t of EXPORT_TABLES) out[t] = await must(supabase.from(t).select("*") as any);
  return new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
}
