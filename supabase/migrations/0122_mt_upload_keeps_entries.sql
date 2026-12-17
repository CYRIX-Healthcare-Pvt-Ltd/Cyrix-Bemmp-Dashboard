-- 0122 (17 Dec): the TM upload no longer replaces what was entered in the app: an existing ticket keeps its details
-- (only blanks are filled), Medtronic's order status and open/closed in Medtronic still follow the file,
-- and "Assign to" only assigns tickets nobody has.

CREATE OR REPLACE FUNCTION public.mt_upload(p_rows jsonb, p_file text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := current_employee_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  n_rows int; n_seen int; n_reopened int; n_closed int; n_assigned int;
  unknown jsonb;
begin
  if me is null or not in_scope('mt') or not exists (select 1 from mt_managers where employee_id = me) then
    raise exception 'Only the Medtronic manager uploads the ticket master';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no work orders';
  end if;

  drop table if exists mt_in;
  create temp table mt_in on commit drop as
    select distinct on (wo) * from (
      select nullif(btrim(r->>'wo'), '') as wo,
             nullif(btrim(r->>'sap_order'), '') as sap_order,
             nullif(btrim(r->>'sap_notification'), '') as sap_notification,
             nullif(btrim(r->>'purpose'), '') as purpose,
             nullif(btrim(r->>'account'), '') as account,
             nullif(btrim(r->>'site'), '') as site,
             nullif(btrim(r->>'product'), '') as product,
             nullif(btrim(r->>'created_on'), '')::timestamptz as created_on,
             nullif(btrim(r->>'preferred_start'), '') as preferred_start,
             nullif(btrim(r->>'pm_planned'), '') as pm_planned,
             nullif(btrim(r->>'order_status'), '') as order_status,
             nullif(btrim(r->>'city'), '') as city,
             nullif(btrim(r->>'country'), '') as country,
             nullif(btrim(r->>'scheduled'), '') as scheduled,
             nullif(btrim(r->>'technician'), '') as technician,
             upper(nullif(btrim(r->>'assign_to'), '')) as assign_to
      from jsonb_array_elements(p_rows) r) x
    where wo is not null
    order by wo;

  select count(*) into n_rows from mt_in;
  if n_rows = 0 then raise exception 'The file has no work orders'; end if;
  select count(*), count(*) filter (where t.status = 'closed' and t.closed_by is null)
    into n_seen, n_reopened
    from mt_tickets t join mt_in i on i.wo = t.wo where t.manager_id = me;

  -- Still in the TM: its details refreshed; back in it after leaving, opened again.
  -- Still in the TM (0122, the user, 17 Dec: "dont replace the things he entered"): what the app has stays;
  -- the file only fills what is blank, and Medtronic's own order status follows the file. Back in it after leaving, opened again.
  update mt_tickets t set
      sap_order = coalesce(t.sap_order, i.sap_order),
      sap_notification = coalesce(t.sap_notification, i.sap_notification),
      purpose = coalesce(t.purpose, i.purpose),
      account = coalesce(t.account, i.account),
      site = coalesce(t.site, i.site),
      product = coalesce(t.product, i.product),
      created_on = coalesce(t.created_on, i.created_on),
      preferred_start = coalesce(t.preferred_start, i.preferred_start),
      pm_planned = coalesce(t.pm_planned, i.pm_planned),
      city = coalesce(t.city, i.city),
      country = coalesce(t.country, i.country),
      scheduled = coalesce(t.scheduled, i.scheduled),
      technician = coalesce(t.technician, i.technician),
      order_status = case when 'order_status' = any (t.fixed_cols) then t.order_status else coalesce(i.order_status, t.order_status) end,
      last_seen = today, mt_closed_on = null,
      status    = case when t.status = 'closed' and t.closed_by is null then 'open' else t.status end,
      closed_on = case when t.status = 'closed' and t.closed_by is null then null else t.closed_on end,
      closed_at = case when t.status = 'closed' and t.closed_by is null then null else t.closed_at end
    from mt_in i
    where t.manager_id = me and t.wo = i.wo;

  insert into mt_tickets (manager_id, wo, sap_order, sap_notification, purpose, account, site, product, created_on,
                          preferred_start, pm_planned, order_status, city, country, scheduled, technician,
                          first_seen, last_seen)
    select me, i.wo, i.sap_order, i.sap_notification, i.purpose, i.account, i.site, i.product, i.created_on,
           i.preferred_start, i.pm_planned, i.order_status, i.city, i.country, i.scheduled, i.technician, today, today
    from mt_in i
    where not exists (select 1 from mt_tickets t where t.manager_id = me and t.wo = i.wo);

  -- "Assign to": only a ticket nobody has yet (0122); an assigned ticket keeps its engineer and stages.
  update mt_tickets t set engineer_id = e.id, assigned_at = now(), assigned_by = me,
                          accepted_at = null, due_on = null, due_reason = null, started_at = null, work_status = null, work_status_at = null, spare_secs = 0,
                          status = 'open', closed_on = null, closed_at = null
    from mt_in i
    join employees e on upper(e.ecode) = i.assign_to and mt_in_line(e.id, me) and e.is_active
    where t.manager_id = me and t.wo = i.wo and t.closed_by is null and t.engineer_id is null;
  get diagnostics n_assigned = row_count;
  select coalesce(jsonb_agg(distinct i.assign_to), '[]'::jsonb) into unknown
    from mt_in i
    where i.assign_to is not null
      and not exists (select 1 from employees e
                      where upper(e.ecode) = i.assign_to and mt_in_line(e.id, me) and e.is_active);

  -- Left the TM: closed, on the last day a TM still had it.
  update mt_tickets t set mt_closed_on = today - 1,
         status    = case when t.engineer_id is null and t.closed_by is null then 'closed' else t.status end,
         closed_on = case when t.engineer_id is null and t.closed_by is null then today - 1 else t.closed_on end,
         closed_at = case when t.engineer_id is null and t.closed_by is null then now() else t.closed_at end
    where t.manager_id = me and t.mt_closed_on is null
      and not exists (select 1 from mt_in i where i.wo = t.wo);
  get diagnostics n_closed = row_count;

  insert into mt_uploads (manager_id, uploaded_by, file_name, on_day, rows, added, refreshed, reopened, closed, assigned)
    values (me, me, left(p_file, 200), today, n_rows, n_rows - n_seen, n_seen, n_reopened, n_closed, n_assigned);

  return jsonb_build_object('rows', n_rows, 'added', n_rows - n_seen, 'refreshed', n_seen,
                            'reopened', n_reopened, 'closed', n_closed, 'assigned', n_assigned, 'unknown', unknown);
end $function$;
