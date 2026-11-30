import pg from "pg";

export const OWNER = "00000000-0000-4000-8000-000000000001";
export const OTHER = "00000000-0000-4000-8000-000000000002";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });

// Run as a signed-in user (RLS applies) or signed out (anon).
export async function as<T>(who: string | "anon", fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    if (who === "anon") {
      await c.query("set local role anon");
      await c.query("select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true)");
    } else {
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who, role: "authenticated" })]);
    }
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

// Run as the database owner, like agent-api does.
export async function agent<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const r = await c.query(sql, params);
    await c.query("commit");
    return r.rows as T[];
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

let n = 0;
export function fakeJob(over: Record<string, unknown> = {}) {
  n++;
  return {
    dedupe_key: `greenhouse:fakeco:${Date.now()}-${n}`,
    site: "greenhouse",
    board: "fakeco",
    external_id: String(n),
    url: `https://boards.example.test/fakeco/${n}`,
    company_name: "Fakeco",
    title: `Engineer ${n}`,
    countries: ["DE"],
    locations: [{ raw: "Berlin, Germany", country: "DE" }],
    matched: true,
    ranking_score: 50,
    ...over,
  };
}

export async function saveJob(owner: string, j: Record<string, unknown>) {
  const [r] = await agent("select private.save_job($1, $2) as r", [owner, j]);
  return r.r as { id: string; inserted: boolean; possible_duplicate_of: string | null };
}

export async function appFor(jobId: string) {
  const [r] = await agent("select * from public.applications where job_id = $1", [jobId]);
  return r;
}

export async function reset() {
  await agent("truncate public.jobs, public.companies, public.email_events, public.runs, public.board_checks, public.career_facts, public.answers, public.agent_keys cascade");
  await agent("update public.settings set daily_limit = 10, inbox_synced_through = null");
}
