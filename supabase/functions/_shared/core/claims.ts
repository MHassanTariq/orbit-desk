// Every claim in a CV or cover letter must cite confirmed career facts.
// An ID alone doesn't prove a sentence is accurate, so the checker also
// flags employers, years, numbers and skills not found in the cited facts.

export interface CareerFact {
  id: string;
  kind: string; // role | education | skill | achievement | certification | right_to_work | other
  text: string;
  confirmed: boolean;
  employer?: string | null;
  start_date?: string | null; // YYYY-MM or YYYY-MM-DD
  end_date?: string | null; // null = current
  skills?: string[];
}

export interface Claim {
  text: string;
  fact_ids: string[];
}

export interface ClaimIssue {
  claim: number;
  kind: "no_facts" | "unknown_fact" | "unconfirmed_fact" | "unsupported_employer" | "unsupported_number" | "unsupported_skill" | "years_claim";
  detail: string;
}

const lc = (s: string) => s.toLowerCase();

export function checkClaims(claims: Claim[], facts: CareerFact[], opts: { knownEmployers?: string[]; skillVocabulary?: string[]; targetEmployer?: string } = {}): ClaimIssue[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const issues: ClaimIssue[] = [];
  const allEmployers = new Set([...(opts.knownEmployers || []), ...facts.map((f) => f.employer || "").filter(Boolean)].map(lc));
  const vocab = (opts.skillVocabulary || []).map(lc);
  claims.forEach((c, i) => {
    if (!c.fact_ids?.length) {
      issues.push({ claim: i, kind: "no_facts", detail: c.text.slice(0, 80) });
      return;
    }
    const cited: CareerFact[] = [];
    for (const id of c.fact_ids) {
      const f = byId.get(id);
      if (!f) issues.push({ claim: i, kind: "unknown_fact", detail: id });
      else if (!f.confirmed) issues.push({ claim: i, kind: "unconfirmed_fact", detail: id });
      else cited.push(f);
    }
    if (!cited.length) return;
    const support = lc(cited.map((f) => [f.text, f.employer || "", ...(f.skills || [])].join(" ")).join(" "));
    const text = lc(c.text);
    // Employers named in the claim must be in the cited facts (the target
    // employer is allowed, e.g. "I'd like to join Acme").
    for (const e of allEmployers) {
      if (e && text.includes(e) && !support.includes(e) && e !== lc(opts.targetEmployer || "\u0000")) {
        issues.push({ claim: i, kind: "unsupported_employer", detail: e });
      }
    }
    // Every number (including years and percentages) must appear in the facts.
    for (const m of c.text.matchAll(/\d+(?:[.,]\d+)?/g)) {
      if (!support.includes(m[0].toLowerCase())) issues.push({ claim: i, kind: "unsupported_number", detail: m[0] });
    }
    for (const s of vocab) {
      const re = new RegExp(`(^|[^a-z0-9+#])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9+#]|$)`);
      if (re.test(text) && !re.test(support)) issues.push({ claim: i, kind: "unsupported_skill", detail: s });
    }
    if (/\b\d+\+?\s*(years?|yrs?)\b/i.test(c.text)) {
      // Years of experience must come from yearsOfExperience(), recorded as a
      // derived fact; a free-text "six years" is never copied.
      const derived = cited.some((f) => f.kind === "derived_years");
      if (!derived) issues.push({ claim: i, kind: "years_claim", detail: c.text.slice(0, 80) });
    }
    if (/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(years?|yrs?)\b/i.test(c.text)) {
      issues.push({ claim: i, kind: "years_claim", detail: "spelled-out years: use a derived number" });
    }
  });
  return issues;
}

// Years from confirmed role dates, merging overlaps. Never from skill ratings.
export function yearsOfExperience(facts: CareerFact[], asOf: Date, filter: (f: CareerFact) => boolean = () => true): number {
  const parse = (s: string) => {
    const [y, m = "1", d = "1"] = s.split("-");
    return Date.UTC(Number(y), Number(m) - 1, Number(d));
  };
  const spans = facts
    .filter((f) => f.confirmed && f.kind === "role" && f.start_date && filter(f))
    .map((f) => [parse(f.start_date!), f.end_date ? parse(f.end_date) : asOf.getTime()] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const s of spans) {
    if (!cur || s[0] > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [...s] as [number, number];
    } else cur[1] = Math.max(cur[1], s[1]);
  }
  if (cur) total += cur[1] - cur[0];
  // Round down (never overstate), with ~1 day tolerance for leap-year drift.
  return Math.floor(((total + 86400000) / (365.25 * 86400000)) * 10) / 10;
}
