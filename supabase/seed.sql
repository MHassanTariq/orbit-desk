-- Local development seed. FAKE DATA ONLY. Never applied to the hosted project.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'intruder@example.test')
on conflict do nothing;
insert into public.settings (owner_id, inbox_start_date, countries, title_include, title_exclude, needs_sponsorship, daily_limit)
values ('00000000-0000-4000-8000-000000000001', '2026-01-01', '{DE,NL}', '{engineer,developer}', '{intern}', '{"DE": true, "NL": false}', 10),
       ('00000000-0000-4000-8000-000000000002', '2026-01-01', '{US}', '{}', '{}', '{}', 10)
on conflict do nothing;
