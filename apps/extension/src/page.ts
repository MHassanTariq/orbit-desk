// Exact page identification. The extension fills only when site, board and
// job ID all match the approved application exactly.

export interface PageId { site: "greenhouse" | "ashby" | "lever"; board: string; external_id: string }

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function identify(href: string): PageId | null {
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  const path = u.pathname;
  let m: RegExpMatchArray | null;
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io" || host === "job-boards.eu.greenhouse.io" || host === "boards.eu.greenhouse.io") {
    if ((m = path.match(/^\/([A-Za-z0-9_-]+)\/jobs\/(\d+)\/?$/))) return { site: "greenhouse", board: m[1].toLowerCase(), external_id: m[2] };
    // Embedded form (iframe on the company's own site).
    if (/^\/embed\/job_app\/?$/.test(path)) {
      const b = u.searchParams.get("for"), t = u.searchParams.get("token");
      if (b && t && /^[A-Za-z0-9_-]+$/.test(b) && /^\d+$/.test(t)) return { site: "greenhouse", board: b.toLowerCase(), external_id: t };
    }
    return null;
  }
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    if ((m = path.match(new RegExp(`^/([A-Za-z0-9_.-]+)/(${UUID})/apply/?$`, "i")))) return { site: "lever", board: m[1].toLowerCase(), external_id: m[2].toLowerCase() };
    return null;
  }
  if (host === "jobs.ashbyhq.com") {
    if ((m = path.match(new RegExp(`^/([A-Za-z0-9_.%-]+)/(${UUID})/application/?$`, "i")))) return { site: "ashby", board: decodeURIComponent(m[1]).toLowerCase(), external_id: m[2].toLowerCase() };
    return null;
  }
  return null;
}

export function samePage(a: PageId | null, b: { site: string; board: string | null; external_id: string | null }): boolean {
  return !!a && !!b.board && !!b.external_id && a.site === b.site && a.board === b.board.toLowerCase() && a.external_id === b.external_id.toLowerCase();
}
