/*
  0110 — Calibration service-report photos would not save ("new row violates row-level security policy", the user,
  9 Dec, Hoflong Civil Hospital). The app names the photo's folder with the person's sign-in id (profile.id), but
  cal_report_ok (0103) only accepted their employee id, so no report photo had ever saved (0 of 7,228 visits).
  The folder may now be either id; reading maps a sign-in-id folder back to its employee for the team check.
*/
create or replace function public.cal_report_ok(p_name text, p_write boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select cal_open() and case
    when p_write then (storage.foldername(p_name))[1] in (current_employee_id()::text, auth.uid()::text)
    else (select t is null
            or exists (select 1 from employees e
                       where (e.id::text = (storage.foldername(p_name))[1] or e.auth_user_id::text = (storage.foldername(p_name))[1])
                         and e.id = any (t))
          from cal_team() t) end;
$$;
