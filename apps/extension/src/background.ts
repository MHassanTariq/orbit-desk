// Service worker. Holds the Supabase session in chrome.storage.session, which
// content scripts and page scripts can't read. Only data (never the token)
// is passed into the page.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { identify, samePage, type PageId } from "./page.ts";
import { validateConfig, type Config } from "./config.ts";
import { categorize, normalizeQuestion, reusableAnswer } from "../../../supabase/functions/_shared/core/answers.ts";
import type { FillReport, Plan } from "./fill.ts";

chrome.storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });

const sessionStorage = {
  getItem: async (k: string) => ((await chrome.storage.session.get(k))[k] as string) ?? null,
  setItem: async (k: string, v: string) => chrome.storage.session.set({ [k]: v }),
  removeItem: async (k: string) => chrome.storage.session.remove(k),
};

let client: SupabaseClient | null = null;
async function sb(): Promise<SupabaseClient> {
  if (client) return client;
  const cfg = (await chrome.storage.local.get("config")).config as Config | undefined;
  const bad = cfg ? validateConfig(cfg) : "Set the Supabase URL and publishable key in Options.";
  if (bad || !cfg) throw new Error(bad || "not configured");
  client = createClient(cfg.url, cfg.key, { auth: { storage: sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  return client;
}
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.config) client = null; });

async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

function toB64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) throw new Error("No active tab");
  return tab as chrome.tabs.Tab & { id: number; url: string };
}

// Finds the frame holding a supported form (top page or embedded iframe).
async function findFormFrame(tabId: number): Promise<{ frameId: number; page: PageId } | null> {
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => location.href });
  for (const r of res) {
    const page = identify(String(r.result));
    if (page) return { frameId: r.frameId, page };
  }
  return null;
}

async function approvedFor(page: PageId) {
  const s = await sb();
  const rows = await must<any[]>(s.from("applications").select("id, approved_at, submission_status, preparation_status, job:jobs!inner(id, site, board, external_id, title, company_name)")
    .eq("job.site", page.site).eq("job.board", page.board).not("approved_at", "is", null) as any);
  const hits = rows.filter((r) => samePage(page, r.job));
  return hits.length === 1 ? hits[0] : null;
}

async function status() {
  const s = await sb();
  const { data } = await s.auth.getSession();
  const tab = await activeTab();
  let frame = null, app = null, err = null;
  if (data.session) {
    try {
      frame = await findFormFrame(tab.id);
      if (frame) app = await approvedFor(frame.page);
    } catch (e: any) { err = e.message; }
  }
  return { signedIn: !!data.session, page: frame?.page ?? null, application: app ? { id: app.id, title: app.job.title, company: app.job.company_name, submission_status: app.submission_status } : null, error: err };
}

async function doFill(): Promise<FillReport & { application_id?: string }> {
  const s = await sb();
  const tab = await activeTab();
  const frame = await findFormFrame(tab.id);
  if (!frame) throw new Error("This isn't a supported Greenhouse, Ashby or Lever application form.");
  const app = await approvedFor(frame.page);
  if (!app) throw new Error("No approved application matches this exact job. Nothing was filled.");
  if (app.submission_status === "submitted") throw new Error("This application is already marked submitted.");
  const answers = await must<any[]>(s.from("answers").select("question, answer, category, approved").eq("application_id", app.id).eq("approved", true) as any);
  const library = await must<any[]>(s.from("answers").select("question, answer, category, approved").is("application_id", null).eq("approved", true).eq("category", "general") as any);
  const docs = await must<any[]>(s.from("documents").select("kind, version, storage_path, passed").eq("application_id", app.id).eq("passed", true).order("version", { ascending: false }) as any);
  const files: Plan["files"] = [];
  for (const kind of ["cv", "cover_letter"]) {
    const d = docs.find((x) => x.kind === kind && x.storage_path);
    if (!d) continue;
    const { data: link, error } = await s.storage.from("documents").createSignedUrl(d.storage_path, 60);
    if (error || !link) continue;
    const r = await fetch(link.signedUrl);
    if (!r.ok) continue;
    files.push({ slot: kind === "cv" ? "resume" : "cover_letter", filename: kind === "cv" ? "CV.pdf" : "Cover letter.pdf", base64: toB64(await r.arrayBuffer()) });
  }
  await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame.frameId] }, files: ["fill.js"] });
  const [{ result: pageQs }] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame.frameId] }, func: () => (globalThis as any).__orbitFill.readQuestions(document) });
  const fields = answers.filter((a) => a.answer && a.category !== "demographic").map((a) => ({ question: a.question, answer: a.answer }));
  for (const q of (pageQs as any[]) || []) {
    if (fields.some((f) => f.question === q.text)) continue;
    const reuse = reusableAnswer(q.text, library);
    if (reuse) fields.push({ question: q.text, answer: reuse.answer });
  }
  const plan: Plan = { job: { site: app.job.site, board: app.job.board, external_id: app.job.external_id }, fields, files };
  // Recheck the tab URL hasn't changed since we matched it.
  const again = await chrome.tabs.get(tab.id);
  if (again.url !== tab.url) throw new Error("The page changed. Nothing was filled.");
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame.frameId] }, func: (p: Plan) => (globalThis as any).__orbitFill.fill(p), args: [plan] });
  const report = result as FillReport;
  if (report.ok) {
    const requiredLeft = report.questions.some((q) => q.required && report.fields.find((f) => f.question === q.text)?.state !== "filled");
    await s.from("applications").update({ form_status: requiredLeft ? "partial" : "filled" }).eq("id", app.id);
    const known = await must<any[]>(s.from("questions").select("normalized").eq("job_id", app.job.id) as any);
    const fresh = report.questions.filter((q) => !known.some((k) => k.normalized === normalizeQuestion(q.text)));
    if (fresh.length) {
      await s.from("questions").upsert(fresh.map((q) => ({ job_id: app.job.id, text: q.text, normalized: normalizeQuestion(q.text), kind: q.kind, options: q.options, required: q.required, category: categorize(q.text), source: "extension" })), { onConflict: "job_id,normalized", ignoreDuplicates: true });
    }
  }
  return { ...report, application_id: app.id };
}

async function confirmSubmitted(appId: string) {
  const s = await sb();
  await must(s.from("applications").update({ submission_status: "submitted" }).eq("id", appId).select("id") as any);
  return { ok: true };
}

async function checkConfirmation() {
  const tab = await activeTab();
  const res = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => /thank(s| you) for (your )?(applying|application)|application (has been )?(received|submitted)|we('ve| have) received your application/i.test(document.body?.innerText || "") });
  return { looksSubmitted: res.some((r) => r.result === true) };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only our own extension pages may talk to the background.
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  (async () => {
    switch (msg?.type) {
      case "status": return status();
      case "send_code": { const s = await sb(); const { error } = await s.auth.signInWithOtp({ email: String(msg.email), options: { shouldCreateUser: false } }); if (error) throw new Error(error.message); return { ok: true }; }
      case "verify": { const s = await sb(); const { error } = await s.auth.verifyOtp({ email: String(msg.email), token: String(msg.code), type: "email" }); if (error) throw new Error(error.message); return { ok: true }; }
      case "sign_out": { const s = await sb(); await s.auth.signOut(); return { ok: true }; }
      case "fill": return doFill();
      case "check_confirmation": return checkConfirmation();
      case "confirm_submitted": return confirmSubmitted(String(msg.application_id));
      default: throw new Error("unknown message");
    }
  })().then((r) => reply({ ok: true, data: r }), (e) => reply({ ok: false, error: String(e?.message || e) }));
  return true;
});
