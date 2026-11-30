import { categorize, normalizeQuestion } from "./answers.ts";
import { checkClaims, type CareerFact, type Claim, type ClaimIssue } from "./claims.ts";

export interface DraftDoc {
  kind: "cv" | "cover_letter" | "other";
  claims: Claim[];
  pdf?: { exists: boolean; pages: number; text_ok: boolean; employer_found: boolean } | null;
}

export interface DraftAnswer {
  question: string;
  required: boolean;
  answer: string | null;
}

export interface ApprovedAnswer {
  question: string;
  answer: string;
  country?: string | null;
}

export interface Readiness {
  ready: boolean;
  status: "ready" | "needs_input" | "error";
  problems: string[];
  claimIssues: ClaimIssue[];
}

const PAGE_LIMIT: Record<string, number> = { cv: 2, cover_letter: 1 };

// The only gate to "ready". Owner still approves the final version.
export function assessReadiness(input: {
  docs: DraftDoc[];
  answers: DraftAnswer[];
  facts: CareerFact[];
  approved: ApprovedAnswer[];
  country: string; // job country the answers are for
  employer: string;
  knownEmployers?: string[];
  skillVocabulary?: string[];
}): Readiness {
  const problems: string[] = [];
  let hardError = false;
  const claimIssues: ClaimIssue[] = [];
  if (!input.docs.some((d) => d.kind === "cv")) problems.push("no CV");
  for (const d of input.docs) {
    const iss = checkClaims(d.claims, input.facts, { knownEmployers: input.knownEmployers, skillVocabulary: input.skillVocabulary, targetEmployer: input.employer });
    claimIssues.push(...iss);
    if (iss.length) problems.push(`${d.kind}: ${iss.length} claim issue(s)`);
    const p = d.pdf;
    if (!p || !p.exists) { problems.push(`${d.kind}: PDF not created`); hardError = true; continue; }
    const lim = PAGE_LIMIT[d.kind];
    if (lim && (p.pages < 1 || p.pages > lim)) problems.push(`${d.kind}: ${p.pages} pages (limit ${lim})`);
    if (!p.text_ok) problems.push(`${d.kind}: PDF text not extractable`);
    if (d.kind === "cover_letter" && !p.employer_found) problems.push(`${d.kind}: employer name not found in PDF`);
  }
  for (const a of input.answers) {
    const cat = categorize(a.question);
    if (cat === "demographic") {
      // Never guessed, stored or autofilled. Left for the owner.
      if (a.answer) problems.push(`demographic question answered automatically: "${a.question.slice(0, 60)}"`);
      continue;
    }
    if (!a.answer || !a.answer.trim()) {
      if (a.required) problems.push(`required answer missing: "${a.question.slice(0, 60)}"`);
      continue;
    }
    if (cat !== "general") {
      const n = normalizeQuestion(a.question);
      const ok = input.approved.find(
        (x) => normalizeQuestion(x.question) === n && (x.country || "").toUpperCase() === input.country.toUpperCase(),
      );
      if (!ok) problems.push(`${cat} answer has no approved answer for ${input.country}: "${a.question.slice(0, 60)}"`);
      else if (ok.answer.trim().toLowerCase() !== a.answer.trim().toLowerCase()) problems.push(`${cat} answer differs from the approved answer: "${a.question.slice(0, 60)}"`);
    }
  }
  const ready = problems.length === 0;
  return { ready, status: ready ? "ready" : hardError ? "error" : "needs_input", problems, claimIssues };
}
