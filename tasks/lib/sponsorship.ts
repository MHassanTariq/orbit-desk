// Sponsorship evidence from the listing text only. A sponsor licence or
// register entry is never treated as proof that a role offers sponsorship.

const NEG = [
  /(unable|not able|cannot|can't|can not|won't|will not|do not|don't|does not|doesn't|are not able to)\s+(to\s+)?(offer|provide|support|sponsor)[^.]{0,40}(visa|sponsorship|work permit)/i,
  /(no|without)\s+(visa\s+)?sponsorship/i,
  /sponsorship (is )?not (available|offered|provided)/i,
  /must (already )?(have|hold) (the )?(right|authori[sz]ation) to work/i,
];
const POS = [
  /(we|company)\s+(can|will|do|are able to)\s+(offer|provide|support)\s+(visa\s+)?sponsorship/i,
  /visa sponsorship (is )?(available|offered|provided)/i,
  /(we|company)\s+(can|will|do)\s+sponsor\s+(work\s+)?visas?/i,
  /relocation (and|&) visa support/i,
];

export function sponsorshipFromText(text: string): { level: "confirmed" | "likely" | "unknown" | "none"; evidence: string | null } {
  const t = text || "";
  for (const r of NEG) {
    const m = t.match(r);
    if (m) return { level: "none", evidence: snippet(t, m.index!) };
  }
  for (const r of POS) {
    const m = t.match(r);
    if (m) return { level: "confirmed", evidence: snippet(t, m.index!) };
  }
  if (/\bvisa\b|\bsponsor/i.test(t)) return { level: "unknown", evidence: snippet(t, t.search(/\bvisa\b|\bsponsor/i)) };
  return { level: "unknown", evidence: null };
}

function snippet(t: string, i: number) {
  return t.slice(Math.max(0, i - 60), i + 140).replace(/\s+/g, " ").trim();
}
