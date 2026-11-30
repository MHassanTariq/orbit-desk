import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OTHER, OWNER, agent, as, fakeJob, pool, reset, saveJob } from "./helpers.ts";

const TABLES = ["settings", "agent_keys", "companies", "jobs", "applications", "documents", "questions", "career_facts", "answers", "email_events", "application_events", "runs", "board_checks"];

beforeAll(async () => {
  await reset();
  const j = await saveJob(OWNER, fakeJob());
  await agent("insert into public.career_facts (owner_id, kind, text, confirmed) values ($1, 'role', 'Fake role', true)", [OWNER]);
  await agent("insert into public.agent_keys (owner_id, task, key_hash) values ($1, 'jobs', repeat('a', 64))", [OWNER]);
  await agent("select private.start_run($1, 'jobs')", [OWNER]);
  await agent("insert into storage.objects (bucket_id, name, metadata) values ('documents', $1, '{\"size\": 10}')", [`${OWNER}/${j.id}/cv-v1.pdf`]);
  await agent("insert into public.email_events (owner_id, gmail_message_id, gmail_thread_id, sender, sent_at, type, confidence) values ($1, 'm1', 't1', 'x@example.test', now(), 'unrelated', 0.9)", [OWNER]);
});
afterAll(() => pool.end());

describe("row-level security", () => {
  it("every public table has RLS enabled", async () => {
    const rows = await agent("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity");
    expect(rows).toEqual([]);
  });

  it("signed-out users see nothing and can't write", async () => {
    for (const t of TABLES) {
      const r = await as("anon", (c) => c.query(`select count(*)::int n from public.${t}`)).catch((e) => ({ denied: String(e.message) }));
      if ("denied" in r) expect(r.denied).toMatch(/permission denied/);
      else expect(r.rows[0].n, t).toBe(0);
    }
    await expect(as("anon", (c) => c.query("insert into public.jobs (owner_id, dedupe_key, url, company_name, title) values ($1,'x','u','c','t')", [OWNER]))).rejects.toThrow();
    const files = await as("anon", (c) => c.query("select count(*)::int n from storage.objects"));
    expect(files.rows[0].n).toBe(0);
  });

  it("a second user sees none of the owner's data", async () => {
    for (const t of TABLES) {
      const r = await as(OTHER, (c) => c.query(`select count(*)::int n from public.${t} where owner_id = $1`, [OWNER]));
      expect(r.rows[0].n, t).toBe(0);
    }
    const files = await as(OTHER, (c) => c.query("select count(*)::int n from storage.objects"));
    expect(files.rows[0].n).toBe(0);
  });

  it("a second user can't write into the owner's data", async () => {
    await expect(as(OTHER, (c) => c.query("insert into public.career_facts (owner_id, kind, text) values ($1, 'role', 'x')", [OWNER]))).rejects.toThrow(/row-level security/);
    const u = await as(OTHER, (c) => c.query("update public.applications set notes = 'x' where owner_id = $1", [OWNER]));
    expect(u.rowCount).toBe(0);
    await expect(as(OTHER, (c) => c.query("insert into storage.objects (bucket_id, name) values ('documents', $1)", [`${OWNER}/x.pdf`]))).rejects.toThrow(/row-level security/);
  });

  it("the owner sees their own data and files", async () => {
    const r = await as(OWNER, (c) => c.query("select count(*)::int n from public.jobs"));
    expect(r.rows[0].n).toBe(1);
    const f = await as(OWNER, (c) => c.query("select * from public.storage_usage()"));
    expect(Number(f.rows[0].files)).toBe(1);
  });

  it("the owner can't read key hashes or write history and runs", async () => {
    await expect(as(OWNER, (c) => c.query("select key_hash from public.agent_keys"))).rejects.toThrow(/permission denied/);
    const ok = await as(OWNER, (c) => c.query("select id, task from public.agent_keys"));
    expect(ok.rowCount).toBe(1);
    await expect(as(OWNER, (c) => c.query("insert into public.runs (owner_id, task) values ($1, 'jobs')", [OWNER]))).rejects.toThrow();
  });

  it("users can't call agent functions", async () => {
    for (const who of ["anon", OWNER] as const) {
      await expect(as(who, (c) => c.query("select private.claim_for_prep($1, gen_random_uuid())", [OWNER]))).rejects.toThrow(/permission denied/);
    }
  });

  it("the documents bucket is private", async () => {
    const [b] = await agent("select public from storage.buckets where id = 'documents'");
    expect(b.public).toBe(false);
  });
});
