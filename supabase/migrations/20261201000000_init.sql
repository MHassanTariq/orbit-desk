-- Orbit Desk schema. Every user-owned row has owner_id; every table has RLS.
-- Agent (scheduled task) access goes only through functions in the
-- `private` schema, called by the agent-api Edge Function.

create schema if not exists private;
revoke all on schema private from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema private from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on schema private from authenticated'; end if;
end $$;

-- ---------- enums ----------
create type public.preparation_status as enum ('not_requested','queued','preparing','needs_input','ready','error');
create type public.form_status as enum ('not_started','partial','filled');
create type public.submission_status as enum ('not_submitted','submitted','unknown');
create type public.response_status as enum ('none','action_needed','moved_ahead','rejected');
create type public.email_type as enum ('confirmation','rejection','next_step','offer','action_needed','unrelated');
create type public.task_kind as enum ('inbox','jobs');
create type public.run_status as enum ('running','succeeded','failed');
create type public.job_state as enum ('open','closed');

-- ---------- helpers ----------
create function private.source() returns text language sql stable as $$
  select coalesce(nullif(current_setting('orbit.source', true), ''), 'manual')
$$;

create function private.touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- ---------- tables ----------
create table public.settings (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  inbox_start_date date,
  inbox_synced_through timestamptz,
  countries text[] not null default '{}',
  roles text[] not null default '{}',
  title_include text[] not null default '{}',
  title_exclude text[] not null default '{}',
  needs_sponsorship jsonb not null default '{}'::jsonb,   -- {"DE": true}
  salary_rules jsonb not null default '{}'::jsonb,
  sponsorship_rules jsonb not null default '{}'::jsonb,   -- includes source + checked_at
  blocked_companies text[] not null default '{}',
  daily_limit int not null default 10 check (daily_limit between 0 and 50),
  updated_at timestamptz not null default now()
);

create table public.agent_keys (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task public.task_kind not null,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  label text not null default '' check (length(label) <= 60),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(name) <= 200),
  country text,
  site text,
  board text,
  careers_url text,
  relevance text,
  relevance_source text,
  researched_at timestamptz,
  unsupported_site boolean not null default false,
  created_at timestamptz not null default now(),
  unique (owner_id, site, board)
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  dedupe_key text not null,
  site text not null default 'other',
  board text,
  external_id text,
  url text not null,
  apply_url text,
  company_name text not null,
  title text not null,
  locations jsonb not null default '[]'::jsonb,
  countries text[] not null default '{}',
  description text,
  salary_text text,
  posted_at timestamptz,
  matched boolean not null default true,
  ranking_score int,
  ranking_reason text,
  sponsorship text not null default 'unknown' check (sponsorship in ('confirmed','likely','unknown','none')),
  sponsorship_evidence text,
  sponsorship_checked_at timestamptz,
  status public.job_state not null default 'open',
  missed_checks int not null default 0,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  closed_at timestamptz,
  dismissed boolean not null default false,
  possible_duplicate_of uuid references public.jobs(id) on delete set null,
  injection_flag boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, dedupe_key),
  unique (id, owner_id)
);
create index jobs_board_idx on public.jobs (owner_id, site, board) where status = 'open';
create index jobs_dupe_idx on public.jobs (owner_id, lower(company_name), lower(title));

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  job_id uuid not null,
  preparation_status public.preparation_status not null default 'not_requested',
  form_status public.form_status not null default 'not_started',
  submission_status public.submission_status not null default 'not_submitted',
  response_status public.response_status not null default 'none',
  submission_manual boolean not null default false,
  response_manual boolean not null default false,
  requested_at timestamptz,
  prep_claimed_by uuid,
  prep_claimed_at timestamptz,
  readiness jsonb,
  approved_at timestamptz,
  submitted_at timestamptz,
  gmail_thread_ids text[] not null default '{}',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id),
  unique (id, owner_id),
  foreign key (job_id, owner_id) references public.jobs(id, owner_id) on delete cascade
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  application_id uuid not null,
  kind text not null check (kind in ('cv','cover_letter','other')),
  version int not null,
  storage_path text,
  claims jsonb not null default '[]'::jsonb,
  checks jsonb not null default '{}'::jsonb,
  passed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (application_id, kind, version),
  foreign key (application_id, owner_id) references public.applications(id, owner_id) on delete cascade
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  job_id uuid not null,
  text text not null check (length(text) <= 2000),
  normalized text not null,
  kind text not null default 'text',
  options jsonb not null default '[]'::jsonb,
  required boolean not null default false,
  category text not null default 'general',
  source text not null check (source in ('api','browser','extension','import','manual')),
  created_at timestamptz not null default now(),
  unique (job_id, normalized),
  foreign key (job_id, owner_id) references public.jobs(id, owner_id) on delete cascade
);

create table public.career_facts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null,
  text text not null,
  employer text,
  start_date text check (start_date ~ '^\d{4}-\d{2}(-\d{2})?$'),
  end_date text check (end_date ~ '^\d{4}-\d{2}(-\d{2})?$'),
  skills text[] not null default '{}',
  country text,
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Library answers have application_id null. Draft answers belong to one application.
create table public.answers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  application_id uuid,
  question_id uuid references public.questions(id) on delete cascade,
  question text not null,
  normalized text not null,
  answer text,
  category text not null default 'general',
  country text,
  approved boolean not null default false,
  approved_at timestamptz,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (application_id, owner_id) references public.applications(id, owner_id) on delete cascade,
  -- Demographic answers are never stored.
  check (category <> 'demographic' or answer is null)
);
create unique index answers_draft_uq on public.answers (application_id, normalized) where application_id is not null;

create table public.email_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  gmail_message_id text not null,
  gmail_thread_id text not null,
  sender text not null check (length(sender) <= 320),
  sent_at timestamptz not null,
  type public.email_type not null,
  confidence numeric(3,2) not null check (confidence between 0 and 1),
  excerpt text not null default '' check (length(excerpt) <= 300),
  application_id uuid,
  needs_checking boolean not null default false,
  suspicious boolean not null default false,
  suspicious_reasons text[] not null default '{}',
  applied boolean not null default false,
  created_at timestamptz not null default now(),
  unique (owner_id, gmail_message_id),
  foreign key (application_id, owner_id) references public.applications(id, owner_id) on delete set null (application_id)
);

create table public.application_events (
  id bigint generated always as identity primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  application_id uuid not null,
  field text not null,
  old_value text,
  new_value text,
  source text not null,
  email_event_id uuid references public.email_events(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (application_id, owner_id) references public.applications(id, owner_id) on delete cascade
);

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  task public.task_kind not null,
  status public.run_status not null default 'running',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  counts jsonb not null default '{}'::jsonb,
  summary text check (length(summary) <= 4000),
  error text check (length(error) <= 2000)
);
create index runs_owner_task_idx on public.runs (owner_id, task, started_at desc);

create table public.board_checks (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid references public.runs(id) on delete set null,
  site text not null,
  board text not null,
  ok boolean not null,
  job_count int,
  error text,
  checked_at timestamptz not null default now()
);

-- ---------- RLS ----------
do $$
declare t text;
begin
  foreach t in array array['settings','agent_keys','companies','jobs','applications','documents','questions','career_facts','answers','email_events','application_events','runs','board_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
  -- Full owner access on editable tables.
  foreach t in array array['settings','companies','jobs','applications','documents','questions','career_facts','answers','email_events'] loop
    execute format('create policy owner_all on public.%I for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);
  end loop;
  -- Read-only for the owner: history, runs, board checks are written by the system.
  foreach t in array array['application_events','runs','board_checks'] loop
    execute format('create policy owner_read on public.%I for select to authenticated using (owner_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Agent keys: the owner can add a hash, list and revoke; never read hashes back.
create policy owner_read on public.agent_keys for select to authenticated using (owner_id = (select auth.uid()));
create policy owner_insert on public.agent_keys for insert to authenticated with check (owner_id = (select auth.uid()));
create policy owner_revoke on public.agent_keys for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke select on public.agent_keys from authenticated;
grant select (id, owner_id, task, label, created_at, revoked_at) on public.agent_keys to authenticated;
revoke update on public.agent_keys from authenticated;
grant update (revoked_at) on public.agent_keys to authenticated;

-- ---------- triggers ----------
create trigger touch before update on public.jobs for each row execute function private.touch();
create trigger touch before update on public.applications for each row execute function private.touch();
create trigger touch before update on public.career_facts for each row execute function private.touch();
create trigger touch before update on public.answers for each row execute function private.touch();
create trigger touch before update on public.settings for each row execute function private.touch();

-- Every job has exactly one application row.
create function private.job_application() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.applications (owner_id, job_id) values (new.owner_id, new.id) on conflict (job_id) do nothing;
  return new;
end $$;
create trigger job_application after insert on public.jobs for each row execute function private.job_application();

-- Status guards and manual-override flags.
create function private.application_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare src text := private.source();
begin
  if tg_op = 'INSERT' then
    if new.preparation_status = 'ready' and current_setting('orbit.readiness_ok', true) is distinct from 'true' then
      raise exception 'preparation_status ready can only be set by the readiness check';
    end if;
    if new.approved_at is not null then raise exception 'cannot insert an approved application'; end if;
    return new;
  end if;
  if new.job_id <> old.job_id then raise exception 'job_id is fixed'; end if;
  if new.preparation_status = 'ready' and old.preparation_status is distinct from 'ready'
     and current_setting('orbit.readiness_ok', true) is distinct from 'true' then
    raise exception 'preparation_status ready can only be set by the readiness check';
  end if;
  if new.approved_at is distinct from old.approved_at and new.approved_at is not null then
    if src <> 'manual' then raise exception 'only the owner can approve'; end if;
    if new.preparation_status <> 'ready' then raise exception 'only a ready application can be approved'; end if;
  end if;
  -- A new draft invalidates an earlier approval.
  if new.preparation_status <> 'ready' then new.approved_at := null; end if;
  if src = 'manual' then
    if new.submission_status is distinct from old.submission_status then new.submission_manual := true; end if;
    if new.response_status is distinct from old.response_status then new.response_manual := true; end if;
  else
    -- Automatic updates never override manual corrections.
    if old.submission_manual then new.submission_status := old.submission_status; end if;
    if old.response_manual then new.response_status := old.response_status; end if;
    -- Automatic updates never mark a submitted/unknown application as not submitted.
    if old.submission_status = 'submitted' and new.submission_status <> 'submitted' then new.submission_status := old.submission_status; end if;
  end if;
  if new.submission_status = 'submitted' and old.submission_status <> 'submitted' and new.submitted_at is null then
    new.submitted_at := now();
  end if;
  return new;
end $$;
create trigger application_guard before insert or update on public.applications for each row execute function private.application_guard();

create function private.application_history() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  src text := private.source();
  ev uuid := nullif(current_setting('orbit.email_event', true), '')::uuid;
begin
  if new.preparation_status is distinct from old.preparation_status then
    insert into public.application_events (owner_id, application_id, field, old_value, new_value, source, email_event_id)
    values (new.owner_id, new.id, 'preparation_status', old.preparation_status::text, new.preparation_status::text, src, ev);
  end if;
  if new.form_status is distinct from old.form_status then
    insert into public.application_events (owner_id, application_id, field, old_value, new_value, source, email_event_id)
    values (new.owner_id, new.id, 'form_status', old.form_status::text, new.form_status::text, src, ev);
  end if;
  if new.submission_status is distinct from old.submission_status then
    insert into public.application_events (owner_id, application_id, field, old_value, new_value, source, email_event_id)
    values (new.owner_id, new.id, 'submission_status', old.submission_status::text, new.submission_status::text, src, ev);
  end if;
  if new.response_status is distinct from old.response_status then
    insert into public.application_events (owner_id, application_id, field, old_value, new_value, source, email_event_id)
    values (new.owner_id, new.id, 'response_status', old.response_status::text, new.response_status::text, src, ev);
  end if;
  if new.approved_at is distinct from old.approved_at then
    insert into public.application_events (owner_id, application_id, field, old_value, new_value, source)
    values (new.owner_id, new.id, 'approved_at', old.approved_at::text, new.approved_at::text, src);
  end if;
  return null;
end $$;
create trigger application_history after update on public.applications for each row execute function private.application_history();

-- Documents are versioned and immutable.
create function private.documents_immutable() returns trigger language plpgsql as $$
begin raise exception 'documents are immutable; add a new version'; end $$;
create trigger documents_immutable before update on public.documents for each row execute function private.documents_immutable();

-- ---------- storage ----------
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
on conflict (id) do update set public = false;

create policy "documents owner read" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents owner insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents owner update" on storage.objects for update to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- owner RPCs (security invoker: RLS applies) ----------
create function public.storage_usage() returns table (files bigint, bytes bigint)
language sql stable security invoker set search_path = '' as $$
  select count(*), coalesce(sum((metadata->>'size')::bigint), 0)
  from storage.objects where bucket_id = 'documents'
$$;
revoke execute on function public.storage_usage() from public, anon;
grant execute on function public.storage_usage() to authenticated;
