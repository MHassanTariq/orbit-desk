import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { saveDraft, pythonRenderer } from "../../tasks/jobs/draft.ts";

const cv = JSON.parse(readFileSync("tools/pdf/fixtures/cv.json", "utf8"));
const letter = JSON.parse(readFileSync("tools/pdf/fixtures/letter.json", "utf8"));

describe("draft", () => {
  it("renders real PDFs, uploads them and sends claims and checks", async () => {
    const calls: [string, any][] = [];
    const call = async (a: string, i: any) => { calls.push([a, i]); return { status: "ready" }; };
    const upload = async (_c: any, _r: string, app: string, kind: string, file: string) => {
      expect(readFileSync(file).subarray(0, 5).toString()).toBe("%PDF-");
      return { storage_path: `owner/${app}/${kind}.pdf`, bytes: 1 };
    };
    await saveDraft(call, "run", "app", { country: "DE", documents: [{ kind: "cv", content: cv }, { kind: "cover_letter", content: letter }], answers: [] }, { upload: upload as any });
    const [, input] = calls[0];
    expect(input.documents[0]).toMatchObject({ kind: "cv", storage_path: "owner/app/cv.pdf", pdf: { pages: 1, text_ok: true } });
    expect(input.documents[1].pdf.employer_found).toBe(true);
    expect(input.documents[0].claims[0].fact_ids).toEqual(["fact-1"]);
  });
  it("a render failure is passed on as a missing PDF", async () => {
    const calls: [string, any][] = [];
    const call = async (a: string, i: any) => { calls.push([a, i]); return {}; };
    await saveDraft(call, "run", "app", { country: "DE", documents: [{ kind: "cv", content: { kind: "cv" } }], answers: [] }, { render: pythonRenderer, upload: (async () => { throw new Error("should not upload"); }) as any });
    expect(calls[0][1].documents[0]).toMatchObject({ storage_path: null, pdf: null });
  });
});
