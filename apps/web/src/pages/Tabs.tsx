import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase.ts";
import { approve, cleanUpFiles, dismiss, loadApplications, loadRuns, markSubmitted, must, prepare, updateApp } from "../lib/data.ts";
import { applied, applyNow, daysWaiting, gmailLink, responded, runWarnings, safeHttpUrl, tab, type ApplyFilter, type RespFilter, type Row } from "../lib/views.ts";
import { Badge, ErrorBox, Section, useAsync } from "../components/ui.tsx";

function RunStatus() {
  const runs = useAsync(loadRuns);
  if (!runs.data) return null;
  const warn = runWarnings(runs.data);
  const last = (t: string) => runs.data!.find((r) => r.task === t);
  return (
    <div className={warn.length ? "banner warn" : "banner"}>
      {(["inbox", "jobs"] as const).map((t) => {
        const r = last(t) as any;
        return <span key={t}>{t}: {r ? <><Badge v={r.status} /> {new Date(r.started_at).toLocaleString()}{r.error ? ` — ${r.error}` : ""}</> : "no runs yet"}</span>;
      })}
      {warn.map((w) => <strong key={w}>{w}</strong>)}
    </div>
  );
}

const jobLink = (r: Row) => <a href={`#/job/${r.id}`}>{r.job.title}</a>;

export function Tabs({ route }: { route: string }) {
  const apps = useAsync(loadApplications);
  const [af, setAf] = useState<ApplyFilter>("all");
  const [rf, setRf] = useState<RespFilter>("all");
  const [err, setErr] = useState<string>();
  const act = (fn: () => Promise<unknown>) => async () => {
    setErr(undefined);
    try { await fn(); apps.reload(); } catch (e: any) { setErr(e.message); }
  };
  const rows = apps.data ?? [];
  // Runs each time the list loads, so it also retries anything that failed.
  const [cleanErr, setCleanErr] = useState<string>();
  useEffect(() => {
    if (apps.data) cleanUpFiles().then(() => setCleanErr(undefined), (e) => setCleanErr(`File cleanup failed: ${e.message}`));
  }, [apps.data]);
  return (
    <>
      <RunStatus />
      <ErrorBox error={apps.error || err} />
      <ErrorBox error={cleanErr} />
      {route === "apply" && (
        <Section title="Apply Now" actions={
          <select value={af} onChange={(e) => setAf(e.target.value as ApplyFilter)} aria-label="Filter">
            <option value="all">All</option><option value="ready">Ready</option><option value="needs_input">Needs input</option><option value="not_prepared">Not prepared</option>
          </select>}>
          <p className="muted">"Prepare" adds a job to the next jobs-task run. It isn't instant.</p>
          <ul className="list">
            {applyNow(rows, af).map((r) => {
              const url = safeHttpUrl((r.job as any).apply_url || (r.job as any).url);
              return (
                <li key={r.id}>
                  <div>{jobLink(r)} <span className="muted">· {r.job.company_name}</span> <Badge v={r.preparation_status} />{r.approved_at && <Badge v="approved" />}</div>
                  <div className="actions">
                    {["not_requested", "error", "needs_input"].includes(r.preparation_status) && <button onClick={act(() => prepare(r.id))}>Prepare</button>}
                    {r.preparation_status === "ready" && !r.approved_at && <button onClick={act(() => approve(r.id))}>Approve</button>}
                    {url && <a className="button" href={url} target="_blank" rel="noopener noreferrer">Open application</a>}
                    <button className="secondary" onClick={act(() => dismiss(r.job.id))}>Dismiss</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {route === "applied" && (
        <Section title="Applied">
          <ul className="list">
            {applied(rows).map((r) => (
              <li key={r.id}>
                <div>{jobLink(r)} <span className="muted">· {r.job.company_name}</span></div>
                <div className="muted">Submitted {r.submitted_at ? new Date(r.submitted_at).toLocaleDateString() : "(date unknown)"} · waiting {daysWaiting(r.submitted_at) ?? "?"} days</div>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {route === "responded" && <Responded rows={rows} rf={rf} setRf={setRf} onChange={apps.reload} />}
      {route === "checking" && <NeedsChecking rows={rows} onChange={apps.reload} />}
    </>
  );
}

function StatusFix({ r, onChange }: { r: Row; onChange: () => void }) {
  const [err, setErr] = useState<string>();
  return (
    <span className="fix">
      <select aria-label="Correct response" value={r.response_status} onChange={async (e) => {
        try { await updateApp(r.id, { response_status: e.target.value }); onChange(); } catch (x: any) { setErr(x.message); }
      }}>
        {["none", "action_needed", "moved_ahead", "rejected"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
      </select>
      <ErrorBox error={err} />
    </span>
  );
}

function Responded({ rows, rf, setRf, onChange }: { rows: Row[]; rf: RespFilter; setRf: (f: RespFilter) => void; onChange: () => void }) {
  const list = responded(rows, rf);
  const events = useAsync(() => must<any[]>(supabase.from("email_events").select("application_id, excerpt, gmail_thread_id, sent_at, type").in("application_id", list.map((r) => r.id)).order("sent_at", { ascending: false }) as any), [list.map((r) => r.id).join()]);
  return (
    <Section title="Responded" actions={
      <div className="seg">{(["all", "moved_ahead", "rejected", "action_needed"] as const).map((f) => <button key={f} className={rf === f ? "on" : "secondary"} onClick={() => setRf(f)}>{f === "all" ? "All" : f.replace(/_/g, " ")}</button>)}</div>}>
      <ul className="list">
        {list.map((r) => {
          const e = events.data?.find((x) => x.application_id === r.id);
          const g = e && gmailLink(e.gmail_thread_id);
          return (
            <li key={r.id}>
              <div>{jobLink(r)} <span className="muted">· {r.job.company_name}</span> <Badge v={r.response_status} /></div>
              {e && <blockquote>{e.excerpt}</blockquote>}
              <div className="actions">{g && <a href={g} target="_blank" rel="noopener noreferrer">Open in Gmail</a>}<StatusFix r={r} onChange={onChange} /></div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function NeedsChecking({ rows, onChange }: { rows: Row[]; onChange: () => void }) {
  const emails = useAsync(() => must<any[]>(supabase.from("email_events").select("id, sender, sent_at, type, confidence, excerpt, gmail_thread_id, suspicious, suspicious_reasons, application_id").eq("needs_checking", true).order("sent_at", { ascending: false }) as any));
  const unknown = rows.filter((r) => r.submission_status === "unknown");
  const dupes = rows.filter((r) => tab(r) === "needs_checking" && r.submission_status !== "unknown");
  const [err, setErr] = useState<string>();
  const set = async (id: string, patch: Record<string, unknown>) => { try { await updateApp(id, patch); onChange(); } catch (e: any) { setErr(e.message); } };
  return (
    <>
      <ErrorBox error={err || emails.error} />
      <Section title="Unknown submissions">
        <p className="muted">These never appear in Apply Now until you say whether you submitted them.</p>
        <ul className="list">{unknown.map((r) => (
          <li key={r.id}>{jobLink(r)} <span className="muted">· {r.job.company_name}</span>
            <div className="actions"><button onClick={async () => { try { if (await markSubmitted(r.id)) onChange(); } catch (e: any) { setErr(e.message); } }}>I submitted it</button><button className="secondary" onClick={() => set(r.id, { submission_status: "not_submitted" })}>Not submitted</button></div>
          </li>))}</ul>
      </Section>
      <Section title="Unclear emails">
        <ul className="list">{(emails.data ?? []).map((e) => (
          <li key={e.id}>
            <div><Badge v={e.type} /> {e.suspicious && <Badge v="suspicious" />} <span className="muted">{e.sender} · {new Date(e.sent_at).toLocaleDateString()} · confidence {e.confidence}</span></div>
            <blockquote>{e.excerpt}</blockquote>
            {e.suspicious && <p className="warn-text">Flagged: {e.suspicious_reasons.join(", ")}. Don't open its links or attachments.</p>}
            <div className="actions">
              {gmailLink(e.gmail_thread_id) && <a href={gmailLink(e.gmail_thread_id)!} target="_blank" rel="noopener noreferrer">Open in Gmail</a>}
              <button className="secondary" onClick={async () => { await supabase.from("email_events").update({ needs_checking: false }).eq("id", e.id); emails.reload(); }}>Mark checked</button>
            </div>
          </li>))}</ul>
      </Section>
      <Section title="Possible duplicates">
        <ul className="list">{dupes.map((r) => (
          <li key={r.id}>{jobLink(r)} <span className="muted">· {r.job.company_name}</span>
            <div className="actions">
              <button onClick={async () => { await supabase.from("jobs").update({ possible_duplicate_of: null }).eq("id", r.job.id); onChange(); }}>Not a duplicate</button>
              <button className="secondary" onClick={async () => { await dismiss(r.job.id); onChange(); }}>Dismiss</button>
            </div>
          </li>))}</ul>
      </Section>
    </>
  );
}
