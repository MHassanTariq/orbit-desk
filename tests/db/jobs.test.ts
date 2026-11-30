import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { OWNER, agent, appFor, as, fakeJob, pool, reset, saveJob } from "./helpers.ts";

beforeEach(reset);
afterAll(() => pool.end());

const startRun = async () => (await agent("select private.start_run($1, 'jobs') id", [OWNER]))[0].id as string;
const claim = async (run: string) => (await agent("select private.claim_for_prep($1, $2) ids", [OWNER, run]))[0].ids as string[];
const check = (run: string | null, ok: boolean, seen: string[]) =>
  agent("select private.record_board_check($1, $2, 'greenhouse', 'fakeco', $3, $4, $5) r", [OWNER, run, ok, seen, ok ? null : "HTTP 503"]).then((r) => r[0].r);

describe("jobs", () => {
  it("saving the same job twice doesn't duplicate it and keeps every country", async () => {
    const j = fakeJob({ countries: ["DE"] });
    const a = await saveJob(OWNER, j);
    const b = await saveJob(OWNER, { ...j, countries: ["NL"] });
    expect(b.id).toBe(a.id);
    const [row] = await agent("select countries, (select count(*)::int from public.applications where job_id = $1) apps from public.jobs where id = $1", [a.id]);
    expect(row.countries).toEqual(["DE", "NL"]);
    expect(row.apps).toBe(1);
  });

  it("two jobs at one company are separate; same title elsewhere is a possible duplicate", async () => {
    const a = await saveJob(OWNER, fakeJob({ title: "Backend Engineer" }));
    const b = await saveJob(OWNER, fakeJob({ title: "Frontend Engineer" }));
    expect(b.possible_duplicate_of).toBeNull();
    const c = await saveJob(OWNER, fakeJob({ title: "Backend Engineer", site: "lever", dedupe_key: "url:https://jobs.example.test/x" }));
    expect(c.possible_duplicate_of).toBe(a.id);
    const [n] = await agent("select count(*)::int n from public.jobs");
    expect(n.n).toBe(3);
  });

  it("a failed board check closes nothing; two successful misses close", async () => {
    const j = fakeJob();
    const s = await saveJob(OWNER, j);
    await check(null, false, []);
    await check(null, false, []);
    expect((await agent("select status from public.jobs where id = $1", [s.id]))[0].status).toBe("open");
    await check(null, true, []);
    expect((await agent("select status from public.jobs where id = $1", [s.id]))[0].status).toBe("open");
    await check(null, true, [j.dedupe_key]); // seen again resets the count
    await check(null, true, []);
    expect((await agent("select status from public.jobs where id = $1", [s.id]))[0].status).toBe("open");
    expect((await check(null, true, [])).closed).toBe(1);
  });

  it("selection: limit across old and new, requested first, skips submitted/unknown/dismissed", async () => {
    await agent("update public.settings set daily_limit = 3 where owner_id = $1", [OWNER]);
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await saveJob(OWNER, fakeJob({ ranking_score: 10 * i }))).id);
    await agent("update public.jobs set first_seen_at = now() - interval '30 days' where id = $1", [ids[0]]);
    await as(OWNER, (c) => c.query("update public.applications set preparation_status = 'queued', requested_at = now() where job_id = $1", [ids[0]]));
    await as(OWNER, (c) => c.query("update public.applications set submission_status = 'submitted' where job_id = $1", [ids[5]]));
    await as(OWNER, (c) => c.query("update public.applications set submission_status = 'unknown' where job_id = $1", [ids[4]]));
    await as(OWNER, (c) => c.query("update public.jobs set dismissed = true where id = $1", [ids[3]]));
    const run = await startRun();
    const got = await claim(run);
    const jobsOf = await agent("select job_id from public.applications where id = any($1)", [got]);
    expect(new Set(jobsOf.map((r) => r.job_id))).toEqual(new Set([ids[0], ids[2], ids[1]]));
    expect(got.length).toBe(3);
  });

  it("overlapping runs never prepare the same job twice and share one limit", async () => {
    for (let i = 0; i < 5; i++) await saveJob(OWNER, fakeJob());
    await agent("update public.settings set daily_limit = 3 where owner_id = $1", [OWNER]);
    const [r1, r2] = [await startRun(), await startRun()];
    const [a, b] = await Promise.all([claim(r1), claim(r2)]);
    expect(a.filter((x) => b.includes(x))).toEqual([]);
    expect(a.length + b.length).toBe(3);
  });

  it("a job that misses today's limit is still available tomorrow", async () => {
    await agent("update public.settings set daily_limit = 2 where owner_id = $1", [OWNER]);
    for (let i = 0; i < 3; i++) await saveJob(OWNER, fakeJob());
    const r1 = await startRun();
    const first = await claim(r1);
    for (const id of first) await agent("select private.mark_prep_error($1, $2, $3, 'fake failure')", [OWNER, r1, id]);
    await agent("select private.finish_run($1, 'jobs', $2, 'succeeded', '{}', 'ok', null)", [OWNER, r1]);
    const r2 = await startRun();
    expect(await claim(r2)).toEqual([]); // same day: the limit is used up
    await agent("update public.application_events set created_at = created_at - interval '1 day'");
    const second = await claim(r2);
    expect(second.length).toBe(1);
    expect(first).not.toContain(second[0]);
  });

  it("finishing jobs doesn't reset the limit during a run", async () => {
    await agent("update public.settings set daily_limit = 2 where owner_id = $1", [OWNER]);
    for (let i = 0; i < 4; i++) await saveJob(OWNER, fakeJob());
    const run = await startRun();
    const ids = await claim(run);
    expect(ids.length).toBe(2);
    for (const id of ids) await agent("select private.save_draft($1, $2, $3, '[]', '[]', 'needs_input', '{}')", [OWNER, run, id]);
    expect(await claim(run)).toEqual([]);
  });

  it("a failed run releases its claims", async () => {
    await saveJob(OWNER, fakeJob());
    const r1 = await startRun();
    const ids = await claim(r1);
    await agent("select private.finish_run($1, 'jobs', $2, 'failed', '{}', null, 'fake crash')", [OWNER, r1]);
    const r2 = await startRun();
    expect(await claim(r2)).toEqual(ids);
  });

  it("only save_draft can set ready, and only for the claiming run", async () => {
    const s = await saveJob(OWNER, fakeJob());
    const run = await startRun();
    const [app] = await claim(run);
    const other = await startRun();
    await expect(agent("select private.save_draft($1, $2, $3, '[]', '[]', 'ready', '{}')", [OWNER, other, app])).rejects.toThrow(/not claimed/);
    await agent("select private.save_draft($1, $2, $3, $4, '[]', 'ready', '{}')", [OWNER, run, app, JSON.stringify([{ kind: "cv", storage_path: "x", passed: true }])]);
    expect((await appFor(s.id)).preparation_status).toBe("ready");
    await as(OWNER, (c) => c.query("update public.applications set approved_at = now() where id = $1", [app]));
    expect((await appFor(s.id)).approved_at).not.toBeNull();
    const docs = await agent("select version from public.documents where application_id = $1", [app]);
    expect(docs).toEqual([{ version: 1 }]);
    await expect(agent("update public.documents set storage_path = 'y' where application_id = $1", [app])).rejects.toThrow(/immutable/);
  });

  it("blocked companies are skipped", async () => {
    await agent("update public.settings set blocked_companies = '{Blockedco}' where owner_id = $1", [OWNER]);
    const r = await saveJob(OWNER, fakeJob({ company_name: "blockedco" }));
    expect((r as any).skipped).toBe("blocked company");
  });

  it("demographic answers can't be stored", async () => {
    await expect(agent("insert into public.answers (owner_id, question, normalized, answer, category) values ($1, 'Gender', 'gender', 'x', 'demographic')", [OWNER])).rejects.toThrow(/check constraint/);
  });
});
