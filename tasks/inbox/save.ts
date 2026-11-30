// Inbox: takes Claude's classifications of likely application emails,
// matches each to an application with deterministic evidence, flags
// suspicious senders, keeps only a short excerpt, and saves in batches.
// Full emails are never sent anywhere; links and attachments are never opened.
import { CONFIDENT, EMAIL_TYPES, emailExcerpt, matchEmail, suspicious, type EmailType, type MatchCandidate } from "../../supabase/functions/_shared/core/index.ts";
import type { Caller } from "../lib/api.ts";

export interface ClassifiedEmail {
  gmail_message_id: string;
  gmail_thread_id: string;
  sender: string;
  reply_to?: string;
  sent_at: string;
  subject: string;
  snippet: string; // Gmail's snippet or the first lines; trimmed to an excerpt
  type: EmailType; // Claude's classification
  confidence: number; // Claude's confidence in the classification, 0..1
}

const domainsFor = (company: string) => {
  const slug = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return slug ? [`${slug}.com`, `${slug}.io`, `${slug}.co`, `${slug}.co.uk`, `${slug}.de`, `${slug}.nl`] : [];
};

export function buildEvents(emails: ClassifiedEmail[], candidates: any[]) {
  const cands: MatchCandidate[] = candidates.map((c) => ({ application_id: c.application_id, company: c.company, title: c.title, thread_ids: c.thread_ids || [], company_domains: domainsFor(c.company) }));
  return emails.map((e) => {
    if (!(EMAIL_TYPES as readonly string[]).includes(e.type)) throw new Error(`bad type for ${e.gmail_message_id}`);
    const meta = { thread_id: e.gmail_thread_id, sender: e.sender, subject: e.subject, snippet: e.snippet, reply_to: e.reply_to };
    const m = e.type === "unrelated" ? { application_id: null, confidence: 0, reason: "unrelated" } : matchEmail(meta, cands);
    const flags = suspicious(meta);
    const confidence = Math.round(Math.min(1, Math.max(0, e.confidence)) * (m.application_id ? m.confidence : 1) * 100) / 100;
    return {
      gmail_message_id: e.gmail_message_id,
      gmail_thread_id: e.gmail_thread_id,
      sender: e.sender.slice(0, 320),
      sent_at: new Date(e.sent_at).toISOString(),
      type: e.type,
      confidence,
      excerpt: emailExcerpt(`${e.subject} — ${e.snippet}`),
      application_id: m.application_id,
      suspicious: flags.length > 0,
      suspicious_reasons: flags,
      // Below CONFIDENT or suspicious, agent-api saves it to Needs checking and changes no status.
      _will_apply: !!m.application_id && confidence >= CONFIDENT && e.type !== "unrelated" && flags.length === 0,
    };
  });
}

export async function saveEmails(call: Caller, runId: string, emails: ClassifiedEmail[]) {
  const candidates = await call("inbox.candidates");
  const events = buildEvents(emails, candidates);
  const out = { inserted: 0, duplicate: 0, applied: 0, needs_checking: 0, suspicious: 0 };
  for (let i = 0; i < events.length; i += 100) {
    const batch = events.slice(i, i + 100);
    const r = await call("inbox.save_events", { run_id: runId, events: batch.map(({ _will_apply, ...e }) => e) });
    out.inserted += r.inserted;
    out.duplicate += r.duplicate;
  }
  for (const e of events) {
    if (e._will_apply) out.applied++;
    else if (e.type !== "unrelated") out.needs_checking++;
    if (e.suspicious) out.suspicious++;
  }
  return out;
}
