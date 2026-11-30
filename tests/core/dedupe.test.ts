import { describe, expect, it } from "vitest";
import { cleanUrl, dedupeKey, possibleDuplicates } from "../../supabase/functions/_shared/core/index.ts";

describe("dedupe", () => {
  it("uses site, board and external id", () => {
    expect(dedupeKey({ site: "Greenhouse", board: "ExampleCo", externalId: "123" })).toBe("greenhouse:exampleco:123");
  });
  it("falls back to a cleaned url", () => {
    const a = dedupeKey({ url: "http://www.Jobs.example.test/role/42/?utm_source=x&b=2&a=1#top" });
    const b = dedupeKey({ url: "https://jobs.example.test/role/42?a=1&b=2" });
    expect(a).toBe(b);
  });
  it("treats /apply as the posting", () => {
    expect(cleanUrl("https://jobs.lever.co/fakeco/abc/apply")).toBe(cleanUrl("https://jobs.lever.co/fakeco/abc"));
  });
  it("two jobs at one company have different keys", () => {
    expect(dedupeKey({ site: "ashby", board: "fakeco", externalId: "a1" })).not.toBe(dedupeKey({ site: "ashby", board: "fakeco", externalId: "a2" }));
  });
  it("flags possible duplicates but only when company, title and a country match", () => {
    const job = { key: "k1", company: "Fake Co", title: "Backend Engineer", countries: ["DE"] };
    const hits = possibleDuplicates(job, [
      { key: "k2", company: "fake co", title: "Backend  Engineer", countries: ["DE", "NL"] },
      { key: "k3", company: "Fake Co", title: "Backend Engineer", countries: ["US"] },
      { key: "k4", company: "Fake Co", title: "Frontend Engineer", countries: ["DE"] },
      { key: "k1", company: "Fake Co", title: "Backend Engineer", countries: ["DE"] },
    ]);
    expect(hits.map((h) => h.key)).toEqual(["k2"]);
  });
  it("requires an id or url", () => {
    expect(() => dedupeKey({ site: "greenhouse" })).toThrow();
  });
});
