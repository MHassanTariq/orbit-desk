// agent-api: the only way scheduled tasks touch Supabase. Fixed, validated
// actions; no raw SQL, deletes, approvals, or changes to settings or career
// facts. Each key belongs to one task and is refused for the other task's
// actions. Keys are stored only as SHA-256 hashes.
import {
  assessReadiness, categorize, dedupeKey, looksLikeInjection, normalizeQuestion, rank,
  validate, ValidationError, UUID, EMAIL_TYPES, type Schema, type CareerFact,
} from "../_shared/core/index.ts";

export interface Db {
  // Runs fn in one transaction. q(sql, params) returns rows.
  tx<T>(fn: (q: (sql: string, params?: unknown[]) => Promise<any[]>) => Promise<T>): Promise<T>;
}

export interface Storage {
  signedUploadUrl(path: string): Promise<{ url: string; token: string }>;
  // Returns null when the object doesn't exist.
  head(path: string): Promise<{ size: number } | null>;
  // First bytes of the object, for checking the PDF page count.
  read(path: string): Promise<Uint8Array | null>;
}

type Task = "inbox" | "jobs" | "any";
type Q = (sql: string, params?: unknown[]) => Promise<any[]>;
interface Ctx { owner: string; task: "inbox" | "jobs"; q: Q; storage: Storage }
interface Action { task: Task; input: Schema; run: (ctx: Ctx, input: any) => Promise<unknown> }

const S = (max = 500, extra: object = {}) => ({ t: "string", max, ...extra }) as const;
const ID = { t: "string", pattern: UUID } as const;
const OPT = <T extends object>(s: T) => ({ ...s, optional: true, nullable: true }) as T;

const MAX_BODY = 1_000_000;

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function ownRun(ctx: Ctx, run: string) {
  const r = await ctx.q("select 1 from public.runs where id = $1 and owner_id = $2 and task = $3 and status = 'running'", [run, ctx.owner, ctx.task]);
  if (!r.length) throw new ApiError(409, "run is not a running run of this task");
}

export class ApiError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

// Counts pages in a PDF by its page objects. Good for the files our
// generator writes; not a general PDF parser.
export function countPdfPages(bytes: Uint8Array): number | null {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 8));
  if (!head.startsWith("%PDF-")) return null;
  const text = new TextDecoder("latin1").decode(bytes);
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
}

const JOB_IN: Schema = {
  t: "object",
  fields: {
    site: S(40), board: OPT(S(200)), external_id: OPT(S(200)), url: S(2000, { pattern: /^https:\/\// }), apply_url: OPT(S(2000, { pattern: /^https:\/\// })),
    company_id: OPT(ID), company_name: S(200), title: S(300),
    locations: { t: "array", max: 50, of: { t: "object", fields: { raw: S(300), country: OPT(S(2, { pattern: /^[A-Za-z]{2}$/ })), city: OPT(S(200)) } } },
    description: OPT(S(100_000)), salary_text: OPT(S(500)), posted_at: OPT(S(40)),
    sponsorship: { t: "string", enum: ["confirmed", "likely", "unknown", "none"] },
    sponsorship_evidence: OPT(S(2000)), sponsorship_checked_at: OPT(S(40)), ranking_note: OPT(S(1000)),
  },
};

const CLAIMS: Schema = { t: "array", max: 200, of: { t: "object", fields: { text: S(2000), fact_ids: { t: "array", max: 20, of: ID } } } };

export const ACTIONS: Record<string, Action> = {
  // ---- both tasks (each only for its own runs) ----
  "run.start": { task: "any", input: { t: "object", fields: {} }, run: async (c) => (await c.q("select private.start_run($1, $2) id", [c.owner, c.task]))[0] },
  "run.finish": {
    task: "any",
    input: { t: "object", fields: { run_id: ID, status: { t: "string", enum: ["succeeded", "failed"] }, counts: { t: "object", fields: {}, open: true, optional: true }, summary: OPT(S(4000)), error: OPT(S(2000)) } },
    run: async (c, i) => {
      for (const v of Object.values(i.counts || {})) if (typeof v !== "number") throw new ApiError(400, "counts must be numbers");
      await c.q("select private.finish_run($1, $2, $3, $4, $5, $6, $7)", [c.owner, c.task, i.run_id, i.status, JSON.stringify(i.counts || {}), i.summary ?? null, i.error ?? null]);
      return { finished: true };
    },
  },

  // ---- inbox ----
  "inbox.sync_state": { task: "inbox", input: { t: "object", fields: {} }, run: async (c) => (await c.q("select private.inbox_sync_state($1) s", [c.owner]))[0]?.s ?? null },
  "inbox.candidates": { task: "inbox", input: { t: "object", fields: {} }, run: async (c) => (await c.q("select private.inbox_candidates($1) s", [c.owner]))[0].s },
  "inbox.save_events": {
    task: "inbox",
    input: {
      t: "object",
      fields: {
        run_id: ID,
        events: {
          t: "array", max: 200,
          of: {
            t: "object",
            fields: {
              gmail_message_id: S(200, { pattern: /^[A-Za-z0-9_-]+$/ }), gmail_thread_id: S(200, { pattern: /^[A-Za-z0-9_-]+$/ }),
              sender: S(320), sent_at: S(40), type: { t: "string", enum: EMAIL_TYPES }, confidence: { t: "number", min: 0, max: 1 },
              excerpt: S(300), application_id: OPT(ID), suspicious: { t: "boolean", optional: true },
              suspicious_reasons: { t: "array", max: 10, of: S(100), optional: true },
            },
          },
        },
      },
    },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      const out = { inserted: 0, duplicate: 0 };
      for (const e of i.events) {
        if (Number.isNaN(Date.parse(e.sent_at))) throw new ApiError(400, "bad sent_at");
        const [r] = await c.q("select private.save_email_event($1, $2) r", [c.owner, JSON.stringify(e)]);
        out[r.r as "inserted" | "duplicate"]++;
      }
      return out;
    },
  },
  "inbox.advance_sync": {
    task: "inbox",
    input: { t: "object", fields: { run_id: ID, synced_through: S(40) } },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      if (Number.isNaN(Date.parse(i.synced_through))) throw new ApiError(400, "bad synced_through");
      return (await c.q("select private.advance_inbox_sync($1, $2) s", [c.owner, i.synced_through]))[0].s;
    },
  },

  // ---- jobs ----
  "jobs.settings": { task: "jobs", input: { t: "object", fields: {} }, run: async (c) => (await c.q("select private.jobs_settings($1) s", [c.owner]))[0]?.s ?? null },
  "jobs.inbox_status": {
    task: "jobs", input: { t: "object", fields: {} },
    run: async (c) => {
      const all = (await c.q("select private.last_runs($1) s", [c.owner]))[0].s;
      return all.inbox ?? null; // status and counts only
    },
  },
  "jobs.companies": { task: "jobs", input: { t: "object", fields: {} }, run: async (c) => (await c.q("select private.list_companies($1) s", [c.owner]))[0].s },
  "jobs.save_companies": {
    task: "jobs",
    input: {
      t: "object",
      fields: {
        companies: {
          t: "array", max: 100,
          of: { t: "object", fields: { name: S(200), country: OPT(S(2)), site: OPT(S(40)), board: OPT(S(200)), careers_url: OPT(S(2000, { pattern: /^https:\/\// })), relevance: S(2000), relevance_source: S(2000, { pattern: /^https:\/\// }), unsupported_site: { t: "boolean", optional: true } } },
        },
      },
    },
    run: async (c, i) => {
      const ids = [];
      for (const co of i.companies) ids.push((await c.q("select private.save_company($1, $2) id", [c.owner, JSON.stringify(co)]))[0].id);
      return { ids };
    },
  },
  "jobs.save_jobs": {
    task: "jobs",
    input: { t: "object", fields: { run_id: ID, jobs: { t: "array", max: 200, of: JOB_IN } } },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      const s = (await c.q("select private.jobs_settings($1) s", [c.owner]))[0]?.s;
      if (!s) throw new ApiError(409, "settings missing");
      const rules = { countries: s.countries, title_include: s.title_include, title_exclude: s.title_exclude, needs_sponsorship: s.needs_sponsorship || {} };
      const results = [];
      for (const j of i.jobs) {
        const countries = [...new Set(j.locations.map((l: any) => (l.country || "").toUpperCase()).filter(Boolean))] as string[];
        const r = rank({ title: j.title, countries, sponsorship: j.sponsorship, posted_at: j.posted_at }, rules);
        const row = {
          ...j,
          ranking_note: undefined,
          dedupe_key: dedupeKey({ site: j.site, board: j.board, externalId: j.external_id, url: j.url }),
          countries,
          matched: r.matched,
          ranking_score: r.score,
          ranking_reason: [r.reasons.join("; "), j.ranking_note].filter(Boolean).join(" | "),
          injection_flag: looksLikeInjection(`${j.title}\n${j.description || ""}`),
        };
        results.push((await c.q("select private.save_job($1, $2) r", [c.owner, JSON.stringify(row)]))[0].r);
      }
      return results;
    },
  },
  "jobs.board_check": {
    task: "jobs",
    input: {
      t: "object",
      fields: {
        run_id: ID, site: S(40), board: S(200), ok: { t: "boolean" }, error: OPT(S(500)),
        seen: { t: "array", max: 5000, of: { t: "object", fields: { external_id: OPT(S(200)), url: S(2000) } } },
      },
    },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      if (!i.ok && i.seen.length) throw new ApiError(400, "a failed check can't report seen jobs");
      const keys = i.seen.map((x: any) => dedupeKey({ site: i.site, board: i.board, externalId: x.external_id, url: x.url }));
      return (await c.q("select private.record_board_check($1, $2, $3, $4, $5, $6, $7) r", [c.owner, i.run_id, i.site.toLowerCase(), i.board.toLowerCase(), i.ok, keys, i.error ?? null]))[0].r;
    },
  },
  "jobs.claim": {
    task: "jobs",
    input: { t: "object", fields: { run_id: ID } },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      return { application_ids: (await c.q("select private.claim_for_prep($1, $2) ids", [c.owner, i.run_id]))[0].ids };
    },
  },
  "jobs.context": {
    task: "jobs",
    input: { t: "object", fields: { run_id: ID, application_id: ID } },
    run: async (c, i) => (await c.q("select private.prep_context($1, $2, $3) s", [c.owner, i.run_id, i.application_id]))[0].s,
  },
  "jobs.save_questions": {
    task: "jobs",
    input: {
      t: "object",
      fields: {
        job_id: ID,
        questions: {
          t: "array", max: 200,
          of: { t: "object", fields: { text: S(2000), kind: S(40), options: { t: "array", max: 500, of: S(500) }, required: { t: "boolean" }, source: { t: "string", enum: ["api", "browser"] } } },
        },
      },
    },
    run: async (c, i) => {
      const qs = i.questions.map((q: any) => ({ ...q, normalized: normalizeQuestion(q.text), category: categorize(q.text) }));
      return { saved: (await c.q("select private.save_questions($1, $2, $3) n", [c.owner, i.job_id, JSON.stringify(qs)]))[0].n };
    },
  },
  "jobs.upload_url": {
    task: "jobs",
    input: { t: "object", fields: { run_id: ID, application_id: ID, kind: { t: "string", enum: ["cv", "cover_letter", "other"] } } },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      const ok = await c.q("select 1 from public.applications where id = $1 and owner_id = $2 and prep_claimed_by = $3 and preparation_status = 'preparing'", [i.application_id, c.owner, i.run_id]);
      if (!ok.length) throw new ApiError(409, "application is not claimed by this run");
      // The path is fixed by the server: one application, one file.
      const path = `${c.owner}/${i.application_id}/${i.kind}-${Date.now()}.pdf`;
      const u = await c.storage.signedUploadUrl(path);
      return { path, signed_url: u.url, token: u.token };
    },
  },
  "jobs.save_draft": {
    task: "jobs",
    input: {
      t: "object",
      fields: {
        run_id: ID, application_id: ID, country: S(2, { pattern: /^[A-Za-z]{2}$/ }),
        documents: {
          t: "array", max: 5,
          of: { t: "object", fields: { kind: { t: "string", enum: ["cv", "cover_letter", "other"] }, storage_path: OPT(S(500)), claims: CLAIMS, pdf: OPT({ t: "object", fields: { text_ok: { t: "boolean" }, employer_found: { t: "boolean" }, pages: { t: "number", int: true, min: 0, max: 50 } } }) } },
        },
        answers: { t: "array", max: 200, of: { t: "object", fields: { question_id: OPT(ID), question: S(2000), answer: OPT(S(10_000)), required: { t: "boolean" } } } },
      },
    },
    run: async (c, i) => {
      await ownRun(c, i.run_id);
      const ctx = (await c.q("select private.prep_context($1, $2, $3) s", [c.owner, i.run_id, i.application_id]))[0].s;
      const job = ctx.job;
      const country = i.country.toUpperCase();
      if (!job.countries.includes(country)) throw new ApiError(400, "country is not one of the job's countries");
      const prefix = `${c.owner}/${i.application_id}/`;
      const docs = [];
      for (const d of i.documents) {
        let pdf = null;
        if (d.storage_path) {
          if (!d.storage_path.startsWith(prefix) || d.storage_path.includes("..")) throw new ApiError(400, "storage_path is not for this application");
          const head = await c.storage.head(d.storage_path);
          const bytes = head && head.size > 0 ? await c.storage.read(d.storage_path) : null;
          // Page count is re-checked here; text checks come from the task's run.
          const pages = bytes ? countPdfPages(bytes) : null;
          pdf = pages === null ? { exists: false, pages: 0, text_ok: false, employer_found: false }
            : { exists: true, pages, text_ok: !!d.pdf?.text_ok, employer_found: !!d.pdf?.employer_found };
        }
        docs.push({ ...d, pdf });
      }
      const facts: CareerFact[] = ctx.career_facts;
      const answers = i.answers.map((a: any) => ({ ...a, normalized: normalizeQuestion(a.question), category: categorize(a.question), country }));
      // Required questions saved for the job but missing from the draft count as missing.
      for (const q of ctx.questions) {
        if (q.required && !answers.some((a: any) => a.normalized === q.normalized)) {
          answers.push({ question_id: q.id, question: q.text, answer: null, required: true, normalized: q.normalized, category: q.category, country });
        }
      }
      const r = assessReadiness({ docs, answers, facts, approved: ctx.approved_answers, country, employer: job.company_name });
      const stored = docs.map((d) => ({ kind: d.kind, storage_path: d.storage_path, claims: d.claims, checks: { pdf: d.pdf }, passed: !r.claimIssues.length && !!d.pdf?.exists }));
      await c.q("select private.save_draft($1, $2, $3, $4, $5, $6, $7)", [c.owner, i.run_id, i.application_id, JSON.stringify(stored), JSON.stringify(answers), r.status, JSON.stringify({ problems: r.problems, claim_issues: r.claimIssues, country })]);
      return { status: r.status, problems: r.problems };
    },
  },
  "jobs.prep_error": {
    task: "jobs",
    input: { t: "object", fields: { run_id: ID, application_id: ID, error: S(500) } },
    run: async (c, i) => {
      await c.q("select private.mark_prep_error($1, $2, $3, $4)", [c.owner, i.run_id, i.application_id, i.error]);
      return { recorded: true };
    },
  },
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export function createHandler(deps: { db: Db; storage: Storage; log?: (m: string) => void }) {
  const log = deps.log ?? ((m: string) => console.log(m));
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return json(405, { ok: false, error: "POST only" });
    const key = req.headers.get("x-agent-key");
    if (!key || key.length < 32 || key.length > 200) return json(401, { ok: false, error: "missing or invalid key" });
    const len = Number(req.headers.get("content-length") || 0);
    if (len > MAX_BODY) return json(413, { ok: false, error: "body too large" });
    let body: any;
    try {
      const text = await req.text();
      if (text.length > MAX_BODY) return json(413, { ok: false, error: "body too large" });
      body = JSON.parse(text || "{}");
    } catch {
      return json(400, { ok: false, error: "invalid JSON" });
    }
    const name = typeof body?.action === "string" ? body.action : "";
    const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : undefined;
    if (!action) return json(400, { ok: false, error: "unknown action" });
    const hash = await sha256(key);
    try {
      return await deps.db.tx(async (q) => {
        const [k] = await q("select owner_id, task from private.resolve_key($1)", [hash]);
        if (!k) throw new ApiError(401, "missing or invalid key");
        if (action.task !== "any" && action.task !== k.task) throw new ApiError(403, `this key can't use ${name}`);
        let input;
        try {
          input = validate(body.input ?? {}, action.input, "input");
        } catch (e) {
          if (e instanceof ValidationError) throw new ApiError(400, e.message);
          throw e;
        }
        const data = await action.run({ owner: k.owner_id, task: k.task, q, storage: deps.storage }, input);
        // Log the action and outcome only: never inputs, keys or personal data.
        log(`agent-api ${k.task} ${name} ok`);
        return json(200, { ok: true, data });
      });
    } catch (e: any) {
      if (e instanceof ApiError) {
        log(`agent-api ${name} ${e.status}`);
        return json(e.status, { ok: false, error: e.message });
      }
      // Our own RAISE EXCEPTION messages (SQLSTATE P0001) are safe to return.
      if (e?.code === "P0001") return json(409, { ok: false, error: String(e.message).slice(0, 200) });
      log(`agent-api ${name} 500 ${e?.code ?? ""}`);
      return json(500, { ok: false, error: "internal error" });
    }
  };
}
