-- =====================================================================
-- BEMMP · 0098 · Medtronic: an Excel of SAP no + some columns changes only those
--
-- The user, 1 Dec 2026: "if i upload sap no and purpose only ie 2 columns in
-- excel and upload, so only that purpose columns to update, rest keep the same"
-- … "purpose only i told example, like that any random columns".
--
-- - mt_set_fields(rows, cols): each row { ref, <col>: value }; ref is the SAP
--   number (notification, else service order, else work order). Only the
--   manager's own tickets, only the columns named, a blank cell left as it is.
--   A line in each ticket's history per change.
-- - A column set this way stays when the next TM is uploaded (fixed_cols).
-- =====================================================================

alter table public.mt_tickets add column if not exists fixed_cols text[] not null default '{}';

create or replace function public.mt_set_fields(p_rows jsonb, p_cols text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_employee_id();
  ok text[] := array['purpose', 'account', 'site', 'product', 'created_on', 'preferred_start', 'pm_planned',
                     'order_status', 'city', 'country', 'scheduled', 'technician'];
  col text; typ text; n_rows int; n int; missing jsonb; per jsonb := '{}'::jsonb;
begin
  if me is null or not in_scope('mt') or not exists (select 1 from mt_managers where employee_id = me) then
    raise exception 'Only the Medtronic manager uploads the ticket master';
  end if;
  if coalesce(cardinality(p_cols), 0) = 0 then raise exception 'The file has no columns to change'; end if;
  foreach col in array p_cols loop
    if not col = any (ok) then raise exception 'This column cannot be changed: %', col; end if;
  end loop;

  create temp table mt_fin on commit drop as
    select distinct on (ref) ref, r from (
      select nullif(btrim(r->>'ref'), '') as ref, r from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r) x
    where ref is not null;
  select count(*) into n_rows from mt_fin;
  if n_rows = 0 then raise exception 'The file has no SAP numbers'; end if;

  create temp table mt_fmatch on commit drop as
    select distinct on (t.id) t.id, i.ref, i.r
    from mt_fin i join mt_tickets t
      on t.manager_id = me and (t.sap_notification = i.ref or t.sap_order = i.ref or t.wo = i.ref);

  foreach col in array p_cols loop
    typ := case when col = 'created_on' then 'timestamptz' else 'text' end;
    execute format($q$
      with u as (
        update mt_tickets t set %1$I = nullif(btrim(m.r->>%2$L), '')::%3$s,
               fixed_cols = case when %2$L = any (t.fixed_cols) then t.fixed_cols else t.fixed_cols || %2$L::text end
          from mt_fmatch m, (select id, %1$I as was from mt_tickets) o
         where t.id = m.id and o.id = t.id and nullif(btrim(m.r->>%2$L), '') is not null
           and o.was is distinct from nullif(btrim(m.r->>%2$L), '')::%3$s
        returning t.id, o.was::text as was, t.%1$I::text as now)
      insert into mt_events (ticket_id, by, kind, detail)
        select u.id, $1, 'edited', %2$L || ': ' || coalesce(u.was, '—') || ' → ' || coalesce(u.now, '—') from u$q$,
      col, col, typ) using me;
    get diagnostics n = row_count;
    per := per || jsonb_build_object(col, n);
  end loop;

  select coalesce(jsonb_agg(ref order by ref), '[]'::jsonb) into missing
    from mt_fin i where not exists (select 1 from mt_fmatch m where m.ref = i.ref);
  return jsonb_build_object('rows', n_rows, 'found', (select count(*) from mt_fmatch), 'changed', per, 'unknown', missing);
end $$;
revoke all on function public.mt_set_fields(jsonb, text[]) from public, anon;
grant execute on function public.mt_set_fields(jsonb, text[]) to authenticated;

-- The next TM keeps a column set by hand.
do $$
declare f text; g text; col text;
begin
  f := pg_get_functiondef('public.mt_upload(jsonb, text)'::regprocedure);
  g := f;
  foreach col in array array['purpose', 'account', 'site', 'product', 'created_on', 'preferred_start', 'pm_planned',
                             'order_status', 'city', 'country', 'scheduled', 'technician'] loop
    if position(col || ' = i.' || col || ',' in g) = 0 then raise exception 'mt_upload is not as expected at %; nothing changed', col; end if;
    g := regexp_replace(g, '(^|[\s,])' || col || ' = i\.' || col || ',',
                        '\1' || col || ' = case when ''' || col || ''' = any (t.fixed_cols) then t.' || col || ' else i.' || col || ' end,');
  end loop;
  execute g;
end $$;
