// Stable keys for jobs. A key is unique per owner (enforced in the database).
// site + board + external ID when available; otherwise the cleaned job URL.

const TRACKING = /^(utm_[a-z]+|gh_src|gh_jid_src|lever-source|lever-origin|source|ref|referrer|src|trk|fbclid|gclid|mc_cid|mc_eid)$/i;

export function cleanUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return raw.trim().toLowerCase();
  }
  u.hash = "";
  u.protocol = "https:";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k));
  keep.sort(([a], [b]) => a.localeCompare(b));
  u.search = "";
  for (const [k, v] of keep) u.searchParams.append(k, v);
  let path = u.pathname.replace(/\/+$/, "");
  // "/apply" is the same job as the posting page on Lever and Ashby.
  path = path.replace(/\/(apply|application)$/i, "");
  u.pathname = path || "/";
  return u.toString().replace(/\/$/, "");
}

export interface KeyInput {
  site?: string | null;
  board?: string | null;
  externalId?: string | null;
  url?: string | null;
}

export function dedupeKey(j: KeyInput): string {
  const site = (j.site || "").trim().toLowerCase();
  const board = (j.board || "").trim().toLowerCase();
  const id = (j.externalId || "").trim();
  if (site && site !== "other" && board && id) return `${site}:${board}:${id.toLowerCase()}`;
  if (j.url) return `url:${cleanUrl(j.url)}`;
  throw new Error("dedupeKey: needs site+board+externalId or a url");
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface DupCandidate {
  key: string;
  company: string;
  title: string;
  countries: string[];
}

// Same company, title and at least one country but a different key:
// a *possible* duplicate. Never deleted automatically.
export function possibleDuplicates(job: DupCandidate, existing: DupCandidate[]): DupCandidate[] {
  return existing.filter(
    (e) =>
      e.key !== job.key &&
      norm(e.company) === norm(job.company) &&
      norm(e.title) === norm(job.title) &&
      e.countries.some((c) => job.countries.map((x) => x.toUpperCase()).includes(c.toUpperCase())),
  );
}
