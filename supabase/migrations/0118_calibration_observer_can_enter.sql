-- 0118 Calibration: an Observer (or a Manager) may also enter visits (the user, 14 Dec: "can observer enter data also?
-- add a check box also"). SW Admin -> BEMMP -> Calibration -> Change has "Can enter visits"; with it they get New entry
-- and My entries with the engineer's visit form, as well as the dashboard. Off for everybody to start.

alter table public.cal_people add column if not exists can_enter boolean not null default false;

CREATE OR REPLACE FUNCTION public.cal_me()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not cal_open() then null else (
    select jsonb_build_object('role', coalesce(p.role, 'engineer'), 'sees_all', coalesce(p.sees_all, false), 'can_enter', coalesce(p.can_enter, false),
                              'team', (select count(*) from cal_people x where x.reports_to = e.id))
    from employees e left join cal_people p on p.employee_id = e.id where e.id = current_employee_id()) end;
$function$;

CREATE OR REPLACE FUNCTION public.cal_submit(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := current_employee_id();
  r text := coalesce((select role from cal_people where employee_id = me), 'engineer');
  ce boolean := coalesce((select can_enter from cal_people where employee_id = me), false);
  b text := p->>'bemmp';
  n int[] := array[]::int[];
  k text;
  id uuid;
begin
  if not cal_open() then raise exception 'Calibration is not open for you'; end if;
  if r not in ('engineer', 'lead') and not ce then raise exception 'Only engineers and leads log visits'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.cal_admin_save(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_to uuid; v_role text := coalesce(p->>'role', '');
begin
  if not coalesce(is_sw_admin(), false) then raise exception 'Only SW Admin can change people.'; end if;
  if v_role not in ('engineer', 'coordinator', 'lead', 'manager', 'observer') then raise exception 'Choose the role.'; end if;
  select id into v_id from employees where upper(ecode) = upper(btrim(p->>'ecode'));
  if v_id is null then raise exception 'No employee %.', upper(btrim(p->>'ecode')); end if;
  if nullif(btrim(p->>'reports_to'), '') is not null then
    select id into v_to from employees where upper(ecode) = upper(btrim(p->>'reports_to'));
    if v_to is null then raise exception 'No employee %.', upper(btrim(p->>'reports_to')); end if;
    if v_to = v_id then raise exception 'A person cannot report to themself.'; end if;
  end if;
  insert into cal_people (employee_id, role, reports_to, sees_all, can_enter)
  values (v_id, v_role, v_to, coalesce((p->>'sees_all')::boolean, false), v_role in ('observer', 'manager') and coalesce((p->>'can_enter')::boolean, false))
  on conflict (employee_id) do update set role = excluded.role, reports_to = excluded.reports_to, sees_all = excluded.sees_all, can_enter = excluded.can_enter;
end $function$;

CREATE OR REPLACE FUNCTION public.cal_admin_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not coalesce(is_sw_admin(), false) then raise exception 'Only SW Admin can see this.'; end if;
  return jsonb_build_object(
    'live', (select live from cal_settings),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'employee_id', p.employee_id, 'ecode', e.ecode, 'name', e.full_name, 'active', e.is_active,
        'role', p.role, 'sees_all', p.sees_all, 'can_enter', p.can_enter,
        'reports_to', r.ecode, 'reports_to_name', r.full_name,
        'last', (select max(submitted_at) from (
                   select submitted_at from cal_entries x where x.employee_id = p.employee_id
                   union all select submitted_at from cal_coord_entries y where y.employee_id = p.employee_id) z))
        order by e.full_name)
      from cal_people p join employees e on e.id = p.employee_id left join employees r on r.id = p.reports_to), '[]'::jsonb));
end $function$;
