-- The Daily tracker's team list: who-I-am worked out once, not for every row (timed out on 17 Dec).
create or replace function public.mt_log_team(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := current_employee_id(); allv boolean;
begin
  if not mt_log_open() then return '[]'::jsonb; end if;
  allv := mt_log_test() or mt_sees_all();
  return coalesce((
    select jsonb_agg(l.data || jsonb_build_object('_rowIndex', l.id) order by l.id)
    from mt_log l
    where (allv or l.employee_id = me or mt_in_line(l.employee_id, me))
      and (
        (l.visit1 between coalesce(p_from, date '1900-01-01') and coalesce(p_to, date '2999-12-31'))
        or (p_from is not null and exists (
          select 1 from regexp_matches(coalesce(l.data->>'Visit Dates', ''), 'Visit\s*\d+:\s*(\S+)', 'gi') v
          where (case when v[1] ~ '^\d{1,2}[-/]\d{1,2}[-/]\d{4}$' then to_date(replace(v[1], '/', '-'), 'DD-MM-YYYY')
                      when v[1] ~ '^\d{4}-\d{2}-\d{2}$' then v[1]::date end)
                between p_from and coalesce(p_to, date '2999-12-31')))
      )
  ), '[]'::jsonb);
end $$;
