-- =====================================================================
-- BEMMP · 0097 · Medtronic: the manager assigns to his direct reportees
--
-- The user, 1 Dec 2026, about Jestin Jose (E1266): "jestin need to have only
-- option to assign to his direct reportees, but in dashboard let him see all
-- under his eng data". A lead below him (0082) passes his own people their
-- tickets, as before.
--
-- - mt_data's team: each person carries `direct` (reports to me). The
--   dashboard keeps everyone in the line; the assign pickers show direct only
--   for a manager.
-- - mt_assign: a manager assigns only to his direct reportees.
-- =====================================================================

do $$
declare f text; g text;
begin
  f := pg_get_functiondef('public.mt_data()'::regprocedure);
  g := replace(f, 'jsonb_build_object(''id'', e.id, ''ecode'', e.ecode, ''name'', e.full_name)',
                  'jsonb_build_object(''id'', e.id, ''ecode'', e.ecode, ''name'', e.full_name, ''direct'', e.reporting_manager_id = me.me)');
  if g = f then raise exception 'mt_data is not as expected; nothing changed'; end if;
  execute g;

  f := pg_get_functiondef('public.mt_assign(uuid[], uuid)'::regprocedure);
  g := replace(f, 'and (mt_in_line(id, me) or (not mgr and id = me))) then',
                  'and (case when mgr then reporting_manager_id = me else mt_in_line(id, me) or id = me end)) then');
  g := replace(g, 'raise exception ''Choose one of your team'';', 'raise exception ''%'', case when mgr then ''Choose one of your direct reportees'' else ''Choose one of your team'' end;');
  if g = f or position('then reporting_manager_id = me' in g) = 0 then raise exception 'mt_assign is not as expected; nothing changed'; end if;
  execute g;
end $$;
