import { describe, expect, it } from "vitest";
import { categorize, matchOption, reusableAnswer } from "../../supabase/functions/_shared/core/index.ts";

describe("answers", () => {
  it('"No" never matches "Non-binary"', () => {
    expect(matchOption("No", ["Non-binary", "Woman", "Man"])).toBeNull();
    expect(matchOption("No", ["Yes", "No"])).toBe("No");
    expect(matchOption("Yes", ["Yes, but later", "No"])).toBeNull();
  });
  it("categorises sensitive questions", () => {
    expect(categorize("What is your gender identity?")).toBe("demographic");
    expect(categorize("Are you a protected veteran?")).toBe("demographic");
    expect(categorize("Will you now or in the future require visa sponsorship?")).toBe("sponsorship");
    expect(categorize("Are you legally authorized to work in Germany?")).toBe("right_to_work");
    expect(categorize("What are your salary expectations?")).toBe("salary");
    expect(categorize("Why do you want to work here?")).toBe("general");
  });
  it("reuses only exact, approved, non-sensitive answers", () => {
    const saved = [
      { question: "How did you hear about us?", answer: "Company website", approved: true },
      { question: "Do you require sponsorship?", answer: "No", approved: true },
      { question: "Portfolio URL", answer: "https://example.test", approved: false },
    ];
    expect(reusableAnswer("How did you hear about us", saved)?.answer).toBe("Company website");
    expect(reusableAnswer("How did you hear about us? (optional)", saved)).toBeNull();
    expect(reusableAnswer("Do you require sponsorship?", saved)).toBeNull();
    expect(reusableAnswer("Portfolio URL", saved)).toBeNull();
  });
});
