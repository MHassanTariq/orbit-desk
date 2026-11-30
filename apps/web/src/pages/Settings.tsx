import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase.ts";
import { exportAll, must } from "../lib/data.ts";
import { changePassword, MIN_PASSWORD, passwordProblem } from "../lib/password.ts";
import { newAgentKey } from "../lib/views.ts";
import { categorize, normalizeQuestion } from "../../../../supabase/functions/_shared/core/answers.ts";
import { Copy, ErrorBox, Section, useAsync } from "../components/ui.tsx";

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export function Settings() {
  const [err, setErr] = useState<string>();
  const [ok, setOk] = useState<string>();
  const wrap = (fn: () => Promise<unknown>, done = "Saved.") => async () => { setErr(undefined); setOk(undefined); try { await fn(); setOk(done); } catch (e: any) { setErr(e.message); } };
  return (
    <>
      <ErrorBox error={err} />
      {ok && <p className="ok">{ok}</p>}
      <SearchRules wrap={wrap} />
      <Facts wrap={wrap} />
      <SavedAnswers wrap={wrap} />
      <Keys wrap={wrap} />
      <Data wrap={wrap} />
      <Password />
    </>
  );
}

type Wrap = (fn: () => Promise<unknown>, done?: string) => () => Promise<void>;

function SearchRules({ wrap }: { wrap: Wrap }) {
  const s = useAsync(() => must<any>(supabase.from("settings").select("*").maybeSingle() as any));
  const [f, setF] = useState<any>(null);
  useEffect(() => {
    if (s.data !== undefined) {
      const d = s.data || {};
      setF({ countries: (d.countries || []).join(", "), roles: (d.roles || []).join(", "), title_include: (d.title_include || []).join(", "), title_exclude: (d.title_exclude || []).join(", "),
        needs_sponsorship: JSON.stringify(d.needs_sponsorship || {}), salary_rules: JSON.stringify(d.salary_rules || {}), sponsorship_rules: JSON.stringify(d.sponsorship_rules || {}),
        blocked_companies: (d.blocked_companies || []).join(", "), daily_limit: d.daily_limit ?? 10, inbox_start_date: d.inbox_start_date || "" });
    }
  }, [s.data]);
  if (!f) return <Section title="Search rules"><ErrorBox error={s.error} /><p>Loading…</p></Section>;
  const field = (k: string, label: string, hint = "") => <label>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />{hint && <small className="muted">{hint}</small>}</label>;
  const save = wrap(async () => {
    const { data: u } = await supabase.auth.getUser();
    const row = {
      owner_id: u.user!.id, countries: list(f.countries).map((c) => c.toUpperCase()), roles: list(f.roles), title_include: list(f.title_include), title_exclude: list(f.title_exclude),
      needs_sponsorship: JSON.parse(f.needs_sponsorship || "{}"), salary_rules: JSON.parse(f.salary_rules || "{}"), sponsorship_rules: JSON.parse(f.sponsorship_rules || "{}"),
      blocked_companies: list(f.blocked_companies), daily_limit: Number(f.daily_limit), inbox_start_date: f.inbox_start_date || null,
    };
    await must(supabase.from("settings").upsert(row).select("owner_id") as any);
  });
  return (
    <Section title="Search rules">
      {field("countries", "Countries (ISO codes, in priority order)", "e.g. NL, DE")}
      {field("roles", "Roles")}
      {field("title_include", "Title must match one of", "Patterns, comma separated. Empty = any title.")}
      {field("title_exclude", "Title must not match")}
      {field("needs_sponsorship", "Needs sponsorship per country (JSON)", '{"DE": true}')}
      {field("salary_rules", "Salary rules (JSON)")}
      {field("sponsorship_rules", "Sponsorship rules with source and date checked (JSON)")}
      {field("blocked_companies", "Blocked companies")}
      {field("daily_limit", "Daily preparation limit")}
      <label>Inbox start date<input type="date" value={f.inbox_start_date} onChange={(e) => setF({ ...f, inbox_start_date: e.target.value })} /></label>
      <button onClick={save}>Save</button>
    </Section>
  );
}

function Facts({ wrap }: { wrap: Wrap }) {
  const facts = useAsync(() => must<any[]>(supabase.from("career_facts").select("*").order("created_at") as any));
  const [n, setN] = useState({ kind: "role", text: "", employer: "", start_date: "", end_date: "", skills: "" });
  return (
    <Section title="Career facts">
      <p className="muted">Only confirmed facts are used. Every CV or letter claim must cite them.</p>
      <ul className="list">{(facts.data ?? []).map((x) => (
        <li key={x.id}>
          <div><strong>{x.kind}</strong> {x.employer && `· ${x.employer}`} {x.start_date && `· ${x.start_date}–${x.end_date || "now"}`}</div>
          <p className="pre">{x.text}</p>
          <label className="inline"><input type="checkbox" checked={x.confirmed} onChange={wrap(async () => { await must(supabase.from("career_facts").update({ confirmed: !x.confirmed }).eq("id", x.id).select("id") as any); facts.reload(); })} /> Confirmed</label>
        </li>))}</ul>
      <div className="grid">
        <label>Kind<select value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value })}>{["role", "education", "skill", "achievement", "certification", "right_to_work", "other"].map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Employer<input value={n.employer} onChange={(e) => setN({ ...n, employer: e.target.value })} /></label>
        <label>Start (YYYY-MM)<input value={n.start_date} onChange={(e) => setN({ ...n, start_date: e.target.value })} /></label>
        <label>End (YYYY-MM, empty = now)<input value={n.end_date} onChange={(e) => setN({ ...n, end_date: e.target.value })} /></label>
        <label>Skills<input value={n.skills} onChange={(e) => setN({ ...n, skills: e.target.value })} /></label>
      </div>
      <label>Fact<textarea value={n.text} onChange={(e) => setN({ ...n, text: e.target.value })} /></label>
      <button onClick={wrap(async () => {
        await must(supabase.from("career_facts").insert({ kind: n.kind, text: n.text, employer: n.employer || null, start_date: n.start_date || null, end_date: n.end_date || null, skills: list(n.skills), confirmed: false }).select("id") as any);
        setN({ ...n, text: "" }); facts.reload();
      }, "Added. Tick Confirmed once it's accurate.")}>Add fact</button>
    </Section>
  );
}

function SavedAnswers({ wrap }: { wrap: Wrap }) {
  const ans = useAsync(() => must<any[]>(supabase.from("answers").select("*").is("application_id", null).order("created_at") as any));
  const [n, setN] = useState({ question: "", answer: "", country: "" });
  const cat = categorize(n.question);
  return (
    <Section title="Saved answers">
      <p className="muted">Right-to-work, sponsorship, salary, clearance and legal answers apply to one country and need your approval. Demographic questions are never stored.</p>
      <ul className="list">{(ans.data ?? []).map((x) => (
        <li key={x.id}><strong>{x.question}</strong> {x.country && `(${x.country})`} <span className="muted">[{x.category}]</span>
          <p className="pre">{x.answer}</p>
          <label className="inline"><input type="checkbox" checked={x.approved} onChange={wrap(async () => { await must(supabase.from("answers").update({ approved: !x.approved, approved_at: x.approved ? null : new Date().toISOString() }).eq("id", x.id).select("id") as any); ans.reload(); })} /> Approved</label>
        </li>))}</ul>
      <label>Question<input value={n.question} onChange={(e) => setN({ ...n, question: e.target.value })} /></label>
      <small className="muted">Category: {cat}</small>
      {cat === "demographic" ? <p className="warn-text">Demographic answers aren't stored. Answer them yourself on each form.</p> : <>
        <label>Answer<textarea value={n.answer} onChange={(e) => setN({ ...n, answer: e.target.value })} /></label>
        {cat !== "general" && <label>Country (required for this kind of answer)<input value={n.country} onChange={(e) => setN({ ...n, country: e.target.value.toUpperCase() })} maxLength={2} /></label>}
        <button disabled={cat !== "general" && n.country.length !== 2} onClick={wrap(async () => {
          await must(supabase.from("answers").insert({ question: n.question, normalized: normalizeQuestion(n.question), answer: n.answer, category: cat, country: n.country || null, approved: false }).select("id") as any);
          setN({ question: "", answer: "", country: "" }); ans.reload();
        })}>Add answer</button>
      </>}
    </Section>
  );
}

function Keys({ wrap }: { wrap: Wrap }) {
  const keys = useAsync(() => must<any[]>(supabase.from("agent_keys").select("id, task, label, created_at, revoked_at").order("created_at") as any));
  const [shown, setShown] = useState<{ task: string; key: string } | null>(null);
  return (
    <Section title="Task keys">
      <p className="muted">Each scheduled task has its own key. Only a hash is stored. The key is shown once: put it straight into the task environment's network secret (see the setup runbook). Never paste it into a chat.</p>
      <ul className="list">{(keys.data ?? []).map((k) => (
        <li key={k.id}>{k.task} · created {new Date(k.created_at).toLocaleDateString()} {k.revoked_at ? <span className="muted">· revoked</span> :
          <button className="small secondary" onClick={wrap(async () => { await must(supabase.from("agent_keys").update({ revoked_at: new Date().toISOString() }).eq("id", k.id).select("id") as any); keys.reload(); }, "Revoked.")}>Revoke</button>}</li>))}</ul>
      {(["inbox", "jobs"] as const).map((t) => (
        <button key={t} onClick={wrap(async () => {
          const { data: u } = await supabase.auth.getUser();
          const { key, hash } = await newAgentKey();
          const { error } = await supabase.from("agent_keys").insert({ owner_id: u.user!.id, task: t, key_hash: hash, label: `${t} key` });
          if (error) throw new Error(error.message);
          setShown({ task: t, key }); keys.reload();
        }, "Key created.")}>New {t} key</button>))}
      {shown && <div className="banner warn"><p>New {shown.task} key (shown once):</p><code className="pre">{shown.key}</code><div className="actions"><Copy text={shown.key} /><button className="small" onClick={() => setShown(null)}>I've stored it</button></div></div>}
    </Section>
  );
}

function Password() {
  const empty = { current: "", next: "", repeat: "" };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [ok, setOk] = useState<string>();
  const field = (k: keyof typeof empty, label: string, auto: string) => <label>{label}<input type="password" required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete={auto} /></label>;
  return (
    <Section title="Change password">
      <form onSubmit={async (e) => {
        e.preventDefault();
        setErr(undefined); setOk(undefined);
        const problem = passwordProblem(f.current, f.next, f.repeat);
        if (problem) return setErr(problem);
        setBusy(true);
        try { setOk(await changePassword(f.current, f.next)); } catch (x: any) { setErr(x.message); } finally { setF(empty); setBusy(false); }
      }}>
        {field("current", "Current password", "current-password")}
        {field("next", `New password (at least ${MIN_PASSWORD} characters)`, "new-password")}
        {field("repeat", "New password again", "new-password")}
        <button type="submit" disabled={busy}>Change password</button>
      </form>
      <ErrorBox error={err} />
      {ok && <p className="ok" role="status">{ok}</p>}
    </Section>
  );
}

function Data({ wrap }: { wrap: Wrap }) {
  const usage = useAsync(() => must<any[]>(supabase.rpc("storage_usage") as any));
  const [payload, setPayload] = useState<unknown[] | null>(null);
  const [approved, setApproved] = useState(false);
  const [result, setResult] = useState<string>();
  const u = usage.data?.[0];
  return (
    <Section title="Data">
      <p>Storage: {u ? `${u.files} files, ${(Number(u.bytes) / 1048576).toFixed(1)} MB` : "…"}</p>
      <button onClick={wrap(async () => {
        const blob = await exportAll();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `orbit-desk-export-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
      }, "Export downloaded.")}>Export all data</button>
      <h3>Import old applications</h3>
      <p className="muted">Use the payload from the import tool's dry run, after you've reviewed its report. Existing records are never replaced.</p>
      <input type="file" accept="application/json" onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try { const d = JSON.parse(await f.text()); setPayload(Array.isArray(d) ? d : null); } catch { setPayload(null); }
      }} />
      {payload && <p>{payload.length} records ready.</p>}
      <label className="inline"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} /> I've reviewed and approve the import report</label>
      <button disabled={!payload || !approved} onClick={wrap(async () => {
        const { data, error } = await supabase.rpc("import_records", { p_records: payload, p_report_approved: approved });
        if (error) throw new Error(error.message);
        setResult(`Created ${data.created}; already existed (not changed): ${data.already_existed}.`);
      }, "Import finished.")}>Import</button>
      {result && <p>{result}</p>}
    </Section>
  );
}
