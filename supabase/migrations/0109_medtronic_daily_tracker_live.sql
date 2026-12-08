-- =====================================================================
-- BEMMP · 0109 · Medtronic Daily tracker for everybody in Medtronic (the user, 8 Dec 2026:
-- "from 2mrw it should be live for user who has medtronics access now")
--
-- Open from 9 Dec (India) for everybody with Medtronic access; the test logins have it now.
-- Engineers keep their own entries; a manager, his manager and anybody who sees all of
-- Medtronic read their line's entries (Overview, All records), as in the old app.
-- Each row keeps its first visit day, so a period is read on the server.
-- =====================================================================

alter table public.mt_log add column if not exists visit1 date;
-- When a sheet row was last brought in; a later edit in the app keeps it from being overwritten by a re-import.
alter table public.mt_log add column if not exists imported_at timestamptz;
-- Test entries take numbers from 100000 until the sheet is brought in; then numbering carries on after its last MTR.
select setval('public.mt_log_ticket_seq', greatest(100000, (select coalesce(max(substring(ticket_no from 5)::int), 0) from public.mt_log where ticket_no ~ '^MTR-\d+$')));
create index if not exists mt_log_visit1 on public.mt_log (visit1);

-- "Visit 1: 05-12-2026" (or 2026-12-05) → the day.
create or replace function public.mt_log_v1(p text) returns date
language plpgsql immutable set search_path = public as $$
declare m text[];
begin
  m := regexp_match(coalesce(p, ''), 'Visit\s*1:\s*(\d{1,2})[-/](\d{1,2})[-/](\d{4})', 'i');
  if m is not null then return make_date(m[3]::int, m[2]::int, m[1]::int); end if;
  m := regexp_match(coalesce(p, ''), 'Visit\s*1:\s*(\d{4})-(\d{2})-(\d{2})', 'i');
  if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
  return null;
exception when others then return null;
end $$;

create or replace function public.mt_log_set_v1() returns trigger
language plpgsql set search_path = public as $$
begin
  new.visit1 := mt_log_v1(new.data->>'Visit Dates');
  return new;
end $$;
drop trigger if exists mt_log_v1 on public.mt_log;
create trigger mt_log_v1 before insert or update of data on public.mt_log
  for each row execute function public.mt_log_set_v1();
update public.mt_log set visit1 = mt_log_v1(data->>'Visit Dates');

create or replace function public.mt_log_test() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees where id = current_employee_id() and upper(ecode) in ('E9999', 'E8888', 'E6666'));
$$;

create or replace function public.mt_log_open() returns boolean
language sql stable security definer set search_path = public as $$
  select mt_log_test()
      or (in_scope('mt') and (now() at time zone 'Asia/Kolkata')::date >= date '2026-12-09');
$$;

-- What this person does here: add entries (an engineer, or a lead), read the team (a manager, his
-- manager, a lead, whoever sees all of Medtronic). The test logins do both.
create or replace function public.mt_log_me() returns jsonb
language sql stable security definer set search_path = public as $$
  with m as (select mt_me() j)
  select case when not mt_log_open() then null else jsonb_build_object(
    'add', mt_log_test() or coalesce((m.j->>'engineer')::boolean, false) or not (coalesce((m.j->>'manager')::boolean, false) or coalesce((m.j->>'viewer')::boolean, false)),
    'team', mt_log_test() or coalesce((m.j->>'manager')::boolean, false) or coalesce((m.j->>'viewer')::boolean, false)
            or coalesce((m.j->>'lead')::boolean, false) or coalesce((m.j->>'all')::boolean, false)
  ) end
  from m;
$$;

-- The rows this person reads: their own, their line's, or all of Medtronic.
create or replace function public.mt_log_sees(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_emp = current_employee_id() or mt_log_test() or mt_sees_all() or mt_in_line(p_emp, current_employee_id());
$$;

-- The team's rows whose first visit, or any later visit, falls in the period (the old Overview counted
-- visits by their own days).
create or replace function public.mt_log_team(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not mt_log_open() then '[]'::jsonb else coalesce((
    select jsonb_agg(l.data || jsonb_build_object('_rowIndex', l.id) order by l.id)
    from mt_log l
    where mt_log_sees(l.employee_id)
      and (
        (l.visit1 between coalesce(p_from, date '1900-01-01') and coalesce(p_to, date '2999-12-31'))
        or (p_from is not null and exists (
          select 1 from regexp_matches(coalesce(l.data->>'Visit Dates', ''), 'Visit\s*\d+:\s*(\S+)', 'gi') v
          where (case when v[1] ~ '^\d{1,2}[-/]\d{1,2}[-/]\d{4}$' then to_date(replace(v[1], '/', '-'), 'DD-MM-YYYY')
                      when v[1] ~ '^\d{4}-\d{2}-\d{2}$' then v[1]::date end)
                between p_from and coalesce(p_to, date '2999-12-31')))
      )
  ), '[]'::jsonb) end;
$$;

revoke all on function public.mt_log_v1(text), public.mt_log_set_v1(), public.mt_log_test(), public.mt_log_me(),
  public.mt_log_sees(uuid), public.mt_log_team(date, date) from public, anon;
grant execute on function public.mt_log_test(), public.mt_log_me(), public.mt_log_sees(uuid), public.mt_log_team(date, date)
  to authenticated, service_role;
