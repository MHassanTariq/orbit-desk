import { describe, expect, it } from "vitest";
import { assessReadiness, type CareerFact } from "../../supabase/functions/_shared/core/index.ts";

const facts: CareerFact[] = [{ id: "f1", kind: "role", text: "Engineer at Fakecorp building APIs", confirmed: true, employer: "Fakecorp" }];
const goodPdf = { exists: true, pages: 1, text_ok: true, employer_found: true };
const base = {
  docs: [
    { kind: "cv" as const, claims: [{ text: "Built APIs at Fakecorp.", fact_ids: ["f1"] }], pdf: goodPdf },
    { kind: "cover_letter" as const, claims: [{ text: "I built APIs at Fakecorp.", fact_ids: ["f1"] }], pdf: goodPdf },
  ],
  answers: [
    { question: "Will you require visa sponsorship?", required: true, answer: "Yes" },
    { question: "Why us?", required: false, answer: "Because." },
  ],
  facts,
  approved: [{ question: "Will you require visa sponsorship", answer: "Yes", country: "DE" }],
  country: "DE",
  employer: "Samplesoft",
};

describe("readiness", () => {
  it("passes a clean draft", () => {
    expect(assessReadiness(base)).toMatchObject({ ready: true, status: "ready" });
  });
  it("made-up fact stops ready", () => {
    const r = assessReadiness({ ...base, docs: [{ ...base.docs[0], claims: [{ text: "Won an award.", fact_ids: ["f99"] }] }, base.docs[1]] });
    expect(r.ready).toBe(false);
  });
  it("missing required answer stops ready", () => {
    expect(assessReadiness({ ...base, answers: [{ question: "Portfolio link", required: true, answer: "" }] }).ready).toBe(false);
  });
  it("reversed visa answer stops ready", () => {
    const r = assessReadiness({ ...base, answers: [{ question: "Will you require visa sponsorship?", required: true, answer: "No" }] });
    expect(r.ready).toBe(false);
    expect(r.problems.join()).toContain("differs");
  });
  it("visa answer approved for another country stops ready", () => {
    expect(assessReadiness({ ...base, country: "NL" }).ready).toBe(false);
  });
  it("failed PDF stops ready", () => {
    expect(assessReadiness({ ...base, docs: [{ ...base.docs[0], pdf: null }] }).status).toBe("error");
    expect(assessReadiness({ ...base, docs: [{ ...base.docs[0], pdf: { ...goodPdf, pages: 3 } }] }).ready).toBe(false);
    expect(assessReadiness({ ...base, docs: [base.docs[0], { ...base.docs[1], pdf: { ...goodPdf, employer_found: false } }] }).ready).toBe(false);
  });
  it("demographic answers are never auto-filled", () => {
    expect(assessReadiness({ ...base, answers: [{ question: "Gender", required: false, answer: "Prefer not to say" }] }).ready).toBe(false);
    expect(assessReadiness({ ...base, answers: [{ question: "Gender", required: true, answer: null }] }).ready).toBe(true);
  });
});
