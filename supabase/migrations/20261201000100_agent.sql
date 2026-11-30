-- Agent functions. Called only by the agent-api Edge Function (database
-- owner connection). Not exposed through the REST API: the private schema is
-- not in the API schemas and anon/authenticated have no usage on it.
-- Each function takes the owner resolved from the hashed agent key; the
-- Edge Function decides which task may call which function.

create function private.resolve_key(p_hash text) returns table (owner_id uuid, task public.task_kind)
language sql stable as $$
  select owner_id, task from public.agent_keys where key_hash = p_hash and revoked_at is null
$$;

create function private.set_source(p_source text) returns void language sql as $$
  select set_config('orbit.source', p_source, true), set_config('orbit.readiness_ok', '', true), set_config('orbit.email_event', '', true);
$$;

-- ---------- runs ----------
create function private.start_run(p_owner uuid, p_task public.task_kind) returns uuid language plpgsql as $$
declare r uuid;
begin
  insert into public.runs (owner_id, task) values (p_owner, p_task) returning id into r;
  return r;
end $$;

create function private.finish_run(p_owner uuid, p_task public.task_kind, p_run uuid, p_status public.run_status, p_counts jsonb, p_summary text, p_error text)
returns boolean language plpgsql as $$
begin
  if p_status = 'running' then raise exception 'finish_run needs succeeded or failed'; end if;
  update public.runs set status = p_status, finished_at = now(), counts = coalesce(p_counts, '{}'::jsonb), summary = p_summary, error = p_error
   where id = p_run and owner_id = p_owner and task = p_task and status = 'running';
  if not found then raise exception 'run not found for this task'; end if;
  -- Release any claims a failed jobs run still holds so they can be picked up again.
  if p_task = 'jobs' then
    perform private.set_source('jobs');
    update public.applications set preparation_status = 'queued', prep_claimed_by = null, prep_claimed_at = null
     where owner_id = p_owner and prep_claimed_by = p_run and preparation_status = 'preparing' and requested_at is not null;
    update public.applications set preparation_status = 'not_requested', prep_claimed_by = null, prep_claimed_at = null
     where owner_id = p_owner and prep_claimed_by = p_run and preparation_status = 'preparing';
  end if;
  return true;
end $$;

-- The jobs task sees inbox run status and counts only, never emails.
create function private.last_runs(p_owner uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_object_agg(task, jsonb_build_object('status', status, 'started_at', started_at, 'finished_at', finished_at, 'counts', counts)), '{}'::jsonb)
  from (select distinct on (task) task, status, started_at, finished_at, counts from public.runs where owner_id = p_owner order by task, started_at desc) r
$$;

-- ---------- inbox ----------
create function private.inbox_sync_state(p_owner uuid) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'start_date', s.inbox_start_date,
    'synced_through', s.inbox_synced_through,
    -- Two-day overlap after the first successful sync.
    'search_from', coalesce((s.inbox_synced_through - interval '2 days')::date, s.inbox_start_date))
  from public.settings s where s.owner_id = p_owner
$$;

create function private.inbox_candidates(p_owner uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'application_id', a.id, 'company', j.company_name, 'title', j.title, 'site', j.site,
    'submission_status', a.submission_status, 'response_status', a.response_status,
    'thread_ids', a.gmail_thread_ids, 'submitted_at', a.submitted_at)), '[]'::jsonb)
  from public.applications a join public.jobs j on j.id = a.job_id
  where a.owner_id = p_owner and (a.submission_status <> 'not_submitted' or a.form_status <> 'not_started' or a.approved_at is not null)
$$;

-- Idempotent on gmail_message_id. Returns 'inserted' or 'duplicate'.
create function private.save_email_event(p_owner uuid, p jsonb) returns text language plpgsql as $$
declare
  ev uuid;
  app uuid := nullif(p->>'application_id', '')::uuid;
  conf numeric := (p->>'confidence')::numeric;
  typ public.email_type := (p->>'type')::public.email_type;
  confident boolean;
  newer boolean;
  cur public.applications;
begin
  if app is not null and not exists (select 1 from public.applications where id = app and owner_id = p_owner) then
    raise exception 'unknown application';
  end if;
  -- A suspicious email never changes a status; it goes to Needs checking.
  confident := app is not null and conf >= 0.7 and typ <> 'unrelated' and not coalesce((p->>'suspicious')::boolean, false);
  insert into public.email_events (owner_id, gmail_message_id, gmail_thread_id, sender, sent_at, type, confidence, excerpt,
                                   application_id, needs_checking, suspicious, suspicious_reasons)
  values (p_owner, p->>'gmail_message_id', p->>'gmail_thread_id', p->>'sender', (p->>'sent_at')::timestamptz, typ, conf,
          left(coalesce(p->>'excerpt', ''), 300), app,
          (typ <> 'unrelated' and not confident) or coalesce((p->>'suspicious')::boolean, false),
          coalesce((p->>'suspicious')::boolean, false),
          coalesce(array(select jsonb_array_elements_text(p->'suspicious_reasons')), '{}'))
  on conflict (owner_id, gmail_message_id) do nothing
  returning id into ev;
  if ev is null then return 'duplicate'; end if;
  if not confident then return 'inserted'; end if;

  perform private.set_source('inbox');
  perform set_config('orbit.email_event', ev::text, true);
  select * into cur from public.applications where id = app for update;
  -- Emails can arrive out of order: an older one never replaces a newer response.
  newer := exists (select 1 from public.email_events e where e.application_id = app and e.applied
                    and e.type in ('rejection','next_step','offer','action_needed') and e.sent_at > (p->>'sent_at')::timestamptz);
  update public.applications set
    submission_status = case when typ in ('confirmation','rejection','next_step','offer') then 'submitted'::public.submission_status else submission_status end,
    response_status = case when newer then response_status
                           when typ = 'rejection' then 'rejected'::public.response_status
                           when typ in ('next_step','offer') then 'moved_ahead'::public.response_status
                           when typ = 'action_needed' then 'action_needed'::public.response_status
                           else response_status end,
    gmail_thread_ids = case when p->>'gmail_thread_id' = any(gmail_thread_ids) then gmail_thread_ids else gmail_thread_ids || (p->>'gmail_thread_id') end
  where id = app;
  update public.email_events set applied = true where id = ev;
  perform set_config('orbit.email_event', '', true);
  return 'inserted';
end $$;

-- Only moves forward, and only after the task has saved everything.
create function private.advance_inbox_sync(p_owner uuid, p_to timestamptz) returns jsonb language plpgsql as $$
begin
  if p_to > now() + interval '5 minutes' then raise exception 'sync point is in the future'; end if;
  update public.settings set inbox_synced_through = greatest(coalesce(inbox_synced_through, p_to), p_to) where owner_id = p_owner;
  return private.inbox_sync_state(p_owner);
end $$;

-- ---------- jobs ----------
create function private.jobs_settings(p_owner uuid) returns jsonb language sql stable as $$
  select to_jsonb(s) - 'inbox_synced_through' - 'inbox_start_date' from public.settings s where owner_id = p_owner
$$;

create function private.list_companies(p_owner uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(to_jsonb(c) - 'owner_id' order by c.researched_at nulls first), '[]'::jsonb) from public.companies c where owner_id = p_owner
$$;

create function private.save_company(p_owner uuid, p jsonb) returns uuid language plpgsql as $$
declare r uuid;
begin
  insert into public.companies (owner_id, name, country, site, board, careers_url, relevance, relevance_source, researched_at, unsupported_site)
  values (p_owner, p->>'name', p->>'country', p->>'site', p->>'board', p->>'careers_url', p->>'relevance', p->>'relevance_source',
          coalesce((p->>'researched_at')::timestamptz, now()), coalesce((p->>'unsupported_site')::boolean, false))
  on conflict (owner_id, site, board) do update set
    relevance = excluded.relevance, relevance_source = excluded.relevance_source, researched_at = excluded.researched_at,
    careers_url = coalesce(excluded.careers_url, companies.careers_url), country = coalesce(excluded.country, companies.country)
  returning id into r;
  return r;
end $$;

-- Upsert by (owner, dedupe_key). Never loses countries; reopens a closed job
-- that reappears; flags possible duplicates without deleting anything.
create function private.save_job(p_owner uuid, p jsonb) returns jsonb language plpgsql as $$
declare r public.jobs; inserted boolean; dup uuid;
begin
  if exists (select 1 from public.settings s where s.owner_id = p_owner and lower(p->>'company_name') = any(select lower(x) from unnest(s.blocked_companies) x)) then
    return jsonb_build_object('skipped', 'blocked company');
  end if;
  insert into public.jobs as j (owner_id, company_id, dedupe_key, site, board, external_id, url, apply_url, company_name, title, locations, countries,
                           description, salary_text, posted_at, matched, ranking_score, ranking_reason, sponsorship, sponsorship_evidence,
                           sponsorship_checked_at, injection_flag)
  values (p_owner, nullif(p->>'company_id','')::uuid, p->>'dedupe_key', coalesce(p->>'site','other'), p->>'board', p->>'external_id', p->>'url', p->>'apply_url',
          p->>'company_name', p->>'title', coalesce(p->'locations','[]'::jsonb), coalesce(array(select upper(jsonb_array_elements_text(p->'countries'))), '{}'),
          p->>'description', p->>'salary_text', (p->>'posted_at')::timestamptz, coalesce((p->>'matched')::boolean, true),
          (p->>'ranking_score')::int, p->>'ranking_reason', coalesce(p->>'sponsorship','unknown'), p->>'sponsorship_evidence',
          (p->>'sponsorship_checked_at')::timestamptz, coalesce((p->>'injection_flag')::boolean, false))
  on conflict (owner_id, dedupe_key) do update set
    title = excluded.title, url = excluded.url, apply_url = coalesce(excluded.apply_url, j.apply_url),
    description = excluded.description, salary_text = coalesce(excluded.salary_text, j.salary_text),
    countries = (select array_agg(distinct c order by c) from unnest(j.countries || excluded.countries) c),
    locations = (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(j.locations || excluded.locations) x),
    matched = excluded.matched, ranking_score = excluded.ranking_score, ranking_reason = excluded.ranking_reason,
    sponsorship = excluded.sponsorship, sponsorship_evidence = excluded.sponsorship_evidence, sponsorship_checked_at = excluded.sponsorship_checked_at,
    injection_flag = j.injection_flag or excluded.injection_flag,
    status = 'open', missed_checks = 0, last_seen_at = now(), closed_at = null
  returning * into r;
  inserted := r.first_seen_at = r.last_seen_at;
  select id into dup from public.jobs o
   where o.owner_id = p_owner and o.id <> r.id and o.dedupe_key <> r.dedupe_key
     and lower(regexp_replace(o.company_name, '\W+', ' ', 'g')) = lower(regexp_replace(r.company_name, '\W+', ' ', 'g'))
     and lower(regexp_replace(o.title, '\W+', ' ', 'g')) = lower(regexp_replace(r.title, '\W+', ' ', 'g'))
     and o.countries && r.countries
   order by o.first_seen_at limit 1;
  if dup is not null and r.possible_duplicate_of is null then
    update public.jobs set possible_duplicate_of = dup where id = r.id;
  end if;
  return jsonb_build_object('id', r.id, 'inserted', inserted, 'possible_duplicate_of', coalesce(dup, r.possible_duplicate_of));
end $$;

-- A failed check changes nothing. A listing closes only after two successful
-- checks in a row don't find it.
create function private.record_board_check(p_owner uuid, p_run uuid, p_site text, p_board text, p_ok boolean, p_seen text[], p_error text)
returns jsonb language plpgsql as $$
declare closed int := 0;
begin
  insert into public.board_checks (owner_id, run_id, site, board, ok, job_count, error)
  values (p_owner, p_run, p_site, p_board, p_ok, case when p_ok then coalesce(array_length(p_seen,1),0) end, p_error);
  if not p_ok then return jsonb_build_object('closed', 0, 'note', 'failed check recorded; no jobs changed'); end if;
  update public.jobs set missed_checks = 0, last_seen_at = now()
   where owner_id = p_owner and site = p_site and board = p_board and dedupe_key = any(p_seen);
  update public.jobs set missed_checks = missed_checks + 1
   where owner_id = p_owner and site = p_site and board = p_board and status = 'open' and not (dedupe_key = any(p_seen));
  with c as (
    update public.jobs set status = 'closed', closed_at = now()
     where owner_id = p_owner and site = p_site and board = p_board and status = 'open' and missed_checks >= 2 returning 1)
  select count(*) into closed from c;
  return jsonb_build_object('closed', closed);
end $$;

-- Picks up to the daily limit from ALL open, unprepared, unsubmitted jobs.
-- The limit covers every run in the last 20 hours (so the next daily run isn't
-- blocked): finished preparations plus active claims. Released claims don't count.
-- Requested jobs first (they count toward the limit). SKIP LOCKED + the
-- 'preparing' claim stop overlapping runs preparing the same job.
create function private.claim_for_prep(p_owner uuid, p_run uuid) returns jsonb language plpgsql as $$
declare lim int; ids uuid[];
begin
  if not exists (select 1 from public.runs where id = p_run and owner_id = p_owner and task = 'jobs' and status = 'running') then
    raise exception 'claim needs a running jobs run';
  end if;
  -- The row lock makes overlapping runs share one limit.
  select daily_limit into lim from public.settings where owner_id = p_owner for update;
  lim := coalesce(lim, 10) - (select count(*) from (
    select e.application_id from public.application_events e
     where e.owner_id = p_owner and e.field = 'preparation_status' and e.old_value = 'preparing'
       and e.new_value in ('ready', 'needs_input', 'error') and e.created_at > now() - interval '20 hours'
    union
    select a.id from public.applications a
     where a.owner_id = p_owner and a.preparation_status = 'preparing' and a.prep_claimed_at >= now() - interval '6 hours') used);
  if lim <= 0 then return '[]'::jsonb; end if;
  perform private.set_source('jobs');
  with c as (
    select a.id from public.applications a join public.jobs j on j.id = a.job_id
     where a.owner_id = p_owner and j.status = 'open' and not j.dismissed
       and a.submission_status = 'not_submitted'
       and (a.preparation_status in ('not_requested', 'queued')
            or (a.preparation_status = 'preparing' and a.prep_claimed_at < now() - interval '6 hours'))
       and (j.matched or a.preparation_status = 'queued')
     order by (a.requested_at is not null) desc, a.requested_at, j.ranking_score desc nulls last, j.first_seen_at
     limit lim
     for update of a skip locked)
  , u as (update public.applications a set preparation_status = 'preparing', prep_claimed_by = p_run, prep_claimed_at = now()
    from c where a.id = c.id returning a.id)
  select count(*) into lim from u;
  select coalesce(array_agg(id order by prep_claimed_at, id), '{}') into ids from public.applications where prep_claimed_by = p_run and preparation_status = 'preparing';
  return to_jsonb(ids);
end $$;

create function private.prep_context(p_owner uuid, p_run uuid, p_app uuid) returns jsonb language plpgsql stable as $$
declare a public.applications; j public.jobs;
begin
  select * into a from public.applications where id = p_app and owner_id = p_owner;
  if a.id is null or a.prep_claimed_by is distinct from p_run or a.preparation_status <> 'preparing' then
    raise exception 'application is not claimed by this run';
  end if;
  select * into j from public.jobs where id = a.job_id;
  return jsonb_build_object(
    'application_id', a.id,
    'job', to_jsonb(j) - 'owner_id',
    'questions', (select coalesce(jsonb_agg(to_jsonb(q) - 'owner_id'), '[]'::jsonb) from public.questions q where q.job_id = j.id),
    'career_facts', (select coalesce(jsonb_agg(to_jsonb(f) - 'owner_id'), '[]'::jsonb) from public.career_facts f where f.owner_id = p_owner and f.confirmed),
    'approved_answers', (select coalesce(jsonb_agg(jsonb_build_object('question', x.question, 'answer', x.answer, 'category', x.category, 'country', x.country)), '[]'::jsonb)
                          from public.answers x where x.owner_id = p_owner and x.application_id is null and x.approved));
end $$;

create function private.save_questions(p_owner uuid, p_job uuid, p jsonb) returns int language plpgsql as $$
declare n int;
begin
  if not exists (select 1 from public.jobs where id = p_job and owner_id = p_owner) then raise exception 'unknown job'; end if;
  with ins as (
    insert into public.questions (owner_id, job_id, text, normalized, kind, options, required, category, source)
    select p_owner, p_job, q->>'text', q->>'normalized', coalesce(q->>'kind','text'), coalesce(q->'options','[]'::jsonb),
           coalesce((q->>'required')::boolean, false), coalesce(q->>'category','general'), q->>'source'
      from jsonb_array_elements(p) q
    on conflict (job_id, normalized) do update set text = excluded.text, kind = excluded.kind, options = excluded.options, required = excluded.required
    returning 1)
  select count(*) into n from ins;
  return n;
end $$;

-- Stores a new document version per doc and draft answers, then sets the
-- preparation status the Edge Function computed with the shared readiness
-- check. Only this function can set 'ready'.
create function private.save_draft(p_owner uuid, p_run uuid, p_app uuid, p_docs jsonb, p_answers jsonb, p_status public.preparation_status, p_readiness jsonb)
returns jsonb language plpgsql as $$
declare a public.applications; d jsonb; v int;
begin
  select * into a from public.applications where id = p_app and owner_id = p_owner for update;
  if a.id is null or a.prep_claimed_by is distinct from p_run or a.preparation_status <> 'preparing' then
    raise exception 'application is not claimed by this run';
  end if;
  if p_status not in ('ready','needs_input','error') then raise exception 'bad status'; end if;
  for d in select * from jsonb_array_elements(p_docs) loop
    select coalesce(max(version), 0) + 1 into v from public.documents where application_id = p_app and kind = d->>'kind';
    insert into public.documents (owner_id, application_id, kind, version, storage_path, claims, checks, passed)
    values (p_owner, p_app, d->>'kind', v, d->>'storage_path', coalesce(d->'claims','[]'::jsonb), coalesce(d->'checks','{}'::jsonb), coalesce((d->>'passed')::boolean, false));
  end loop;
  insert into public.answers (owner_id, application_id, question_id, question, normalized, answer, category, country, approved, source)
  select p_owner, p_app, nullif(x->>'question_id','')::uuid, x->>'question', x->>'normalized',
         case when x->>'category' = 'demographic' then null else x->>'answer' end,
         coalesce(x->>'category','general'), x->>'country', false, 'jobs'
    from jsonb_array_elements(p_answers) x
  on conflict (application_id, normalized) where application_id is not null
  do update set answer = case when answers.approved then answers.answer else excluded.answer end, updated_at = now();
  perform private.set_source('jobs');
  if p_status = 'ready' then perform set_config('orbit.readiness_ok', 'true', true); end if;
  update public.applications set preparation_status = p_status, readiness = p_readiness, prep_claimed_by = null, prep_claimed_at = null where id = p_app;
  perform set_config('orbit.readiness_ok', '', true);
  return jsonb_build_object('status', p_status);
end $$;

create function private.mark_prep_error(p_owner uuid, p_run uuid, p_app uuid, p_error text) returns void language plpgsql as $$
begin
  perform private.set_source('jobs');
  update public.applications set preparation_status = 'error', readiness = jsonb_build_object('error', left(p_error, 500)),
         prep_claimed_by = null, prep_claimed_at = null
   where id = p_app and owner_id = p_owner and prep_claimed_by = p_run;
  if not found then raise exception 'application is not claimed by this run'; end if;
end $$;

-- Lock down: only the database owner (used by agent-api) can run these.
revoke all on all functions in schema private from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on all functions in schema private from anon, authenticated'; end if;
end $$;
