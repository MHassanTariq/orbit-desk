// Public job-board readers. Each returns { ok: true, jobs } or
// { ok: false, error }. A failed check is never reported as an empty board.
import { stripHtml } from "../../supabase/functions/_shared/core/text.ts";

export interface BoardJob {
  external_id: string;
  title: string;
  location_texts: string[];
  url: string;
  apply_url: string | null;
  posted_at: string | null;
  description: string;
  salary_text: string | null;
}

export type BoardResult = { ok: true; jobs: BoardJob[] } | { ok: false; error: string };
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export const SUPPORTED = ["greenhouse", "lever", "ashby", "smartrecruiters"] as const;
export type SupportedSite = (typeof SUPPORTED)[number];

const UA = { "user-agent": "orbit-desk/1.0 (+personal job tracker)", accept: "application/json" };
const SLUG = /^[A-Za-z0-9._-]{1,100}$/;

async function getJson(f: Fetcher, url: string, timeoutMs = 20000): Promise<{ ok: true; json: any } | { ok: false; error: string }> {
  try {
    const r = await f(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const text = await r.text();
    try {
      return { ok: true, json: JSON.parse(text) };
    } catch {
      return { ok: false, error: "response was not JSON" };
    }
  } catch (e: any) {
    return { ok: false, error: e?.name === "TimeoutError" ? "timeout" : `network error: ${String(e?.message || e).slice(0, 100)}` };
  }
}

export async function fetchBoard(site: SupportedSite, board: string, f: Fetcher = fetch, opts: { maxPages?: number } = {}): Promise<BoardResult> {
  if (!SLUG.test(board)) return { ok: false, error: "invalid board slug" };
  const b = encodeURIComponent(board);
  switch (site) {
    case "greenhouse": {
      const r = await getJson(f, `https://boards-api.greenhouse.io/v1/boards/${b}/jobs?content=true`);
      if (!r.ok) return r;
      if (!Array.isArray(r.json?.jobs)) return { ok: false, error: "unexpected response shape" };
      return {
        ok: true,
        jobs: r.json.jobs.map((x: any) => ({
          external_id: String(x.id),
          title: String(x.title || ""),
          location_texts: [x.location?.name, ...(x.offices || []).map((o: any) => o.location || o.name)].filter(Boolean),
          url: x.absolute_url,
          apply_url: x.absolute_url,
          posted_at: x.first_published || x.updated_at || null,
          description: stripHtml(x.content),
          salary_text: null,
        })),
      };
    }
    case "lever": {
      const r = await getJson(f, `https://api.lever.co/v0/postings/${b}?mode=json`);
      if (!r.ok) return r;
      if (!Array.isArray(r.json)) return { ok: false, error: "unexpected response shape" };
      return {
        ok: true,
        jobs: r.json.map((x: any) => ({
          external_id: String(x.id),
          title: String(x.text || ""),
          // allLocations keeps every location of a multi-location posting.
          location_texts: [...new Set([x.categories?.location, ...(x.categories?.allLocations || [])].filter(Boolean))] as string[],
          url: x.hostedUrl,
          apply_url: x.applyUrl || (x.hostedUrl ? `${String(x.hostedUrl).replace(/\/$/, "")}/apply` : null),
          posted_at: x.createdAt ? new Date(x.createdAt).toISOString() : null,
          description: stripHtml(x.descriptionPlain || x.description || "") + (x.lists || []).map((l: any) => `\n${l.text}\n${stripHtml(l.content)}`).join(""),
          salary_text: x.salaryRange ? `${x.salaryRange.min ?? ""}-${x.salaryRange.max ?? ""} ${x.salaryRange.currency ?? ""} ${x.salaryRange.interval ?? ""}`.trim() : null,
        })),
      };
    }
    case "ashby": {
      const r = await getJson(f, `https://api.ashbyhq.com/posting-api/job-board/${b}?includeCompensation=true`);
      if (!r.ok) return r;
      if (!Array.isArray(r.json?.jobs)) return { ok: false, error: "unexpected response shape" };
      return {
        ok: true,
        jobs: r.json.jobs.filter((x: any) => x.isListed !== false).map((x: any) => ({
          external_id: String(x.id),
          title: String(x.title || ""),
          location_texts: [x.location, ...(x.secondaryLocations || []).map((s: any) => s.location), x.address?.postalAddress?.addressCountry].filter(Boolean),
          url: x.jobUrl || x.applyUrl,
          apply_url: x.applyUrl || x.jobUrl,
          posted_at: x.publishedAt || null,
          description: stripHtml(x.descriptionPlain || x.descriptionHtml),
          salary_text: x.compensation?.compensationTierSummary || null,
        })),
      };
    }
    case "smartrecruiters": {
      // Pages through every posting (the old code stopped at 100). Bodies are
      // fetched separately with fetchSmartRecruitersBody for matched jobs only.
      const jobs: BoardJob[] = [];
      const maxPages = opts.maxPages ?? 20;
      for (let page = 0, offset = 0; page < maxPages; page++) {
        const r = await getJson(f, `https://api.smartrecruiters.com/v1/companies/${b}/postings?limit=100&offset=${offset}`);
        if (!r.ok) return r;
        const content = r.json?.content;
        if (!Array.isArray(content)) return { ok: false, error: "unexpected response shape" };
        for (const x of content) {
          jobs.push({
            external_id: String(x.id),
            title: String(x.name || ""),
            location_texts: [[x.location?.city, x.location?.region, x.location?.country].filter(Boolean).join(", ")].filter(Boolean),
            url: `https://jobs.smartrecruiters.com/${b}/${encodeURIComponent(x.id)}`,
            apply_url: `https://jobs.smartrecruiters.com/${b}/${encodeURIComponent(x.id)}`,
            posted_at: x.releasedDate || null,
            description: "",
            salary_text: null,
          });
        }
        offset += content.length;
        const total = Number(r.json?.totalFound ?? 0);
        if (!content.length || offset >= total) return { ok: true, jobs };
      }
      return { ok: false, error: `more than ${maxPages * 100} postings; stopped without a complete list` };
    }
  }
}

export async function fetchSmartRecruitersBody(board: string, id: string, f: Fetcher = fetch): Promise<string | null> {
  const r = await getJson(f, `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings/${encodeURIComponent(id)}`, 12000);
  if (!r.ok) return null;
  const s = r.json?.jobAd?.sections || {};
  return stripHtml([s.companyDescription?.text, s.jobDescription?.text, s.qualifications?.text, s.additionalInformation?.text].filter(Boolean).join(" "));
}

export interface ReadQuestion {
  text: string;
  kind: string;
  options: string[];
  required: boolean;
  source: "api";
}

// Greenhouse: GET /v1/boards/{board}/jobs/{id}?questions=true. Exact wording,
// type, options and required flag. Compliance (demographic) questions are
// included as questions but never answered automatically.
export async function greenhouseQuestions(board: string, id: string, f: Fetcher = fetch): Promise<{ ok: true; questions: ReadQuestion[] } | { ok: false; error: string }> {
  if (!SLUG.test(board) || !/^\d+$/.test(id)) return { ok: false, error: "invalid board or id" };
  const r = await getJson(f, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${id}?questions=true`);
  if (!r.ok) return r;
  const out: ReadQuestion[] = [];
  const add = (q: any) => {
    const fields = q.fields || [];
    const type = fields[0]?.type || "input_text";
    const options = fields.flatMap((fl: any) => (fl.values || []).map((v: any) => String(v.label)));
    out.push({ text: String(q.label || q.description || "").trim(), kind: type, options, required: !!q.required, source: "api" });
  };
  for (const q of r.json?.questions || []) add(q);
  for (const q of r.json?.location_questions || []) add(q);
  for (const c of r.json?.compliance || []) for (const q of c.questions || []) add(q);
  for (const s of r.json?.demographic_questions?.questions || []) {
    out.push({ text: String(s.label || "").trim(), kind: s.type || "multi_value_single_select", options: (s.answer_options || []).map((o: any) => String(o.label)), required: !!s.required, source: "api" });
  }
  return { ok: true, questions: out.filter((q) => q.text) };
}
