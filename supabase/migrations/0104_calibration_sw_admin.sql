-- =====================================================================
-- BEMMP · 0104 · Calibration people in SW Admin (the user, 2 Dec 2026: "in sw admin, will this calibration
-- submodule show? … for coordinator the fields are diff, so how to assign that?")
--
-- SW Admin → BEMMP → Calibration lists everybody in cal_people with their role (engineer, coordinator, lead,
-- manager, observer: the role decides the form), who they report to and "sees everyone"; adds, changes and
-- removes people; and has one switch, Open to everybody. While it is off only E9999 and E6666 see Calibration.
-- When it is on, the people in the list see it, and get BEMMP (as the Quotation tracker's people do, 0046).
-- =====================================================================

create table if not exists public.cal_settings (
  id   boolean primary key default true check (id),
  live boolean not null default false
);
insert into public.cal_settings (id) values (true) on conflict do nothing;
alter table public.cal_settings enable row level security;

create or replace function public.cal_open() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees e where e.id = current_employee_id() and (
    upper(e.ecode) in ('E9999', 'E6666')
    or ((select live from cal_settings) and exists (select 1 from cal_people p where p.employee_id = e.id))));
$$;

-- People in the list get BEMMP once Calibration is open to everybody.
create or replace function public.cal_people_grant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select live from cal_settings) then
    insert into employee_modules (employee_id, module_code) values (new.employee_id, 'bemmp') on conflict do nothing;
  end if;
  return null;
exception when others then
  return null;  -- never block saving a person
end $$;
drop trigger if exists cal_people_grant on public.cal_people;
create trigger cal_people_grant after insert on public.cal_people for each row execute function public.cal_people_grant();

create or replace function public.cal_admin_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(is_sw_admin(), false) then raise exception 'Only SW Admin can see this.'; end if;
  return jsonb_build_object(
    'live', (select live from cal_settings),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'employee_id', p.employee_id, 'ecode', e.ecode, 'name', e.full_name, 'active', e.is_active,
        'role', p.role, 'sees_all', p.sees_all,
        'reports_to', r.ecode, 'reports_to_name', r.full_name,
        'last', (select max(submitted_at) from (
                   select submitted_at from cal_entries x where x.employee_id = p.employee_id
                   union all select submitted_at from cal_coord_entries y where y.employee_id = p.employee_id) z))
        order by e.full_name)
      from cal_people p join employees e on e.id = p.employee_id left join employees r on r.id = p.reports_to), '[]'::jsonb));
end $$;

create or replace function public.cal_admin_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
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
  insert into cal_people (employee_id, role, reports_to, sees_all)
  values (v_id, v_role, v_to, coalesce((p->>'sees_all')::boolean, false))
  on conflict (employee_id) do update set role = excluded.role, reports_to = excluded.reports_to, sees_all = excluded.sees_all;
end $$;

create or replace function public.cal_admin_remove(p_employee uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(is_sw_admin(), false) then raise exception 'Only SW Admin can change people.'; end if;
  update cal_people set reports_to = null where reports_to = p_employee;
  delete from cal_people where employee_id = p_employee;
end $$;

create or replace function public.cal_admin_live(p_live boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(is_sw_admin(), false) then raise exception 'Only SW Admin can change this.'; end if;
  update cal_settings set live = p_live;
  if p_live then
    insert into employee_modules (employee_id, module_code)
    select p.employee_id, 'bemmp' from cal_people p join employees e on e.id = p.employee_id and e.is_active
    on conflict do nothing;
  end if;
end $$;

revoke all on function public.cal_people_grant() from public, anon, authenticated;
revoke all on function public.cal_admin_list() from public, anon;
revoke all on function public.cal_admin_save(jsonb) from public, anon;
revoke all on function public.cal_admin_remove(uuid) from public, anon;
revoke all on function public.cal_admin_live(boolean) from public, anon;
grant execute on function public.cal_admin_list() to authenticated;
grant execute on function public.cal_admin_save(jsonb) to authenticated;
grant execute on function public.cal_admin_remove(uuid) to authenticated;
grant execute on function public.cal_admin_live(boolean) to authenticated;
