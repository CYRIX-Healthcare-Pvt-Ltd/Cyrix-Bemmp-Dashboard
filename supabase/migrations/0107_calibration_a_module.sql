/*
  0107 — Calibration is a BEMMP module given per person, like Care 360 (the user, 3 Dec: "only few people calibration"):
  ticked in SW Admin → BEMMP modules ('cal' in profile.scope). The Calibration tab keeps each person's role and who they
  report to. The 93 people already listed there get the tick, so nobody loses it today.
*/
update public.profile pr set scope = array_append(coalesce(pr.scope, '{}'), 'cal')
  from public.cal_people p join public.employees e on e.id = p.employee_id
 where upper(pr.code) = upper(e.ecode) and not ('cal' = any(coalesce(pr.scope, '{}')));

create or replace function public.cal_open()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from employees e where e.id = current_employee_id() and (
    upper(e.ecode) in ('E9999', 'E6666')
    or ((select live from cal_settings) and exists (select 1 from profile pr where pr.id = auth.uid()
          and ('cal' = any(coalesce(pr.scope, '{}')) or pr.role::text = 'admin')))));
$$;
