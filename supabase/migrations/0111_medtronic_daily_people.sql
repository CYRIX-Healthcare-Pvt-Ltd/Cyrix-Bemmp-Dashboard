-- 0111 (10 Dec): the Daily tracker's Engineers table lists only who has entries in the period, so an engineer with
-- none drops off (the user: "why Arjun K K E1904 not in medtronic tracker? ... this month not showing", "ya, show 0
-- in red"). mt_log_people gives every active engineer the viewer sees: who has ever logged, and anyone under a
-- Medtronic manager; the page adds them with 0.
create or replace function public.mt_log_people() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not mt_log_open() then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('code', upper(e.ecode), 'name', e.full_name) order by e.full_name)
    from employees e
    where e.is_active and e.ecode !~* '^E(6666|7777|8888|9999)$' and mt_log_sees(e.id)
      and (exists (select 1 from mt_log l where l.employee_id = e.id)
           or (exists (select 1 from mt_managers k where mt_in_line(e.id, k.employee_id))
               and not exists (select 1 from mt_managers k where k.employee_id = e.id)))
  ), '[]'::jsonb) end;
$$;
revoke all on function public.mt_log_people() from public, anon;
grant execute on function public.mt_log_people() to authenticated;
