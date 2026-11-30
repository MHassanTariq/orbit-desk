import { describe, expect, it } from "vitest";
import { validate } from "../../supabase/functions/_shared/core/index.ts";

describe("validate", () => {
  const s = { t: "object", fields: { a: { t: "string", max: 3 }, b: { t: "number", optional: true } } } as const;
  it("accepts valid input", () => expect(validate({ a: "x" }, s)).toEqual({ a: "x" }));
  it("rejects unknown fields", () => expect(() => validate({ a: "x", sql: "drop" }, s)).toThrow(/not allowed/));
  it("rejects wrong types", () => expect(() => validate({ a: 1 }, s)).toThrow());
  it("rejects long strings", () => expect(() => validate({ a: "long" }, s)).toThrow());
});
