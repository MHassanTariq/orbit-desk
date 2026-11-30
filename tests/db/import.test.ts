import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { OTHER, OWNER, agent, as, pool, reset } from "./helpers.ts";
import { dryRun } from "../../tools/import/import.ts";

beforeEach(reset);
afterAll(() => pool.end());

const map = JSON.parse(readFileSync("tools/import/mapping.example.json", "utf8"));
const { records } = dryRun([
  { company: "Fakeco", role: "Backend Engineer", link: "https://boards.greenhouse.io/fakeco/jobs/123", location: "Berlin", applied_on: "2026-02-01", status: "rejected" },
  { company: "Samplesoft", role: "Data Engineer", link: "https://careers.example.test/9", location: "London", status: "unclear" },
], map);
const imp = (who: string, approved = true) => as(who, (c) => c.query("select public.import_records($1, $2) r", [JSON.stringify(records), approved])).then((r) => r.rows[0].r);

describe("import_records", () => {
  it("needs the report approved and a signed-in user", async () => {
    await expect(imp(OWNER, false)).rejects.toThrow(/approve/);
    await expect(as("anon", (c) => c.query("select public.import_records('[]', true)"))).rejects.toThrow(/permission denied/);
  });
  it("imports once, never replaces, keeps unknown submissions out of offers", async () => {
    expect(await imp(OWNER)).toEqual({ created: 2, already_existed: 0 });
    await as(OWNER, (c) => c.query("update public.applications set notes = 'my edit'"));
    expect(await imp(OWNER)).toEqual({ created: 0, already_existed: 2 });
    const rows = await agent("select j.company_name, a.submission_status, a.response_status, a.notes from public.applications a join public.jobs j on j.id = a.job_id order by 1");
    expect(rows).toEqual([
      { company_name: "Fakeco", submission_status: "submitted", response_status: "rejected", notes: "my edit" },
      { company_name: "Samplesoft", submission_status: "unknown", response_status: "none", notes: "my edit" },
    ]);
    const hist = await agent("select distinct source from public.application_events where field = 'submission_status'");
    expect(hist).toEqual([{ source: "import" }]);
    const run = (await agent("select private.start_run($1, 'jobs') id", [OWNER]))[0].id;
    expect((await agent("select private.claim_for_prep($1, $2) ids", [OWNER, run]))[0].ids).toEqual([]);
  });
  it("imports only into the caller's own account", async () => {
    await imp(OTHER);
    expect((await agent("select count(*)::int n from public.jobs where owner_id = $1", [OWNER]))[0].n).toBe(0);
  });
});
