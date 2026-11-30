// Render -> check -> upload -> save_draft, for one application. Saves after
// each job so one failure doesn't lose the others. Any render failure is
// reported to agent-api, which keeps the application out of "ready".
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Caller } from "../lib/api.ts";
import { uploadPdf } from "./upload.ts";

const RENDER = join(dirname(fileURLToPath(import.meta.url)), "../../tools/pdf/render.py");

export type Renderer = (input: object, out: string) => { code: number; result: any };

export const pythonRenderer: Renderer = (input, out) => {
  const dir = dirname(out);
  const src = join(dir, "input.json");
  writeFileSync(src, JSON.stringify(input));
  try {
    const stdout = execFileSync("python3", [RENDER, src, out], { encoding: "utf8" });
    return { code: 0, result: JSON.parse(stdout) };
  } catch (e: any) {
    let result = null;
    try { result = JSON.parse(e.stdout); } catch { /* keep null */ }
    return { code: e.status ?? 1, result };
  }
};

export interface DraftInput {
  country: string;
  documents: { kind: "cv" | "cover_letter"; content: object }[];
  answers: { question_id?: string; question: string; answer: string | null; required: boolean }[];
}

export async function saveDraft(call: Caller, runId: string, appId: string, input: DraftInput, deps: { render?: Renderer; upload?: typeof uploadPdf } = {}) {
  const render = deps.render ?? pythonRenderer;
  const upload = deps.upload ?? uploadPdf;
  // Temporary files live outside the repo and are removed afterwards.
  const dir = mkdtempSync(join(tmpdir(), "orbit-draft-"));
  try {
    const docs = [];
    for (const d of input.documents) {
      const out = join(dir, `${d.kind}.pdf`);
      const { code, result } = render(d.content, out);
      if (!result || !result.check?.exists) {
        // No PDF: tell agent-api (status becomes error, never ready).
        docs.push({ kind: d.kind, storage_path: null, claims: result?.claims ?? [], pdf: null });
        continue;
      }
      const up = await upload(call, runId, appId, d.kind, out);
      docs.push({
        kind: d.kind, storage_path: up.storage_path, claims: result.claims,
        pdf: { pages: result.check.pages, text_ok: !!result.check.text_ok && code !== 1, employer_found: !!result.check.employer_found },
      });
    }
    return await call("jobs.save_draft", { run_id: runId, application_id: appId, country: input.country, documents: docs, answers: input.answers });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
