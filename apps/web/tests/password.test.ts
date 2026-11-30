import { describe, expect, it } from "vitest";
import { MIN_PASSWORD, passwordProblem } from "../src/lib/password.ts";

describe("new password checks", () => {
  const good = "n".repeat(MIN_PASSWORD);
  it("accepts a long, matching, different password", () => expect(passwordProblem("old", good, good)).toBeNull());
  it("refuses a short one", () => expect(passwordProblem("old", "short", "short")).toMatch(/at least/));
  it("refuses a mismatch", () => expect(passwordProblem("old", good, good + " ")).toMatch(/don't match/));
  it("refuses the current one", () => expect(passwordProblem(good, good, good)).toMatch(/already using/));
});
