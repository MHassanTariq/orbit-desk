import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { OWNER, agent, appFor, as, fakeJob, pool, reset, saveJob } from "./helpers.ts";

beforeEach(reset);
afterAll(() => pool.end());

async function submittedApp() {
  const j = await saveJob(OWNER, fakeJob({ company_name: "Mailco", title: "Platform Engineer" }));
  await as(OWNER, (c) => c.query("update public.applications set submission_status = 'submitted' where job_id = $1", [j.id]));
  return appFor(j.id);
}

function email(app: string | null, type: string, id = `m-${Math.random()}`, confidence = 0.9) {
  return { gmail_message_id: id, gmail_thread_id: `t-${id}`, sender: "Talent <talent@mailco.example.test>", sent_at: new Date().toISOString(), type, confidence, excerpt: "Fake excerpt", application_id: app };
}
const save = (e: object) => agent("select private.save_email_event($1, $2) as r", [OWNER, e]).then((r) => r[0].r);

describe("status rules", () => {
  it("the owner can't mark an application ready directly", async () => {
    const j = await saveJob(OWNER, fakeJob());
    await expect(as(OWNER, (c) => c.query("update public.applications set preparation_status = 'ready' where job_id = $1", [j.id]))).rejects.toThrow(/readiness check/);
  });

  it("only a ready application can be approved", async () => {
    const j = await saveJob(OWNER, fakeJob());
    await expect(as(OWNER, (c) => c.query("update public.applications set approved_at = now() where job_id = $1", [j.id]))).rejects.toThrow(/ready/);
  });

  it("every email type updates status as specified", async () => {
    const expected: Record<string, [string, string]> = {
      confirmation: ["submitted", "none"],
      rejection: ["submitted", "rejected"],
      next_step: ["submitted", "moved_ahead"],
      offer: ["submitted", "moved_ahead"],
      action_needed: ["not_submitted", "action_needed"],
      unrelated: ["not_submitted", "none"],
    };
    for (const [type, [sub, resp]] of Object.entries(expected)) {
      const j = await saveJob(OWNER, fakeJob());
      const a = await appFor(j.id);
      expect(await save(email(a.id, type))).toBe("inserted");
      const b = await appFor(j.id);
      expect([type, b.submission_status, b.response_status]).toEqual([type, sub, resp]);
    }
  });

  it("the same email twice creates nothing new", async () => {
    const a = await submittedApp();
    const e = email(a.id, "rejection", "dup-1");
    expect(await save(e)).toBe("inserted");
    expect(await save(e)).toBe("duplicate");
    const [n] = await agent("select count(*)::int n from public.email_events where gmail_message_id = 'dup-1'");
    expect(n.n).toBe(1);
    const ev = await agent("select * from public.application_events where application_id = $1 and field = 'response_status'", [a.id]);
    expect(ev.length).toBe(1);
    expect(ev[0].source).toBe("inbox");
  });

  it("unclear matches go to Needs checking and change nothing", async () => {
    const a = await submittedApp();
    await save(email(a.id, "rejection", "low", 0.4));
    await save(email(null, "offer", "none"));
    const [e1] = await agent("select needs_checking, applied from public.email_events where gmail_message_id = 'low'");
    expect(e1).toEqual({ needs_checking: true, applied: false });
    expect((await appFor(a.job_id)).response_status).toBe("none");
  });

  it("a suspicious email changes nothing, even with a confident match", async () => {
    const a = await submittedApp();
    await save({ ...email(a.id, "offer", "sus"), suspicious: true, suspicious_reasons: ["fake reason"] });
    const [e] = await agent("select needs_checking, applied, suspicious from public.email_events where gmail_message_id = 'sus'");
    expect(e).toEqual({ needs_checking: true, applied: false, suspicious: true });
    expect((await appFor(a.job_id)).response_status).toBe("none");
  });

  it("an older email saved later doesn't replace a newer response", async () => {
    const a = await submittedApp();
    await save({ ...email(a.id, "rejection", "newer"), sent_at: "2026-03-10T10:00:00Z" });
    await save({ ...email(a.id, "next_step", "older"), sent_at: "2026-03-01T10:00:00Z" });
    expect((await appFor(a.job_id)).response_status).toBe("rejected");
    await save({ ...email(a.id, "next_step", "newest"), sent_at: "2026-03-12T10:00:00Z" });
    expect((await appFor(a.job_id)).response_status).toBe("moved_ahead");
  });

  it("manual corrections override automatic updates", async () => {
    const a = await submittedApp();
    await as(OWNER, (c) => c.query("update public.applications set response_status = 'moved_ahead' where id = $1", [a.id]));
    await save(email(a.id, "rejection"));
    const b = await appFor(a.job_id);
    expect(b.response_status).toBe("moved_ahead");
    expect(b.response_manual).toBe(true);
    const hist = await agent("select field, new_value, source from public.application_events where application_id = $1 order by id", [a.id]);
    expect(hist).toContainEqual({ field: "response_status", new_value: "moved_ahead", source: "manual" });
  });

  it("a filled form is not a submission", async () => {
    const j = await saveJob(OWNER, fakeJob());
    await as(OWNER, (c) => c.query("update public.applications set form_status = 'filled' where job_id = $1", [j.id]));
    expect((await appFor(j.id)).submission_status).toBe("not_submitted");
  });

  it("inbox sync uses a two-day overlap and only moves forward", async () => {
    const [s0] = await agent("select private.inbox_sync_state($1) s", [OWNER]);
    expect(s0.s.search_from).toBe("2026-01-01");
    await agent("select private.advance_inbox_sync($1, '2026-03-10T08:00:00Z')", [OWNER]);
    await agent("select private.advance_inbox_sync($1, '2026-03-01T08:00:00Z')", [OWNER]);
    const [s1] = await agent("select private.inbox_sync_state($1) s", [OWNER]);
    expect(s1.s.search_from).toBe("2026-03-08");
  });
});
