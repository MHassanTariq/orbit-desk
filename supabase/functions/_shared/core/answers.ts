// Question/answer matching. Exact only: never loose or prefix matching.

export const SENSITIVE_CATEGORIES = ["right_to_work", "sponsorship", "salary", "legal", "clearance", "demographic"] as const;
export type AnswerCategory = (typeof SENSITIVE_CATEGORIES)[number] | "general";

export function normalizeQuestion(q: string): string {
  return (q || "")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\s:?.]+$/g, "")
    .trim();
}

const DEMOGRAPHIC = /\b(gender|sex|pronoun|ethnic|race|racial|hispanic|latin[oax]|disabilit|veteran|military status|sexual orientation|transgender|lgbt|religio|age range|date of birth)\b/i;
const RTW = /\b(right to work|authori[sz]ed to work|work authori[sz]ation|eligible to work|work permit|legally (able|allowed|permitted) to work|citizenship|citizen|visa status|immigration)\b/i;
const SPONSOR = /\b(sponsor(ship)?|visa)\b/i;
const SALARY = /\b(salary|compensation|pay expectations?|desired pay|expected pay|remuneration|current pay|rate)\b/i;
const CLEARANCE = /\b(security clearance|clearance|vetting)\b/i;
const LEGAL = /\b(criminal|convict|background check|non-?compete|restrictive covenant|legal|lawsuit)\b/i;

export function categorize(question: string): AnswerCategory {
  const q = question || "";
  if (DEMOGRAPHIC.test(q)) return "demographic";
  if (SPONSOR.test(q)) return "sponsorship";
  if (RTW.test(q)) return "right_to_work";
  if (CLEARANCE.test(q)) return "clearance";
  if (SALARY.test(q)) return "salary";
  if (LEGAL.test(q)) return "legal";
  return "general";
}

export const isSensitive = (q: string) => categorize(q) !== "general";

export interface SavedAnswer {
  question: string;
  answer: string;
  approved: boolean;
  category?: AnswerCategory;
  country?: string | null;
}

// Automatic reuse only for an exact, non-sensitive, already-approved answer.
export function reusableAnswer(question: string, saved: SavedAnswer[]): SavedAnswer | null {
  if (isSensitive(question)) return null;
  const n = normalizeQuestion(question);
  return saved.find((s) => s.approved && normalizeQuestion(s.question) === n && categorize(s.question) === "general") ?? null;
}

// Choose an option for a select/radio. Exact (case/whitespace-insensitive)
// equality only. "No" never matches "Non-binary"; "Yes" never matches
// "Yes, but I will need sponsorship later".
export function matchOption(answer: string, options: string[]): string | null {
  const n = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const a = n(answer);
  if (!a) return null;
  const hits = options.filter((o) => n(o) === a);
  return hits.length === 1 ? hits[0] : null;
}
