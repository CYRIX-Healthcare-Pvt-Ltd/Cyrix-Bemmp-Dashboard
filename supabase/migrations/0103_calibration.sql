-- =====================================================================
-- BEMMP · 0103 · Calibration, a BEMMP sub-module (the user, 2 Dec 2026)
--
-- Brought in from the Google Apps Script "Cyrix Workload Tracker": engineers log each facility visit's
-- Calibration / QA / Validation counts with exceptions and a service report photo; coordinators log the
-- day's office counts; leads, managers and observers read their team. The old sheet rows come across
-- (source 'sheet'); Drive report links stay as links. Shown to E9999 and E6666 only until it goes out
-- ("make live in E9999 and E6666 only").
--
-- People and roles come from the sheet's User tab (role + REPORTING), kept here so a manager sees the
-- whole line under them, as in the script. Sign-in is Cyra's: the sheet's passwords are not brought.
-- =====================================================================

create table if not exists public.cal_people (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  role        text not null check (role in ('engineer', 'coordinator', 'lead', 'manager', 'observer')),
  reports_to  uuid references public.employees (id),
  sees_all    boolean not null default false,
  added_at    timestamptz not null default now()
);

create table if not exists public.cal_entries (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid references public.employees (id),
  ecode         text not null,
  name          text,
  bemmp         text not null check (bemmp in ('Govt', 'PVT')),
  state         text,
  district      text,
  facility      text,
  c_done int, c_nw int, c_nf int, c_na int, c_ber int, c_oth int,
  q_done int, q_nw int, q_nf int, q_na int, q_ber int, q_oth int,
  v_done int,
  remark        text,
  report_path   text,           -- a photo in cal-reports (new entries)
  report_url    text,           -- the Drive link of an old sheet row
  submitted_at  timestamptz not null default now(),
  source        text not null default 'app' check (source in ('app', 'sheet'))
);
create index if not exists cal_entries_emp_at on public.cal_entries (employee_id, submitted_at desc);
create index if not exists cal_entries_at on public.cal_entries (submitted_at desc);

create table if not exists public.cal_coord_entries (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid references public.employees (id),
  ecode         text not null,
  name          text,
  bemmp         text not null check (bemmp in ('Govt', 'PVT')),
  creation int, renaming int, uploading int, signing int,
  nabh int, nabl int, validation int, inhouse int, couriering int,
  remark        text,
  submitted_at  timestamptz not null default now(),
  source        text not null default 'app' check (source in ('app', 'sheet'))
);
create index if not exists cal_coord_emp_at on public.cal_coord_entries (employee_id, submitted_at desc);

create table if not exists public.cal_facilities (
  id        uuid primary key default gen_random_uuid(),
  bemmp     text not null check (bemmp in ('Govt', 'PVT')),
  state     text not null,
  district  text not null,
  name      text not null,
  added_by  uuid references public.employees (id),
  unique (bemmp, state, district, name)
);

alter table public.cal_people enable row level security;
alter table public.cal_entries enable row level security;
alter table public.cal_coord_entries enable row level security;
alter table public.cal_facilities enable row level security;
-- No row rules: everything goes through the functions below.

-- Who may open it while it is being tried out.
create or replace function public.cal_open() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees where id = current_employee_id() and upper(ecode) in ('E9999', 'E6666'));
$$;

-- The people this person sees: themself and every level under them, or everybody when sees_all / observer.
create or replace function public.cal_team() returns uuid[]
language sql stable security definer set search_path = public as $$
  with recursive me as (select current_employee_id() as id),
  t(id) as (
    select id from me
    union
    select p.employee_id from cal_people p join t on p.reports_to = t.id
  )
  select case
    when exists (select 1 from cal_people p, me where p.employee_id = me.id and (p.sees_all or p.role = 'observer'))
      then null   -- null = everybody
    else (select array_agg(id) from t) end;
$$;

create or replace function public.cal_me() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not cal_open() then null else (
    select jsonb_build_object('role', coalesce(p.role, 'engineer'), 'sees_all', coalesce(p.sees_all, false),
                              'team', (select count(*) from cal_people x where x.reports_to = e.id))
    from employees e left join cal_people p on p.employee_id = e.id where e.id = current_employee_id()) end;
$$;

-- Entries in the period this person sees (null From/To = all time).
create or replace function public.cal_list(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with team as (select cal_team() as ids)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'employee_id', c.employee_id, 'ecode', c.ecode, 'name', coalesce(e.full_name, c.name),
      'bemmp', c.bemmp, 'state', c.state, 'district', c.district, 'facility', c.facility,
      'c', jsonb_build_array(c.c_done, c.c_nw, c.c_nf, c.c_na, c.c_ber, c.c_oth),
      'q', jsonb_build_array(c.q_done, c.q_nw, c.q_nf, c.q_na, c.q_ber, c.q_oth),
      'v', c.v_done, 'remark', c.remark, 'report_path', c.report_path, 'report_url', c.report_url,
      'at', c.submitted_at, 'mine', c.employee_id = current_employee_id())
    order by c.submitted_at desc), '[]'::jsonb)
  from cal_entries c left join employees e on e.id = c.employee_id, team
  where cal_open()
    and (team.ids is null or c.employee_id = any (team.ids))
    and (p_from is null or (c.submitted_at at time zone 'Asia/Kolkata')::date >= p_from)
    and (p_to is null or (c.submitted_at at time zone 'Asia/Kolkata')::date <= p_to);
$$;

create or replace function public.cal_coord_list(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with team as (select cal_team() as ids)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'employee_id', c.employee_id, 'ecode', c.ecode, 'name', coalesce(e.full_name, c.name),
      'bemmp', c.bemmp, 'creation', c.creation, 'renaming', c.renaming, 'uploading', c.uploading, 'signing', c.signing,
      'nabh', c.nabh, 'nabl', c.nabl, 'validation', c.validation, 'inhouse', c.inhouse, 'couriering', c.couriering,
      'remark', c.remark, 'at', c.submitted_at, 'mine', c.employee_id = current_employee_id())
    order by c.submitted_at desc), '[]'::jsonb)
  from cal_coord_entries c left join employees e on e.id = c.employee_id, team
  where cal_open()
    and (team.ids is null or c.employee_id = any (team.ids))
    and (p_from is null or (c.submitted_at at time zone 'Asia/Kolkata')::date >= p_from)
    and (p_to is null or (c.submitted_at at time zone 'Asia/Kolkata')::date <= p_to);
$$;

create or replace function public.cal_facility_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not cal_open() then '[]'::jsonb else coalesce(
    (select jsonb_agg(jsonb_build_array(bemmp, state, district, name) order by bemmp, state, district, name) from cal_facilities),
    '[]'::jsonb) end;
$$;

-- A visit: counts as numbers ≥ 0, at least one Done or exception, a facility in the list or a new private one.
create or replace function public.cal_submit(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_employee_id();
  r text := coalesce((select role from cal_people where employee_id = me), 'engineer');
  b text := p->>'bemmp';
  n int[] := array[]::int[];
  k text;
  id uuid;
begin
  if not cal_open() then raise exception 'Calibration is not open for you'; end if;
  if r not in ('engineer', 'lead') then raise exception 'Only engineers and leads log visits'; end if;
  if b not in ('Govt', 'PVT') then raise exception 'Choose the BEMMP'; end if;
  if coalesce(btrim(p->>'state'), '') = '' or coalesce(btrim(p->>'district'), '') = '' or coalesce(btrim(p->>'facility'), '') = '' then
    raise exception 'Choose the state, district and facility';
  end if;
  foreach k in array array['c_done','c_nw','c_nf','c_na','c_ber','c_oth','q_done','q_nw','q_nf','q_na','q_ber','q_oth','v_done'] loop
    if p ? k and nullif(p->>k, '') is not null and ((p->>k) !~ '^\d{1,4}$') then raise exception 'Counts are whole numbers'; end if;
    n := n || coalesce(nullif(p->>k, '')::int, 0);
  end loop;
  if (select sum(x) from unnest(n) x) = 0 then raise exception 'Enter at least one count'; end if;
  if not exists (select 1 from cal_facilities f where f.bemmp = b and f.state = p->>'state' and f.district = p->>'district' and f.name = btrim(p->>'facility')) then
    if b <> 'PVT' then raise exception 'Pick the facility from the list'; end if;
    insert into cal_facilities (bemmp, state, district, name, added_by) values (b, p->>'state', p->>'district', btrim(p->>'facility'), me)
    on conflict do nothing;
  end if;
  insert into cal_entries (employee_id, ecode, name, bemmp, state, district, facility,
    c_done, c_nw, c_nf, c_na, c_ber, c_oth, q_done, q_nw, q_nf, q_na, q_ber, q_oth, v_done, remark, report_path)
  select me, e.ecode, e.full_name, b, p->>'state', p->>'district', btrim(p->>'facility'),
    nullif(n[1],0), nullif(n[2],0), nullif(n[3],0), nullif(n[4],0), nullif(n[5],0), nullif(n[6],0),
    nullif(n[7],0), nullif(n[8],0), nullif(n[9],0), nullif(n[10],0), nullif(n[11],0), nullif(n[12],0), nullif(n[13],0),
    nullif(btrim(p->>'remark'), ''), nullif(p->>'report_path', '')
  from employees e where e.id = me
  returning cal_entries.id into id;
  return id;
end $$;

create or replace function public.cal_coord_submit(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_employee_id();
  b text := p->>'bemmp';
  n int[] := array[]::int[];
  k text;
  id uuid;
begin
  if not cal_open() then raise exception 'Calibration is not open for you'; end if;
  if coalesce((select role from cal_people where employee_id = me), '') <> 'coordinator' then raise exception 'Only coordinators log these'; end if;
  if b not in ('Govt', 'PVT') then raise exception 'Choose the BEMMP'; end if;
  foreach k in array array['creation','renaming','uploading','signing','nabh','nabl','validation','inhouse','couriering'] loop
    if nullif(p->>k, '') is not null and ((p->>k) !~ '^\d{1,4}$') then raise exception 'Counts are whole numbers'; end if;
    n := n || coalesce(nullif(p->>k, '')::int, 0);
  end loop;
  -- Govt: creation, renaming, uploading, signing; PVT: nabh … couriering, signing.
  if b = 'Govt' then n[5] := 0; n[6] := 0; n[7] := 0; n[8] := 0; n[9] := 0;
  else n[1] := 0; n[2] := 0; n[3] := 0; end if;
  if (select sum(x) from unnest(n) x) = 0 then raise exception 'Enter at least one count'; end if;
  insert into cal_coord_entries (employee_id, ecode, name, bemmp, creation, renaming, uploading, signing,
    nabh, nabl, validation, inhouse, couriering, remark)
  select me, e.ecode, e.full_name, b, nullif(n[1],0), nullif(n[2],0), nullif(n[3],0), nullif(n[4],0),
    nullif(n[5],0), nullif(n[6],0), nullif(n[7],0), nullif(n[8],0), nullif(n[9],0), nullif(btrim(p->>'remark'), '')
  from employees e where e.id = me
  returning cal_coord_entries.id into id;
  return id;
end $$;

-- A report photo added later to one's own visit.
create or replace function public.cal_set_report(p_id uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not cal_open() then raise exception 'Calibration is not open for you'; end if;
  update cal_entries set report_path = p_path where id = p_id and employee_id = current_employee_id();
  if not found then raise exception 'Not your visit'; end if;
end $$;

-- Deleting one's own entry, as in the sheet.
create or replace function public.cal_delete(p_id uuid, p_coord boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not cal_open() then raise exception 'Calibration is not open for you'; end if;
  if p_coord then delete from cal_coord_entries where id = p_id and employee_id = current_employee_id();
  else delete from cal_entries where id = p_id and employee_id = current_employee_id(); end if;
  if not found then raise exception 'Not your entry'; end if;
end $$;

-- Report photos: <employee id>/<file>; the owner adds, the team reads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cal-reports', 'cal-reports', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create or replace function public.cal_report_ok(p_name text, p_write boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select cal_open() and case
    when p_write then (storage.foldername(p_name))[1] = current_employee_id()::text
    else (select t is null or ((storage.foldername(p_name))[1])::uuid = any (t) from cal_team() t) end;
$$;
drop policy if exists cal_reports_insert on storage.objects;
create policy cal_reports_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cal-reports' and public.cal_report_ok(name, true));
drop policy if exists cal_reports_read on storage.objects;
create policy cal_reports_read on storage.objects for select to authenticated
  using (bucket_id = 'cal-reports' and public.cal_report_ok(name, false));

revoke all on function public.cal_open(), public.cal_team(), public.cal_me(), public.cal_list(date, date),
  public.cal_coord_list(date, date), public.cal_facility_list(), public.cal_submit(jsonb), public.cal_coord_submit(jsonb),
  public.cal_set_report(uuid, text), public.cal_delete(uuid, boolean), public.cal_report_ok(text, boolean) from public, anon;
grant execute on function public.cal_open(), public.cal_team(), public.cal_me(), public.cal_list(date, date),
  public.cal_coord_list(date, date), public.cal_facility_list(), public.cal_submit(jsonb), public.cal_coord_submit(jsonb),
  public.cal_set_report(uuid, text), public.cal_delete(uuid, boolean), public.cal_report_ok(text, boolean) to authenticated;
