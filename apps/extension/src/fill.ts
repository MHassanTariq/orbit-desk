// Form filling engine. Injected into the job form's frame only when the user
// clicks Fill. It NEVER submits: it doesn't click buttons of type submit,
// call form.submit()/requestSubmit(), or press Enter in fields.
import { identify, samePage, type PageId } from "./page.ts";
import { categorize, matchOption, normalizeQuestion } from "../../../supabase/functions/_shared/core/answers.ts";

export interface PlanField { question: string; answer: string }
export interface PlanFile { slot: "resume" | "cover_letter"; filename: string; base64: string }
export interface Plan { job: { site: string; board: string; external_id: string }; fields: PlanField[]; files: PlanFile[] }
export type FieldState = "filled" | "needs_you" | "failed";
export interface FieldReport { question: string; state: FieldState; reason?: string }
export interface FillReport { ok: boolean; reason?: string; page: PageId | null; fields: FieldReport[]; questions: { text: string; kind: string; options: string[]; required: boolean }[]; captcha: boolean }

const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
const stripReq = (s: string) => clean(s.replace(/\*/g, "").replace(/\(required\)$/i, ""));

interface Q { text: string; kind: "text" | "textarea" | "select" | "radio" | "checkbox" | "file" | "combobox" | "yesno"; required: boolean; el: Element; options: string[] }

function labelFor(el: Element, doc: Document): string {
  const id = (el as HTMLElement).id;
  if (id) {
    const l = doc.querySelector(`label[for="${CSS.escape(id)}"]`) || doc.getElementById(`${id}-label`);
    if (l) return stripReq(l.textContent || "");
  }
  const al = el.getAttribute("aria-labelledby");
  if (al) {
    const t = al.split(/\s+/).map((x) => doc.getElementById(x)?.textContent || "").join(" ");
    if (clean(t)) return stripReq(t);
  }
  const aria = el.getAttribute("aria-label");
  if (aria) return stripReq(aria);
  const wrap = el.closest("label");
  if (wrap) return stripReq(wrap.childNodes[0]?.textContent || wrap.textContent || "");
  return "";
}

// Reads every question on the form: exact wording, type, options, required.
export function readQuestions(doc: Document): Q[] {
  const out: Q[] = [];
  const seenRadio = new Set<string>();
  for (const fs of Array.from(doc.querySelectorAll("fieldset"))) {
    const legend = stripReq(fs.querySelector("legend")?.textContent || "");
    const radios = Array.from(fs.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    if (legend && radios.length) {
      radios.forEach((r) => seenRadio.add(r.name));
      out.push({ text: legend, kind: "radio", el: fs, required: radios.some((r) => r.required) || /\*/.test(fs.querySelector("legend")?.textContent || ""), options: radios.map((r) => labelFor(r, doc)) });
    }
    const yes = fs.querySelectorAll("button[data-yesno]");
    if (legend && yes.length) out.push({ text: legend, kind: "yesno", el: fs, required: /\*/.test(fs.querySelector("legend")?.textContent || ""), options: Array.from(yes).map((b) => clean(b.textContent)) });
  }
  for (const el of Array.from(doc.querySelectorAll("input, textarea, select"))) {
    const t = el as HTMLInputElement;
    if (t.type === "hidden" || t.type === "submit" || t.type === "button" || t.type === "radio" || t.disabled) continue;
    if (t.type === "radio" && seenRadio.has(t.name)) continue;
    const text = labelFor(el, doc);
    if (!text) continue;
    const required = t.required || el.getAttribute("aria-required") === "true";
    const role = el.getAttribute("role");
    if (el.tagName === "SELECT") out.push({ text, kind: "select", el, required, options: Array.from((el as HTMLSelectElement).options).filter((o) => o.value !== "").map((o) => clean(o.textContent)) });
    else if (role === "combobox") {
      const lb = doc.getElementById(el.getAttribute("aria-controls") || "");
      out.push({ text, kind: "combobox", el, required, options: lb ? Array.from(lb.querySelectorAll('[role="option"]')).map((o) => clean(o.textContent)) : [] });
    } else if (t.type === "file") out.push({ text, kind: "file", el, required, options: [] });
    else if (t.type === "checkbox") out.push({ text, kind: "checkbox", el, required, options: [] });
    else out.push({ text, kind: el.tagName === "TEXTAREA" ? "textarea" : "text", el, required, options: [] });
  }
  return out;
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new Event("blur", { bubbles: true }));
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const RESUME = /\b(resume|résumé|cv)\b/i;
const COVER = /\bcover\s*letter\b/i;

// A click that can't submit: never used on submit buttons.
function safeClick(el: HTMLElement) {
  if (el instanceof HTMLButtonElement && (el.type === "submit" || !el.getAttribute("type")) && el.form) throw new Error("refusing to click a submit button");
  if (el instanceof HTMLInputElement && el.type === "submit") throw new Error("refusing to click a submit button");
  el.click();
}

export function fill(plan: Plan, win: Window = window): FillReport {
  const doc = win.document;
  const page = identify(win.location.href);
  const captcha = !!doc.querySelector('.g-recaptcha, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], [data-sitekey]');
  const base = { page, fields: [] as FieldReport[], questions: [] as FillReport["questions"], captcha };
  // Recheck the page right before touching anything.
  if (!samePage(page, plan.job)) return { ok: false, reason: "This page doesn't match the approved application. Nothing was filled.", ...base };
  const qs = readQuestions(doc);
  base.questions = qs.map((q) => ({ text: q.text, kind: q.kind, options: q.options, required: q.required }));
  const answers = new Map(plan.fields.map((f) => [normalizeQuestion(f.question), f.answer]));
  for (const q of qs) {
    const cat = categorize(q.text);
    const rep = (state: FieldState, reason?: string) => base.fields.push({ question: q.text, state, ...(reason ? { reason } : {}) });
    try {
      if (cat === "demographic") { rep("needs_you", "demographic question: left for you"); continue; }
      if (q.kind === "file") {
        const slot = COVER.test(q.text) ? "cover_letter" : RESUME.test(q.text) ? "resume" : null;
        const f = slot && plan.files.find((x) => x.slot === slot);
        if (!f) { rep(q.required ? "needs_you" : "needs_you", "no approved file for this upload"); continue; }
        const input = q.el as HTMLInputElement;
        const dt = new DataTransfer();
        dt.items.add(new File([b64ToBytes(f.base64) as BlobPart], f.filename, { type: "application/pdf" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        // Confirm the filename on the form (some sites replace the input).
        const shown = input.files?.[0]?.name === f.filename || clean(doc.body.innerText).includes(f.filename);
        rep(shown ? "filled" : "failed", shown ? undefined : "file not confirmed: upload it by hand");
        continue;
      }
      const ans = answers.get(normalizeQuestion(q.text));
      if (ans === undefined || ans === null || ans === "") { rep("needs_you", "no approved answer"); continue; }
      switch (q.kind) {
        case "text":
        case "textarea":
          setValue(q.el as HTMLInputElement, ans);
          rep((q.el as HTMLInputElement).value === ans ? "filled" : "failed");
          break;
        case "select": {
          const sel = q.el as HTMLSelectElement;
          const opt = matchOption(ans, q.options);
          if (!opt) { rep("needs_you", "no exact option match"); break; }
          const o = Array.from(sel.options).find((x) => clean(x.textContent) === opt)!;
          setValue(sel, o.value);
          rep(sel.value === o.value ? "filled" : "failed");
          break;
        }
        case "radio": {
          const opt = matchOption(ans, q.options);
          if (!opt) { rep("needs_you", "no exact option match"); break; }
          const r = Array.from((q.el as HTMLElement).querySelectorAll<HTMLInputElement>('input[type="radio"]')).find((x) => labelFor(x, doc) === opt)!;
          safeClick(r);
          rep(r.checked ? "filled" : "failed");
          break;
        }
        case "yesno": {
          const opt = matchOption(ans, q.options);
          if (!opt) { rep("needs_you", "no exact option match"); break; }
          const b = Array.from((q.el as HTMLElement).querySelectorAll<HTMLButtonElement>("button[data-yesno]")).find((x) => clean(x.textContent) === opt)!;
          safeClick(b);
          rep(b.getAttribute("aria-pressed") === "true" ? "filled" : "failed");
          break;
        }
        case "checkbox": {
          const want = /^(yes|true|checked|i agree|agree)$/i.test(ans.trim());
          const no = /^(no|false|unchecked)$/i.test(ans.trim());
          if (!want && !no) { rep("needs_you", "unclear checkbox answer"); break; }
          const c = q.el as HTMLInputElement;
          if (c.checked !== want) safeClick(c);
          rep(c.checked === want ? "filled" : "failed");
          break;
        }
        case "combobox": {
          // Type the exact answer, then choose the option that matches it
          // exactly. Never the first option by default.
          const inp = q.el as HTMLInputElement;
          setValue(inp, ans);
          const lb = doc.getElementById(inp.getAttribute("aria-controls") || "");
          const opts = lb ? Array.from(lb.querySelectorAll<HTMLElement>('[role="option"]')) : [];
          const opt = matchOption(ans, opts.map((o) => clean(o.textContent)));
          if (!opt) { setValue(inp, ""); rep("needs_you", "no exact option match"); break; }
          safeClick(opts.find((o) => clean(o.textContent) === opt)!);
          rep(clean(inp.value) === opt || inp.getAttribute("data-selected") === opt ? "filled" : "failed");
          break;
        }
      }
    } catch (e) {
      rep("failed", String((e as Error).message || e).slice(0, 100));
    }
  }
  return { ok: true, ...base };
}

// Does this look like a "thanks for applying" page? Used only to ASK the
// user whether they submitted; never to record a submission by itself.
export function looksLikeConfirmation(doc: Document): boolean {
  const t = clean(doc.body?.innerText || "").toLowerCase();
  return /thank(s| you) for (your )?(applying|application)|application (has been )?(received|submitted)|we('ve| have) received your application/.test(t);
}

(globalThis as any).__orbitFill = { fill, readQuestions: (d: Document) => readQuestions(d).map(({ el: _e, ...q }) => q), looksLikeConfirmation, identify };
