-- Owner-only import of old applications, called from the dashboard after the
-- owner approves the dry-run report. Security invoker: RLS applies, so it can
-- only write the caller's own rows. Never replaces existing records.

create function public.import_records(p_records jsonb, p_report_approved boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  r jsonb;
  j uuid;
  me uuid := auth.uid();
  created int := 0;
  existing int := 0;
begin
  if me is null then raise exception 'sign in first'; end if;
  if p_report_approved is not true then raise exception 'approve the dry-run report first'; end if;
  if jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records) > 5000 then raise exception 'records must be an array of at most 5000'; end if;
  perform set_config('orbit.source', 'import', true);
  for r in select * from jsonb_array_elements(p_records) loop
    if coalesce(r->>'submission_status', '') not in ('not_submitted', 'submitted', 'unknown') then raise exception 'bad submission_status'; end if;
    if coalesce(r->>'response_status', 'none') not in ('none', 'action_needed', 'moved_ahead', 'rejected') then raise exception 'bad response_status'; end if;
    insert into public.jobs (owner_id, dedupe_key, site, board, external_id, url, company_name, title, locations, countries, matched, status)
    values (me, r->>'dedupe_key', coalesce(r->>'site', 'other'), r->>'board', r->>'external_id', r->>'url', r->>'company_name', r->>'title',
            coalesce(r->'locations', '[]'::jsonb), coalesce(array(select upper(jsonb_array_elements_text(r->'countries'))), '{}'), false,
            case when r->>'job_status' = 'closed' then 'closed'::public.job_state else 'open'::public.job_state end)
    on conflict (owner_id, dedupe_key) do nothing
    returning id into j;
    if j is null then
      existing := existing + 1; -- never replace an existing record
      continue;
    end if;
    created := created + 1;
    update public.applications set
      submission_status = (r->>'submission_status')::public.submission_status,
      response_status = coalesce(r->>'response_status', 'none')::public.response_status,
      submitted_at = nullif(r->>'submitted_at', '')::timestamptz,
      notes = nullif(r->>'notes', '')
    where job_id = j;
  end loop;
  return jsonb_build_object('created', created, 'already_existed', existing);
end $$;
revoke execute on function public.import_records(jsonb, boolean) from public, anon;
grant execute on function public.import_records(jsonb, boolean) to authenticated;
