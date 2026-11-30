// Checks every saved company board with a supported public feed, saves jobs
// and records each check. A failed check is recorded as an error and never
// closes jobs. Unsupported sites are left for Claude to save as links.
import { fetchBoard, fetchSmartRecruitersBody, SUPPORTED, type Fetcher, type SupportedSite } from "../lib/boards.ts";
import { toLocations } from "../lib/countries.ts";
import { sponsorshipFromText } from "../lib/sponsorship.ts";
import type { Caller } from "../lib/api.ts";

export interface CheckSummary { boards: number; failed: { site: string; board: string; error: string }[]; jobs_seen: number; jobs_saved: number; closed: number }

export async function checkBoards(call: Caller, runId: string, opts: { fetcher?: Fetcher; only?: string[]; today?: Date } = {}): Promise<CheckSummary> {
  const companies: any[] = await call("jobs.companies");
  const today = (opts.today ?? new Date()).toISOString();
  const sum: CheckSummary = { boards: 0, failed: [], jobs_seen: 0, jobs_saved: 0, closed: 0 };
  const boards = new Map<string, any>();
  for (const c of companies) {
    if (!c.site || !c.board || !(SUPPORTED as readonly string[]).includes(c.site)) continue;
    const k = `${c.site}:${c.board}`.toLowerCase();
    if (opts.only && !opts.only.includes(k)) continue;
    boards.set(k, c);
  }
  for (const c of boards.values()) {
    sum.boards++;
    const res = await fetchBoard(c.site as SupportedSite, c.board, opts.fetcher);
    if (!res.ok) {
      sum.failed.push({ site: c.site, board: c.board, error: res.error });
      await call("jobs.board_check", { run_id: runId, site: c.site, board: c.board, ok: false, error: res.error, seen: [] });
      continue;
    }
    sum.jobs_seen += res.jobs.length;
    const rows = [];
    for (const j of res.jobs) {
      if (!j.url || !/^https:\/\//.test(j.url)) continue;
      let description = j.description;
      if (c.site === "smartrecruiters" && !description) description = (await fetchSmartRecruitersBody(c.board, j.external_id, opts.fetcher)) ?? "";
      const sp = sponsorshipFromText(description);
      rows.push({
        site: c.site, board: c.board, external_id: j.external_id, url: j.url, apply_url: j.apply_url && /^https:\/\//.test(j.apply_url) ? j.apply_url : null,
        company_id: c.id, company_name: c.name, title: j.title.slice(0, 300),
        locations: toLocations(j.location_texts).map((l) => ({ raw: l.raw.slice(0, 300), ...(l.country ? { country: l.country } : {}) })).slice(0, 50),
        description: description.slice(0, 100_000), salary_text: j.salary_text?.slice(0, 500) ?? null, posted_at: j.posted_at,
        sponsorship: sp.level, sponsorship_evidence: sp.evidence ? `Listing text: "${sp.evidence}"` : null,
        sponsorship_checked_at: sp.evidence ? today : null,
      });
    }
    for (let i = 0; i < rows.length; i += 100) {
      const saved = await call("jobs.save_jobs", { run_id: runId, jobs: rows.slice(i, i + 100) });
      sum.jobs_saved += saved.filter((s: any) => s.id).length;
    }
    const r = await call("jobs.board_check", { run_id: runId, site: c.site, board: c.board, ok: true, seen: rows.map((x) => ({ external_id: x.external_id, url: x.url })) });
    sum.closed += r.closed;
  }
  return sum;
}
