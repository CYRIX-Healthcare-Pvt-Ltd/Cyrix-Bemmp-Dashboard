-- 0117 Calibration: who reports to whom follows the employee data (the user, 14 Dec: "make it same as our emp data").
-- cal_people.reports_to was copied from the old sheet's User tab (Saju K reported to himself, so Prejith T B did not
-- see Saju's team). Now it is always the employee's reporting manager: set once here, and kept so by triggers when
-- either the employee's manager or the Calibration row changes. A manager sees everybody below them, as before.

update public.cal_people p set reports_to = e.reporting_manager_id
  from public.employees e where e.id = p.employee_id and p.reports_to is distinct from e.reporting_manager_id;

create or replace function public.cal_people_follow_manager() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reports_to := (select reporting_manager_id from employees where id = new.employee_id);
  return new;
end $$;
drop trigger if exists cal_people_follow_manager on public.cal_people;
create trigger cal_people_follow_manager before insert or update on public.cal_people
  for each row execute function public.cal_people_follow_manager();

create or replace function public.cal_people_manager_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update cal_people set reports_to = new.reporting_manager_id where employee_id = new.id;
  return null;
end $$;
drop trigger if exists cal_people_manager_changed on public.employees;
create trigger cal_people_manager_changed after update of reporting_manager_id on public.employees
  for each row when (old.reporting_manager_id is distinct from new.reporting_manager_id)
  execute function public.cal_people_manager_changed();

revoke all on function public.cal_people_follow_manager(), public.cal_people_manager_changed() from public, anon, authenticated;

-- Applied with it (the user, 14 Dec: "remove both from calibration"): SONA SOMARAJ (E1569, reports to TINCY K MARIAM)
-- and Muhammed Yousuf S J (E2184, reports to Sudhiraj S) out of Calibration; their old entries stay.
delete from public.cal_people where employee_id in (select id from public.employees where ecode in ('E1569', 'E2184'));
update public.profile set scope = array_remove(scope, 'cal')
  where id in (select auth_user_id from public.employees where ecode in ('E1569', 'E2184'));
