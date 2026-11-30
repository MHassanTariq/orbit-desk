import { excerpt } from "./text.ts";

export interface MatchCandidate {
  application_id: string;
  company: string;
  title: string;
  company_domains?: string[];
  thread_ids?: string[];
}

export interface EmailMeta {
  thread_id: string;
  sender: string; // "Name <addr@domain>"
  subject: string;
  snippet: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const senderDomain = (sender: string) => (sender.match(/@([a-z0-9.-]+)/i)?.[1] || "").toLowerCase();

const ATS_SENDERS = ["greenhouse.io", "greenhouse-mail.io", "ashbyhq.com", "lever.co", "hire.lever.co", "workablemail.com", "smartrecruiters.com", "myworkday.com", "recruitee.com", "personio.de", "teamtailor.com", "teamtailor-mail.com"];

// Suggests a match with a confidence. Claude makes the final classification;
// this gives deterministic evidence and a floor for "Needs checking".
export function matchEmail(e: EmailMeta, cands: MatchCandidate[]): { application_id: string | null; confidence: number; reason: string } {
  const thread = cands.find((c) => c.thread_ids?.includes(e.thread_id));
  if (thread) return { application_id: thread.application_id, confidence: 0.95, reason: "same thread" };
  const dom = senderDomain(e.sender);
  const text = norm(`${e.subject} ${e.snippet} ${e.sender}`);
  const scored = cands.map((c) => {
    let s = 0;
    const why: string[] = [];
    if (c.company_domains?.some((d) => dom === d || dom.endsWith("." + d))) { s += 0.5; why.push("sender domain"); }
    if (text.includes(norm(c.company))) { s += 0.3; why.push("company named"); }
    if (text.includes(norm(c.title))) { s += 0.3; why.push("role named"); }
    if (ATS_SENDERS.some((d) => dom === d || dom.endsWith("." + d))) { s += 0.05; why.push("job-site sender"); }
    return { c, s: Math.min(s, 0.9), why };
  }).sort((a, b) => b.s - a.s);
  const best = scored[0];
  if (!best || best.s < 0.3) return { application_id: null, confidence: 0, reason: "no match" };
  // Two companies equally likely, or the same company with two roles and no
  // role named: unclear.
  if (scored[1] && scored[1].s === best.s) return { application_id: null, confidence: best.s / 2, reason: "ambiguous: " + best.why.join(", ") };
  return { application_id: best.c.application_id, confidence: best.s, reason: best.why.join(", ") };
}

export const CONFIDENT = 0.7;

// Heuristics for suspicious recruiter emails. Links and attachments are never
// opened either way; this only flags.
export function suspicious(e: EmailMeta & { reply_to?: string }): string[] {
  const flags: string[] = [];
  const t = `${e.subject} ${e.snippet}`.toLowerCase();
  if (/(whatsapp|telegram|signal)\b/.test(t)) flags.push("asks to move to chat app");
  if (/(gift card|crypto|bitcoin|wire transfer|pay(ment)? (for|of) (training|equipment)|upfront fee|cheque)/.test(t)) flags.push("payment request");
  if (/(bank details|passport (copy|scan)|social security|national insurance number|ssn)/.test(t)) flags.push("asks for sensitive documents");
  if (/@(gmail|outlook|hotmail|yahoo|proton(mail)?)\./i.test(e.sender) && /(recruit|hiring|offer|position)/.test(t)) flags.push("free-mail recruiter");
  if (e.reply_to && senderDomain(e.reply_to) && senderDomain(e.reply_to) !== senderDomain(e.sender)) flags.push("reply-to differs from sender");
  if (/(offer|hired).{0,40}(without|no) interview/.test(t)) flags.push("offer without interview");
  return flags;
}

export const emailExcerpt = (s: string) => excerpt(s, 280);
