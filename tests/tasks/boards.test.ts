import { describe, expect, it } from "vitest";
import { fetchBoard, greenhouseQuestions, type Fetcher } from "../../tasks/lib/boards.ts";
import { countriesIn, toLocations } from "../../tasks/lib/countries.ts";
import { sponsorshipFromText } from "../../tasks/lib/sponsorship.ts";
import { checkBoards } from "../../tasks/jobs/check-boards.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const routes = (m: Record<string, () => Response | Promise<Response>>): Fetcher => async (url) => {
  for (const [k, v] of Object.entries(m)) if (String(url).includes(k)) return v();
  return new Response("not found", { status: 404 });
};

describe("board readers", () => {
  it("greenhouse: parses and decodes", async () => {
    const f = routes({ "boards/fakeco/jobs": () => json({ jobs: [{ id: 1, title: "Engineer", location: { name: "Berlin, Germany" }, absolute_url: "https://boards.greenhouse.io/fakeco/jobs/1", content: "&lt;p&gt;Build &amp;amp; ship&lt;/p&gt;" }] }) });
    const r = await fetchBoard("greenhouse", "fakeco", f);
    expect(r.ok && r.jobs[0]).toMatchObject({ external_id: "1", description: "Build & ship" });
  });
  it("an empty board is ok, a failure is an error", async () => {
    expect(await fetchBoard("greenhouse", "empty", routes({ "boards/empty": () => json({ jobs: [] }) }))).toEqual({ ok: true, jobs: [] });
    expect(await fetchBoard("greenhouse", "down", routes({ "boards/down": () => json({}, 503) }))).toEqual({ ok: false, error: "HTTP 503" });
    expect(await fetchBoard("greenhouse", "gone", routes({}))).toEqual({ ok: false, error: "HTTP 404" });
    expect((await fetchBoard("lever", "html", routes({ "postings/html": () => new Response("<html>") }))).ok).toBe(false);
    expect(await fetchBoard("ashby", "weird", routes({ "job-board/weird": () => json({ nope: 1 }) }))).toEqual({ ok: false, error: "unexpected response shape" });
    const boom: Fetcher = async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); };
    expect(await fetchBoard("lever", "slow", boom)).toEqual({ ok: false, error: "timeout" });
  });
  it("rejects odd slugs", async () => {
    expect((await fetchBoard("greenhouse", "../x", routes({}))).ok).toBe(false);
  });
  it("lever keeps every location", async () => {
    const f = routes({ "postings/fakeco": () => json([{ id: "abc", text: "Engineer", categories: { location: "London", allLocations: ["London", "Amsterdam", "Remote"] }, hostedUrl: "https://jobs.lever.co/fakeco/abc", createdAt: 1700000000000 }]) });
    const r = await fetchBoard("lever", "fakeco", f);
    expect(r.ok && r.jobs[0].location_texts).toEqual(["London", "Amsterdam", "Remote"]);
    expect(r.ok && r.jobs[0].apply_url).toBe("https://jobs.lever.co/fakeco/abc/apply");
  });
  it("ashby keeps secondary locations and skips unlisted jobs", async () => {
    const f = routes({ "job-board/fakeco": () => json({ jobs: [{ id: "a", title: "Engineer", location: "Dublin", secondaryLocations: [{ location: "Lisbon" }], jobUrl: "https://jobs.ashbyhq.com/fakeco/a" }, { id: "b", title: "Hidden", isListed: false, jobUrl: "https://jobs.ashbyhq.com/fakeco/b" }] }) });
    const r = await fetchBoard("ashby", "fakeco", f);
    expect(r.ok && r.jobs.map((j) => j.location_texts)).toEqual([["Dublin", "Lisbon"]]);
  });
  it("smartrecruiters pages past 100 jobs", async () => {
    const page = (offset: number, n: number) => json({ totalFound: 230, content: Array.from({ length: n }, (_, i) => ({ id: `p${offset + i}`, name: "Engineer", location: { city: "Berlin", country: "de" } })) });
    const f: Fetcher = async (url) => {
      const o = Number(new URL(String(url)).searchParams.get("offset"));
      return page(o, o === 200 ? 30 : 100);
    };
    const r = await fetchBoard("smartrecruiters", "fakeco", f);
    expect(r.ok && r.jobs.length).toBe(230);
  });
  it("smartrecruiters: a failed later page fails the whole check", async () => {
    let n = 0;
    const f: Fetcher = async () => (n++ === 0 ? json({ totalFound: 200, content: Array.from({ length: 100 }, (_, i) => ({ id: `x${i}`, name: "E" })) }) : json({}, 500));
    expect((await fetchBoard("smartrecruiters", "fakeco", f)).ok).toBe(false);
  });
});

describe("greenhouse questions", () => {
  it("captures exact wording, type, options and required flag", async () => {
    const f = routes({
      "jobs/123?questions=true": () => json({
        questions: [
          { label: "First Name", required: true, fields: [{ name: "first_name", type: "input_text", values: [] }] },
          { label: "Will you now or in the future require sponsorship?", required: true, fields: [{ name: "question_1", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] }] },
        ],
        compliance: [{ type: "eeoc", questions: [{ label: "Gender", required: false, fields: [{ type: "multi_value_single_select", values: [{ label: "Decline To Self Identify", value: 3 }] }] }] }],
      }),
    });
    const r = await greenhouseQuestions("fakeco", "123", f);
    expect(r.ok && r.questions).toEqual([
      { text: "First Name", kind: "input_text", options: [], required: true, source: "api" },
      { text: "Will you now or in the future require sponsorship?", kind: "multi_value_single_select", options: ["Yes", "No"], required: true, source: "api" },
      { text: "Gender", kind: "multi_value_single_select", options: ["Decline To Self Identify"], required: false, source: "api" },
    ]);
  });
});

describe("countries", () => {
  it("keeps every country of a multi-country job", () => {
    expect(countriesIn("London, UK / Amsterdam, Netherlands / Berlin")).toEqual(["DE", "GB", "NL"]);
    expect(countriesIn("Austin, TX")).toEqual(["US"]);
    expect(countriesIn("Remote - EMEA")).toEqual([]);
    expect(toLocations(["Remote"])).toEqual([{ raw: "Remote", country: null }]);
  });
  it("doesn't read 'us' inside words", () => {
    expect(countriesIn("Business Park, Dublin")).toEqual(["IE"]);
  });
});

describe("sponsorship evidence", () => {
  it("reads explicit statements only", () => {
    expect(sponsorshipFromText("Unfortunately we are unable to offer visa sponsorship for this role.").level).toBe("none");
    expect(sponsorshipFromText("Visa sponsorship is available for this position.").level).toBe("confirmed");
    expect(sponsorshipFromText("We are a licensed sponsor.").level).toBe("unknown");
    expect(sponsorshipFromText("Great team.").evidence).toBeNull();
  });
});

describe("check-boards", () => {
  it("records failures as errors and saves jobs from working boards", async () => {
    const calls: [string, any][] = [];
    const call = async (a: string, i: any = {}) => {
      calls.push([a, i]);
      if (a === "jobs.companies") return [
        { id: "c1", name: "Fakeco", site: "greenhouse", board: "fakeco" },
        { id: "c2", name: "Downco", site: "lever", board: "downco" },
        { id: "c3", name: "Otherco", site: "workday", board: "otherco" },
      ];
      if (a === "jobs.save_jobs") return i.jobs.map(() => ({ id: "x" }));
      if (a === "jobs.board_check") return { closed: 0 };
      return null;
    };
    const f = routes({
      "boards/fakeco/jobs": () => json({ jobs: [{ id: 7, title: "Engineer", location: { name: "Amsterdam" }, absolute_url: "https://boards.greenhouse.io/fakeco/jobs/7", content: "We can offer visa sponsorship." }] }),
      "postings/downco": () => json({}, 500),
    });
    const s = await checkBoards(call, "00000000-0000-4000-8000-000000000009", { fetcher: f, today: new Date("2026-11-30T00:00:00Z") });
    expect(s).toMatchObject({ boards: 2, jobs_saved: 1, failed: [{ site: "lever", board: "downco", error: "HTTP 500" }] });
    const saved = calls.find(([a]) => a === "jobs.save_jobs")![1].jobs[0];
    expect(saved).toMatchObject({ sponsorship: "confirmed", sponsorship_checked_at: "2026-11-30T00:00:00.000Z", locations: [{ raw: "Amsterdam", country: "NL" }] });
    const checks = calls.filter(([a]) => a === "jobs.board_check").map(([, i]) => [i.board, i.ok]);
    expect(checks).toEqual([["fakeco", true], ["downco", false]]);
  });
});
