// Deterministic ranking. Title/country rules are editable in Settings (not
// hard-coded). Listing text can't change the score: only these fields count.

export interface RankRules {
  countries: string[]; // ISO-2, in priority order
  title_include: string[]; // regex sources, case-insensitive
  title_exclude: string[];
  needs_sponsorship: Record<string, boolean>; // per country
}

export interface RankInput {
  title: string;
  countries: string[];
  sponsorship?: "confirmed" | "likely" | "unknown" | "none";
  posted_at?: string | null;
}

export function rank(j: RankInput, r: RankRules, now = new Date()): { score: number; matched: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const re = (s: string) => {
    try { return new RegExp(s, "i"); } catch { return new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }
  };
  if (r.title_exclude.some((x) => re(x).test(j.title))) return { score: 0, matched: false, reasons: ["title excluded by rule"] };
  const inc = r.title_include.length === 0 || r.title_include.some((x) => re(x).test(j.title));
  if (!inc) return { score: 0, matched: false, reasons: ["title not in include rules"] };
  const wanted = j.countries.filter((c) => r.countries.includes(c.toUpperCase()));
  if (!wanted.length) return { score: 0, matched: false, reasons: ["no wanted country"] };
  let score = 50;
  reasons.push("title matches rules");
  const best = Math.min(...wanted.map((c) => r.countries.indexOf(c.toUpperCase())));
  score += Math.max(0, 20 - best * 5);
  reasons.push(`country: ${wanted.join(", ")}`);
  const needs = wanted.every((c) => r.needs_sponsorship[c.toUpperCase()]);
  if (needs) {
    const s = j.sponsorship || "unknown";
    if (s === "none") return { score: 0, matched: false, reasons: [...reasons, "sponsorship needed but listing says none"] };
    score += s === "confirmed" ? 20 : s === "likely" ? 10 : 0;
    reasons.push(`sponsorship evidence: ${s}`);
  } else {
    score += 15;
    reasons.push("no sponsorship needed in a listed country");
  }
  if (j.posted_at) {
    const days = (now.getTime() - new Date(j.posted_at).getTime()) / 86400000;
    if (days <= 7) { score += 10; reasons.push("posted this week"); }
    else if (days > 45) { score -= 10; reasons.push("posted over 45 days ago"); }
  }
  return { score: Math.max(0, Math.min(100, score)), matched: true, reasons };
}
