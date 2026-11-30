// Old-data import: DRY RUN ONLY. Reads a JSON or CSV export plus a mapping,
// writes an import payload and a report to a folder OUTSIDE the repo. It never
// uploads. The owner reviews the report, then imports the payload in the
// dashboard (Settings > Import), which never replaces existing records.
import { dedupeKey, cleanUrl } from "../../supabase/functions/_shared/core/dedupe.ts";
import { countriesIn } from "../../tasks/lib/countries.ts";

export interface Mapping {
  fields: Partial<Record<"company" | "title" | "url" | "site" | "board" | "external_id" | "location" | "applied_date" | "status" | "notes", string>>;
  // Raw status (lowercased) -> statuses. Anything not listed => submission unknown.
  statuses: Record<string, { submission: "not_submitted" | "submitted" | "unknown"; response?: "none" | "action_needed" | "moved_ahead" | "rejected"; job_status?: "open" | "closed" }>;
}

export interface ImportRecord {
  dedupe_key: string; site: string; board: string | null; external_id: string | null; url: string;
  company_name: string; title: string; locations: { raw: string; country?: string }[]; countries: string[];
  submission_status: string; response_status: string; submitted_at: string | null; notes: string | null; job_status: string;
}

export interface Report {
  total: number; ready: number; skipped: { row: number; reason: string }[];
  duplicates_in_file: { row: number; same_as_row: number }[];
  unknown_submission: number; unknown_status_values: string[];
  needs_input: { row: number; missing: string[] }[];
  by_submission: Record<string, number>; by_response: Record<string, number>;
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

const SITE_HOSTS: [RegExp, string, RegExp][] = [
  [/(^|\.)greenhouse\.io$/, "greenhouse", /\/([^/]+)\/jobs\/(\d+)/],
  [/^jobs\.lever\.co$/, "lever", /^\/([^/]+)\/([0-9a-f-]{36})/],
  [/^jobs\.ashbyhq\.com$/, "ashby", /^\/([^/]+)\/([0-9a-f-]{36})/],
  [/^jobs\.smartrecruiters\.com$/, "smartrecruiters", /^\/([^/]+)\/([^/?#]+)/],
];

export function siteFromUrl(url: string): { site: string; board: string | null; external_id: string | null } {
  try {
    const u = new URL(url);
    for (const [host, site, path] of SITE_HOSTS) {
      if (host.test(u.hostname)) {
        const m = u.pathname.match(path);
        if (m) return { site, board: m[1].toLowerCase(), external_id: m[2] };
      }
    }
  } catch { /* not a URL */ }
  return { site: "other", board: null, external_id: null };
}

export function dryRun(rows: Record<string, any>[], map: Mapping): { records: ImportRecord[]; report: Report } {
  const get = (r: Record<string, any>, k: keyof Mapping["fields"]) => {
    const f = map.fields[k];
    const v = f ? r[f] : undefined;
    return v === undefined || v === null ? "" : String(v).trim();
  };
  const statuses = Object.fromEntries(Object.entries(map.statuses).map(([k, v]) => [k.toLowerCase().trim(), v]));
  const report: Report = { total: rows.length, ready: 0, skipped: [], duplicates_in_file: [], unknown_submission: 0, unknown_status_values: [], needs_input: [], by_submission: {}, by_response: {} };
  const records: ImportRecord[] = [];
  const seen = new Map<string, number>();
  const unknownVals = new Set<string>();
  rows.forEach((r, idx) => {
    const row = idx + 1;
    const company = get(r, "company"), title = get(r, "title"), url = get(r, "url");
    const missing = [!company && "company", !title && "title", !url && "url"].filter(Boolean) as string[];
    if (!company || !title || !url || !/^https?:\/\//i.test(url)) {
      report.skipped.push({ row, reason: missing.length ? `missing ${missing.join(", ")}` : "url is not a web link" });
      return;
    }
    const fromUrl = siteFromUrl(url);
    const site = (get(r, "site") || fromUrl.site).toLowerCase();
    const board = (get(r, "board") || fromUrl.board || "").toLowerCase() || null;
    const external_id = get(r, "external_id") || fromUrl.external_id;
    const key = dedupeKey({ site, board, externalId: external_id, url });
    if (seen.has(key)) {
      report.duplicates_in_file.push({ row, same_as_row: seen.get(key)! });
      return;
    }
    seen.set(key, row);
    const raw = get(r, "status").toLowerCase();
    const st = statuses[raw];
    if (!st) {
      if (raw) unknownVals.add(raw);
    }
    // Unclear whether it was submitted => unknown. Never guessed.
    const submission = st?.submission ?? "unknown";
    const response = st?.response ?? "none";
    if (submission === "unknown") report.unknown_submission++;
    const loc = get(r, "location");
    const countries = countriesIn(loc);
    const applied = get(r, "applied_date");
    const appliedIso = applied && !Number.isNaN(Date.parse(applied)) ? new Date(applied).toISOString() : null;
    const needs = [!loc && "location", !countries.length && loc && "country", submission === "submitted" && !appliedIso && "applied date"].filter(Boolean) as string[];
    if (needs.length) report.needs_input.push({ row, missing: needs });
    records.push({
      dedupe_key: key, site, board, external_id: external_id || null, url: cleanUrl(url),
      company_name: company.slice(0, 200), title: title.slice(0, 300),
      locations: loc ? (countries.length ? countries.map((c) => ({ raw: loc, country: c })) : [{ raw: loc }]) : [],
      countries, submission_status: submission, response_status: response,
      submitted_at: submission === "submitted" ? appliedIso : null, notes: get(r, "notes") || null,
      job_status: st?.job_status ?? "open",
    });
    report.by_submission[submission] = (report.by_submission[submission] || 0) + 1;
    report.by_response[response] = (report.by_response[response] || 0) + 1;
  });
  report.ready = records.length;
  report.unknown_status_values = [...unknownVals].sort();
  return { records, report };
}

export function reportMarkdown(r: Report): string {
  const lines = [
    "# Import dry run", "",
    "Nothing has been uploaded. Review this, then import the payload from the dashboard (Settings > Import).", "",
    `- Rows read: ${r.total}`, `- Ready to import: ${r.ready}`, `- Skipped: ${r.skipped.length}`,
    `- Duplicates inside the file: ${r.duplicates_in_file.length}`, `- Submission unknown: ${r.unknown_submission}`,
    `- Submission: ${JSON.stringify(r.by_submission)}`, `- Response: ${JSON.stringify(r.by_response)}`, "",
  ];
  if (r.unknown_status_values.length) lines.push("## Status values with no mapping (treated as submission unknown)", ...r.unknown_status_values.map((v) => `- \`${v}\``), "");
  if (r.skipped.length) lines.push("## Skipped rows", ...r.skipped.map((s) => `- row ${s.row}: ${s.reason}`), "");
  if (r.duplicates_in_file.length) lines.push("## Duplicates in file (first kept)", ...r.duplicates_in_file.map((d) => `- row ${d.row} = row ${d.same_as_row}`), "");
  if (r.needs_input.length) lines.push("## Needs input", ...r.needs_input.map((n) => `- row ${n.row}: ${n.missing.join(", ")}`), "");
  lines.push("Records already in Orbit Desk are never replaced; the dashboard reports how many already existed.");
  return lines.join("\n") + "\n";
}
