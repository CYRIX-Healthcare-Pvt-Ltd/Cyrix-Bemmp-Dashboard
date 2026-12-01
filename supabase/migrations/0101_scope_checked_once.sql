-- =====================================================================
-- BEMMP · 0101 · the state check run once a query, not once a row
--
-- The user, 1 Dec 2026: the KL tracker showed "canceling statement due to statement timeout". Each page of
-- meeting_note (1,000 rows) took 4–8 s against the 8 s limit, because the row rule in_scope(state) is a function
-- the planner cannot fold away: a profile lookup for every row read, about 11,000 for a page deep in the list.
--
-- The rules on meeting_note, meeting_note_history, dataset and asset_master now ask once a query who the person
-- is (scope_admin(), my_scope(), is_director() as init-plans) and compare each row's state to that list.
-- in_scope() itself is unchanged; the storage rules keep it (one file a row, cheap).
-- =====================================================================

create or replace function public.scope_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role::text = 'admin' from profile where id = auth.uid()), false);
$$;

create or replace function public.my_scope() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select scope from profile where id = auth.uid()), '{}'::text[]);
$$;

revoke all on function public.scope_admin() from public, anon;
revoke all on function public.my_scope() from public, anon;
grant execute on function public.scope_admin() to authenticated;
grant execute on function public.my_scope() to authenticated;

do $$
declare p record; q text; w text; fast constant text := '((select scope_admin()) or state = any ((select my_scope())::text[]))';
begin
  for p in
    select tablename, policyname, qual, with_check from pg_policies
     where schemaname = 'public' and tablename in ('meeting_note', 'meeting_note_history', 'dataset', 'asset_master')
       and (coalesce(qual, '') like '%in_scope(state)%' or coalesce(with_check, '') like '%in_scope(state)%')
  loop
    q := replace(replace(p.qual, 'in_scope(state)', fast), 'is_director()', '(select is_director())');
    w := replace(replace(p.with_check, 'in_scope(state)', fast), 'is_director()', '(select is_director())');
    execute format('alter policy %I on public.%I', p.policyname, p.tablename)
      || case when q is not null then format(' using (%s)', q) else '' end
      || case when w is not null then format(' with check (%s)', w) else '' end;
  end loop;
end $$;
