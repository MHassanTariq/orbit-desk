import { describe, expect, it } from "vitest";
import { checkClaims, yearsOfExperience, type CareerFact } from "../../supabase/functions/_shared/core/index.ts";

const facts: CareerFact[] = [
  { id: "f1", kind: "role", text: "Software Engineer at Fakecorp, built a billing service handling 2 million requests a day", confirmed: true, employer: "Fakecorp", start_date: "2019-01", end_date: "2021-06", skills: ["TypeScript", "Postgres"] },
  { id: "f2", kind: "role", text: "Senior Engineer at Examplesoft", confirmed: true, employer: "Examplesoft", start_date: "2021-03", end_date: null, skills: ["Go"] },
  { id: "f3", kind: "skill", text: "Kubernetes", confirmed: false },
];

describe("claims", () => {
  it("accepts traced claims", () => {
    expect(checkClaims([{ text: "Built a billing service at Fakecorp handling 2 million requests a day using TypeScript.", fact_ids: ["f1"] }], facts, { skillVocabulary: ["typescript", "rust"] })).toEqual([]);
  });
  it("rejects missing, unknown and unconfirmed facts", () => {
    const kinds = checkClaims(
      [
        { text: "I am great.", fact_ids: [] },
        { text: "Led a team.", fact_ids: ["nope"] },
        { text: "Expert in Kubernetes.", fact_ids: ["f3"] },
      ],
      facts,
    ).map((i) => i.kind);
    expect(kinds).toEqual(["no_facts", "unknown_fact", "unconfirmed_fact"]);
  });
  it("flags made-up numbers, employers and skills", () => {
    const kinds = checkClaims([{ text: "At Examplesoft I cut costs by 40% using Rust.", fact_ids: ["f1"] }], facts, { skillVocabulary: ["rust"] }).map((i) => i.kind);
    expect(kinds).toContain("unsupported_employer");
    expect(kinds).toContain("unsupported_number");
    expect(kinds).toContain("unsupported_skill");
  });
  it("flags copied years of experience", () => {
    expect(checkClaims([{ text: "Six years of experience at Fakecorp.", fact_ids: ["f1"] }], facts).map((i) => i.kind)).toContain("years_claim");
  });
  it("computes years from confirmed dates, merging overlaps", () => {
    // 2019-01..2021-06 and 2021-03..2024-01 => 2019-01..2024-01 = 5.0
    expect(yearsOfExperience(facts, new Date(Date.UTC(2024, 0, 1)))).toBe(5);
  });
});
