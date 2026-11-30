import { useState } from "react";
import { supabase } from "../lib/supabase.ts";
import { approve, cleanUpFiles, markSubmitted, must, signedDownload } from "../lib/data.ts";
import { safeHttpUrl } from "../lib/views.ts";
import { Badge, Copy, ErrorBox, Section, useAsync } from "../components/ui.tsx";

export function JobPage({ appId }: { appId: string }) {
  const app = useAsync(() => must<any>(supabase.from("applications").select("*, job:jobs!inner(*)").eq("id", appId).single() as any), [appId]);
  const docs = useAsync(() => must<any[]>(supabase.from("documents").select("id, kind, version, storage_path, checks, passed, created_at").eq("application_id", appId).order("version", { ascending: false }) as any), [appId]);
  const answers = useAsync(() => must<any[]>(supabase.from("answers").select("id, question, answer, category, approved").eq("application_id", appId).order("created_at") as any), [appId]);
  const hist = useAsync(() => must<any[]>(supabase.from("application_events").select("field, old_value, new_value, source, created_at").eq("application_id", appId).order("created_at", { ascending: false }) as any), [appId]);
  const [err, setErr] = useState<string>();
  if (app.error) return <ErrorBox error={app.error} />;
  if (!app.data) return <p>Loading…</p>;
  const a = app.data, j = a.job;
  const url = safeHttpUrl(j.apply_url || j.url);
  const run = (fn: () => Promise<unknown>) => async () => { setErr(undefined); try { await fn(); app.reload(); answers.reload(); hist.reload(); } catch (e: any) { setErr(e.message); } };
  const latest = Object.values(Object.fromEntries((docs.data ?? []).slice().reverse().map((d) => [d.kind, d]))) as any[];
  return (
    <>
      <p><a href="#/apply">← Back</a></p>
      <ErrorBox error={err} />
      <Section title={`${j.title} · ${j.company_name}`}>
        <p>{url && <a href={url} target="_blank" rel="noopener noreferrer">Open application</a>} {j.status === "closed" && <Badge v="closed" />}</p>
        <p><Badge v={a.preparation_status} /> <Badge v={a.form_status} /> <Badge v={a.submission_status} /> <Badge v={a.response_status} /> {a.approved_at && <Badge v="approved" />}</p>
        <p><strong>Fit:</strong> {j.ranking_score ?? "?"} — {j.ranking_reason}</p>
        <p><strong>Countries:</strong> {j.countries.join(", ") || "unknown"}</p>
        <p><strong>Sponsorship:</strong> {j.sponsorship}{j.sponsorship_evidence ? ` — ${j.sponsorship_evidence}` : ""}{j.sponsorship_checked_at ? ` (checked ${new Date(j.sponsorship_checked_at).toLocaleDateString()})` : ""}</p>
        {j.injection_flag && <p className="warn-text">This listing contains text that looks like instructions. It was treated as data only.</p>}
        {a.readiness?.problems?.length > 0 && <><strong>Needs input:</strong><ul>{a.readiness.problems.map((p: string) => <li key={p}>{p}</li>)}</ul></>}
        <div className="actions">
          {a.preparation_status === "ready" && !a.approved_at && <button onClick={run(() => approve(a.id))}>Approve</button>}
          {a.submission_status !== "submitted" && <button className="secondary" onClick={run(async () => {
            if (!(await markSubmitted(a.id))) return;
            app.reload();
            await cleanUpFiles();
          })}>I submitted it</button>}
        </div>
      </Section>
      <Section title="Documents">
        {a.submission_status === "submitted" && <p className="muted">Files are deleted once a job is marked as applied. This list is kept as a record.</p>}
        <ul className="list">{latest.map((d) => (
          <li key={d.id}><Badge v={d.kind} /> v{d.version} {d.passed ? <Badge v="checked" /> : <Badge v="failed" />}
            {d.storage_path && a.submission_status !== "submitted" && <button className="small" onClick={run(async () => { location.href = await signedDownload(d.storage_path); })}>Download</button>}
          </li>))}</ul>
      </Section>
      <Section title="Questions and answers">
        <ul className="list">{(answers.data ?? []).map((x) => (
          <li key={x.id}>
            <div><strong>{x.question}</strong> {x.category !== "general" && <Badge v={x.category} />} {x.approved && <Badge v="approved" />}</div>
            {x.category === "demographic" ? <p className="muted">Left for you to answer on the form.</p> : <p className="pre">{x.answer ?? <em>needs input</em>}</p>}
            <div className="actions">
              {x.answer && <Copy text={x.answer} />}
              {x.answer && !x.approved && x.category !== "demographic" && <button className="small" onClick={run(() => must(supabase.from("answers").update({ approved: true, approved_at: new Date().toISOString() }).eq("id", x.id).select("id") as any))}>Approve answer</button>}
            </div>
          </li>))}</ul>
      </Section>
      <Section title="History">
        <ul className="list small-text">{(hist.data ?? []).map((h, i) => <li key={i}>{new Date(h.created_at).toLocaleString()} · {h.field}: {h.old_value} → {h.new_value} ({h.source})</li>)}</ul>
      </Section>
    </>
  );
}
