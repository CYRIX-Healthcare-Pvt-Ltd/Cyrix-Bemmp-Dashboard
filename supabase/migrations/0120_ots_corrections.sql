-- 0120 (16 Dec): OTS corrections (the user):
--   phone exactly 10 digits; up to 2 photos when raising; Order received Yes needs the order copy;
--   the Service coordinator can send an OTS back to whoever raised it, who corrects it and sends it again (step 'back');
--   an OTS spare from PR onwards is the Sales coordinator's, not the Service coordinator's (qt_role_for);
--   billing is the unit price with tax and the total.

alter table public.ots_requests drop constraint if exists ots_requests_step_check;
alter table public.ots_requests add constraint ots_requests_step_check check (step in ('coord', 'back', 'tl', 'eng', 'bill', 'billed', 'done', 'cancelled'));
alter table public.ots_requests add column if not exists bill_unit numeric check (bill_unit is null or bill_unit > 0);
alter table public.ots_requests add column if not exists back_note text;
alter table public.ots_files drop constraint if exists ots_files_kind_check;
alter table public.ots_files add constraint ots_files_kind_check check (kind in ('scope', 'scope_back', 'inspection', 'report', 'photo', 'order'));

-- Who has a tracker step: as qt_role_of_step, but an OTS spare's Coordinator steps from PR onwards are the Sales coordinator's.
create or replace function public.qt_role_for(r public.qt_requests) returns text
language sql stable set search_path = public as $$
  select case when r.ots_id is not null and r.step in ('coord_pr', 'coord_decide', 'on_hold')
                   or (r.ots_id is not null and r.step = 'return_dispatch' and r.kind = 'stock') then 'sales_coordinator'
              else qt_role_of_step(r.step, r.kind) end
$$;

create or replace function public.ots_role_of_step(p_step text) returns text language sql immutable as $$
  select case p_step when 'coord' then 'coordinator' when 'back' then 'sales_engineer' when 'tl' then 'team_lead'
    when 'eng' then 'engineer' when 'bill' then 'sales_coordinator' end
$$;

create or replace function public.ots_mine(r public.ots_requests) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare me uuid := current_employee_id(); ro text := ots_role();
begin
  if r.done or me is null or r.test <> ots_is_test(me) then return false; end if;
  if r.step = 'back' then return me = r.raised_by and (not r.test or me <> ots_player() or ro = 'sales_engineer'); end if;   -- whoever raised it (0120)
  if ro is distinct from ots_role_of_step(r.step) then return false; end if;
  if r.test and me = ots_player() then return true; end if;   -- plays every role: the one set in Test as (0115)
  return case r.step
    when 'coord' then r.accepted_by is null or r.coord_id = me
    when 'tl' then r.team_lead_id = me
    when 'eng' then r.engineer_id = me
    when 'bill' then r.accepted_by is null or r.sales_coord_id = me
    else false end;
end $$;

-- The Service coordinator sends it back, with why; it waits with whoever raised it, nothing to accept.
create or replace function public.ots_send_back(p_id uuid, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare r public.ots_requests; n text := ots_need(p_note, 'reason');
begin
  r := ots_held(p_id, 'coord');
  update ots_requests set back_note = n where id = p_id;
  r := ots_move(p_id, 'send_back', 'back', n);
  update ots_requests set accepted_by = r.raised_by, accepted_at = now() where id = p_id;
  perform ots_tell(r.raised_by, r.no || ' · sent back', n, p_id);
  return r.no || ' sent back to ' || (select full_name from employees where id = r.raised_by) || '.';
end $$;
revoke all on function public.ots_send_back(uuid, text) from public, anon;
grant execute on function public.ots_send_back(uuid, text) to authenticated;

-- Whoever raised it corrects it and sends it again: the same checks as raising, back to the Service coordinator.
create or replace function public.ots_resend(p_id uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r public.ots_requests; k text := p->>'kind';
  ph text := regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g');
begin
  select * into r from ots_requests where id = p_id for update;
  if not found or not ots_sees(r) then raise exception 'No such OTS.'; end if;
  if r.step <> 'back' or not ots_mine(r) then raise exception '% is not sent back to you.', r.no; end if;
  if k is null or k not in ('service', 'installation', 'inspection', 'scoping') then raise exception 'Choose the type of service.'; end if;
  if nullif(btrim(coalesce(p->>'state', '')), '') is null then raise exception 'Choose the state.'; end if;
  if nullif(btrim(coalesce(p->>'district', '')), '') is null then raise exception 'Choose the district.'; end if;
  perform ots_need(p->>'hospital', 'hospital');
  perform ots_need(p->>'contact_name', 'responsible person');
  if length(ph) <> 10 then raise exception 'Write the phone number (10 digits).'; end if;
  if p->'order_received' is null or jsonb_typeof(p->'order_received') <> 'boolean' then raise exception 'Choose order received.'; end if;
  if not (p->>'order_received')::boolean then perform ots_need(p->>'order_note', 'reason the order is not received'); end if;
  if k in ('service', 'installation') then
    perform ots_need(p->>'equipment', 'equipment name'); perform ots_need(p->>'make', 'make'); perform ots_need(p->>'model', 'model');
  end if;
  if k = 'service' then perform ots_need(p->>'complaint', 'complaint'); end if;
  update ots_requests set kind = k, state = btrim(p->>'state'), district = btrim(p->>'district'), hospital = btrim(p->>'hospital'),
    contact_name = btrim(p->>'contact_name'), contact_phone = btrim(p->>'contact_phone'), order_received = (p->>'order_received')::boolean,
    order_note = case when not (p->>'order_received')::boolean then btrim(p->>'order_note') end,
    equipment = case when k in ('service', 'installation') then btrim(p->>'equipment') end,
    make = case when k in ('service', 'installation') then btrim(p->>'make') end,
    model = case when k in ('service', 'installation') then btrim(p->>'model') end,
    serial = case when k in ('service', 'installation') then nullif(btrim(p->>'serial'), '') end,
    complaint = case when k = 'service' then btrim(p->>'complaint') end,
    remarks = nullif(btrim(p->>'remarks'), '')
  where id = p_id returning * into r;
  perform ots_take_files(r.id, 'photo', p->'photos', 0, 'photos');
  if (select count(*) from ots_files where request_id = r.id and kind = 'photo') > 2 then raise exception 'Add at most 2 photos.'; end if;
  perform ots_take_files(r.id, 'order', p->'order_files', 0, 'order copy');
  if r.order_received and not exists (select 1 from ots_files where request_id = r.id and kind = 'order') then raise exception 'Add the order copy.'; end if;
  perform ots_take_files(r.id, 'scope', p->'files', 0, 'asset scoping Excel');
  if k = 'scoping' and not exists (select 1 from ots_files where request_id = r.id and kind = 'scope') then raise exception 'Add the asset scoping Excel.'; end if;
  r := ots_move(p_id, 'resend', 'coord', null);
  update ots_requests set coord_id = null where id = p_id;
  perform ots_tell_role('coordinator', r.test, r.no || ' · sent again', r.hospital || ', ' || r.district, r.id);
  return r.no || ' sent again.';
end $$;
revoke all on function public.ots_resend(uuid, jsonb) from public, anon;
grant execute on function public.ots_resend(uuid, jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.ots_raise(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); k text := p->>'kind'; t boolean; r ots_requests; nid uuid := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid());
  ph text := regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g');
begin
  if coalesce(ots_role(), '') not in ('sales_engineer', 'sales_coordinator') then raise exception 'Only a Sales engineer or Sales coordinator raises an OTS.'; end if;
  if nullif(p->>'client_token', '') is not null then
    select * into r from ots_requests where client_token = p->>'client_token';
    if found then return jsonb_build_object('id', r.id, 'no', r.no); end if;
  end if;
  if k is null or k not in ('service', 'installation', 'inspection', 'scoping') then raise exception 'Choose the type of service.'; end if;
  if nullif(btrim(coalesce(p->>'state', '')), '') is null then raise exception 'Choose the state.'; end if;
  if nullif(btrim(coalesce(p->>'district', '')), '') is null then raise exception 'Choose the district.'; end if;
  perform ots_need(p->>'hospital', 'hospital');
  perform ots_need(p->>'contact_name', 'responsible person');
  if length(ph) <> 10 then raise exception 'Write the phone number (10 digits).'; end if;
  if p->'order_received' is null or jsonb_typeof(p->'order_received') <> 'boolean' then raise exception 'Choose order received.'; end if;
  if not (p->>'order_received')::boolean then perform ots_need(p->>'order_note', 'reason the order is not received'); end if;
  if k in ('service', 'installation') then
    perform ots_need(p->>'equipment', 'equipment name');
    perform ots_need(p->>'make', 'make');
    perform ots_need(p->>'model', 'model');
  end if;
  if k = 'service' then perform ots_need(p->>'complaint', 'complaint'); end if;
  t := ots_is_test(me);
  insert into ots_requests (id, no, kind, step, test, client_token, raised_by, state, hospital, district, contact_name, contact_phone,
    order_received, order_note, equipment, make, model, serial, complaint, remarks)
  values (nid, ots_next_no(t), k, 'coord', t, nullif(p->>'client_token', ''), me, btrim(p->>'state'), btrim(p->>'hospital'), btrim(p->>'district'),
    btrim(p->>'contact_name'), btrim(p->>'contact_phone'), (p->>'order_received')::boolean,
    case when not (p->>'order_received')::boolean then btrim(p->>'order_note') end,
    case when k in ('service', 'installation') then btrim(p->>'equipment') end,
    case when k in ('service', 'installation') then btrim(p->>'make') end,
    case when k in ('service', 'installation') then btrim(p->>'model') end,
    case when k in ('service', 'installation') then nullif(btrim(p->>'serial'), '') end,
    case when k = 'service' then btrim(p->>'complaint') end,
    nullif(btrim(p->>'remarks'), ''))
  returning * into r;
  if k = 'scoping' then perform ots_take_files(r.id, 'scope', p->'files', 1, 'asset scoping Excel'); end if;
  -- Up to 2 photos; Order received Yes needs the order copy (0120, the user, 16 Dec).
  if jsonb_array_length(coalesce(p->'photos', '[]')) > 2 then raise exception 'Add at most 2 photos.'; end if;
  perform ots_take_files(r.id, 'photo', p->'photos', 0, 'photos');
  if r.order_received then perform ots_take_files(r.id, 'order', p->'order_files', 1, 'order copy'); end if;
  insert into ots_events (request_id, by, step, action, to_step) values (r.id, me, 'raise', 'raise', 'coord');
  perform ots_tell_role('coordinator', t, r.no || ' · new OTS to accept',
    (case k when 'scoping' then 'Asset scoping' else initcap(k) end) || ' · ' || r.hospital || ', ' || r.district, r.id);
  return jsonb_build_object('id', r.id, 'no', r.no);
end $function$;

CREATE OR REPLACE FUNCTION public.ots_bill(p_id uuid, p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r ots_requests; v numeric; u numeric;
begin
  r := ots_held(p_id, 'bill');
  if p->'billed' is null or jsonb_typeof(p->'billed') <> 'boolean' then raise exception 'Choose billed.'; end if;
  if (p->>'billed')::boolean then
    u := nullif(regexp_replace(coalesce(p->>'unit', ''), '[^0-9.]', '', 'g'), '')::numeric;
    v := nullif(regexp_replace(coalesce(p->>'value', ''), '[^0-9.]', '', 'g'), '')::numeric;
    if u is null or u <= 0 then raise exception 'Write the unit price with tax.'; end if;
    if v is null or v <= 0 then raise exception 'Write the total.'; end if;
    update ots_requests set billed = true, bill_unit = u, bill_value = v, bill_note = nullif(btrim(coalesce(p->>'note', '')), ''), billed_at = now() where id = p_id;
    r := ots_move(p_id, 'bill', 'billed', 'Unit ₹' || to_char(u, 'FM99,99,99,99,990.00') || ' · total ₹' || to_char(v, 'FM99,99,99,99,990.00') || ' with tax');
    perform ots_tell(r.raised_by, r.no || ' · billed', r.hospital || ', ' || r.district, p_id);
    return r.no || ' billed and closed.';
  end if;
  update ots_requests set billed = false, bill_value = null, bill_note = ots_need(p->>'note', 'reason it is not billed') where id = p_id;
  perform ots_move(p_id, 'not_billed', null, btrim(p->>'note'));
  return r.no || ' kept open: not billed.';
end $function$;

CREATE OR REPLACE FUNCTION public.ots_cancel(p_id uuid, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); r ots_requests; n text := ots_need(p_note, 'reason');
begin
  select * into r from ots_requests where id = p_id for update;
  if not found or not ots_sees(r) then raise exception 'No such OTS.'; end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if not ((r.raised_by = me and (r.step = 'back' or (r.step = 'coord' and r.accepted_at is null)) and coalesce(ots_role(), '') in ('sales_engineer', 'sales_coordinator'))
          or (r.step = 'coord' and r.coord_id = me and r.accepted_at is not null and coalesce(ots_role(), '') = 'coordinator')) then
    raise exception '% cannot be cancelled now.', r.no;
  end if;
  update ots_requests set cancel_note = n where id = p_id;
  r := ots_move(p_id, 'cancel', 'cancelled', n);
  if r.raised_by <> me then perform ots_tell(r.raised_by, r.no || ' · cancelled', n, p_id); end if;
  return r.no || ' cancelled.';
end $function$;

CREATE OR REPLACE FUNCTION public.qt_can_act(r qt_requests)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); p qt_people; want text;
begin
  if me is null or r.done then return false; end if;
  if r.ots_id is not null and qt_ots_test(r) <> ots_is_test(me) then return false; end if;
  -- Henry - Test plays every role on a test OTS's spare: the role set in Test as acts, whoever is named (0115).
  if r.ots_id is not null then
    if qt_ots_test(r) and me = ots_player() then
      return coalesce(qt_role_for(r) = (select t.role from ots_test_as t where t.employee_id = me), false)
         and (r.accepted_by is null or r.accepted_by = me);
    end if;
  end if;
  if qt_role_for(r) = 'sales_coordinator' then return ots_role() = 'sales_coordinator' and (r.accepted_by is null or r.accepted_by = me); end if;
  if r.step = 'sales_approval' then return me = (select o.raised_by from ots_requests o where o.id = r.ots_id); end if;
  select * into p from qt_people where employee_id = me;
  if not found then return false; end if;
  want := qt_role_of_step(r.step, r.kind);
  if want = 'team_lead' then return r.team_lead_id = me or (p.role = 'team_lead' and p.is_lead); end if;
  if want = 'engineer' then
    return r.engineer_id = me;
  end if;
  if p.role <> want then return false; end if;
  if p.is_lead then return true; end if;
  if want = 'coordinator' then return r.coord_id is null or r.coord_id = me; end if;
  if want = 'purchase' then return r.purchase_id is null or r.purchase_id = me; end if;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION public.qt_tell_next(r qt_requests, p_title text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare body text := r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, '');
  want text := qt_role_for(r);
begin
  -- kept by the person who moved it (0029): nobody to tell
  if not r.done and r.accepted_by is not null and r.accepted_by = current_employee_id() then return; end if;
  if not r.done and (want = 'sales_engineer' or r.step = 'sales_quote') then return; end if;   -- told by qt_move (0114)
  -- An OTS spare from PR onwards is the Sales coordinator's (0120): every Sales coordinator is told, no mail.
  if not r.done and want = 'sales_coordinator' then
    if not qt_ots_test(r) then perform ots_tell_role('sales_coordinator', false, p_title, body, r.ots_id); end if;
    return;
  end if;
  if r.done then
    perform qt_tell(r.engineer_id, p_title, body, r.id);
  elsif want = 'team_lead' then perform qt_tell(r.team_lead_id, p_title, body, r.id);
  elsif want = 'engineer' then perform qt_tell(r.engineer_id, p_title, body, r.id);
  elsif want = 'coordinator' and r.coord_id is not null then perform qt_tell(r.coord_id, p_title, body, r.id);
  elsif want = 'purchase' and r.purchase_id is not null then perform qt_tell(r.purchase_id, p_title, body, r.id);
  else perform qt_tell_role(want, p_title, body, r.id);
  end if;
  if qt_ots_test(r) then return; end if;
  insert into qt_outbox (request_id, to_employee, stage, subject)
  values (r.id, case want when 'team_lead' then r.team_lead_id when 'engineer' then r.engineer_id
                        when 'coordinator' then r.coord_id when 'purchase' then r.purchase_id end,
          r.step, '[' || r.no || '] ' || p_title || ' | ' || r.spare || ' | ' || coalesce(nullif(r.hospital, ''), 'Stock'));
end $function$;

CREATE OR REPLACE FUNCTION public.qt_accept(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); r qt_requests; n int := 0; want text;
begin
  for r in select * from qt_requests where id = any(p_ids) for update loop
    if not qt_can_act(r) or not qt_needs_accept(r.step) or r.accepted_at is not null then continue; end if;
    want := qt_role_for(r);
    update qt_requests set accepted_by = me, accepted_at = now(),
      coord_id = case when want = 'coordinator' and coord_id is null then me else coord_id end,
      purchase_id = case when want = 'purchase' and purchase_id is null then me else purchase_id end,
      pv_id = case when r.step = 'pv' then me else pv_id end,
      tl_by = case when want = 'team_lead' then me else tl_by end
    where id = r.id;
    insert into qt_events (request_id, by, step, action, accept_s) values (r.id, me, r.step, 'accept', qt_secs(r.step_since, now()));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Nothing to accept. It may already be accepted by someone else. Pull down to refresh.'; end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.qt_tell_player(r qt_requests, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mid uuid; to_ uuid := ots_player(); what text;
begin
  if to_ is null or r.ots_id is null then return; end if;
  what := case
    when r.done then case when r.step = 'cancelled' then 'spare request cancelled' else 'spare request closed' end
    when r.step = 'tl_review' then 'Team Lead · spare request to approve'
    when r.step = 'tl_clarify' then 'Team Lead · question to answer'
    when r.step = 'eng_fix' then 'Engineer · request to correct'
    when r.step = 'coord_initial' then 'Service coordinator · spare request to check'
    when r.step = 'purchase_rates' then 'Purchase · rates to give'
    when r.step = 'pv' then 'PV · price to verify'
    when r.step = 'sales_quote' then case when p_action = 'quote_no' then 'Sales coordinator · customer said no' else 'Sales coordinator · quotation to make' end
    when r.step = 'sales_approval' then case when p_action = 'clarify' then 'Sales engineer · quotation to clarify' else 'Sales engineer · quotation to confirm with the customer' end
    when r.step = 'coord_pr' then 'Sales coordinator · PR to raise'
    when r.step = 'purchase_dispatch' then 'Purchase · PO and dispatch'
    when r.step = 'coord_decide' then 'Sales coordinator · hold or cancel to decide'
    when r.step = 'on_hold' then 'Sales coordinator · on hold'
    when r.step = 'on_hold_dispatch' then 'Purchase · on hold'
    when r.step = 'receipt' then 'Engineer · spare to receive'
    when r.step = 'observation' then 'Engineer · spare under observation'
    when r.step = 'purchase_faulty' then 'Purchase · faulty spare'
    when r.step = 'return_dispatch' then 'Engineer · faulty spare to send back'
    when r.step = 'purchase_replacement' then 'Purchase · replacement to send'
    else replace(r.step, '_', ' ') end;
  insert into push_messages (kind, title, body, url, target, sent_by)
  values ('bemmp', left(r.no || ' · ' || what, 80), left(r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, ''), 400),
          '/bemmp/?open=ots&ots=' || r.ots_id || '&qr=' || r.id,
          jsonb_build_object('kind', 'bemmp', 'quotation', r.id, 'ots', r.ots_id), current_employee_id())
  returning id into mid;
  insert into push_inbox (message_id, employee_id) values (mid, to_);
end $function$;

CREATE OR REPLACE FUNCTION public.qt_move(p_id uuid, p_action text, p_to text, p_note text, p_done boolean DEFAULT false)
 RETURNS qt_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests; me uuid := current_employee_id();
begin
  select * into r from qt_requests where id = p_id for update;
  if p_to = 'coord_pr' and r.kind = 'request' and r.quote_ok is not true
    and upper(coalesce(r.category, '')) <> 'CAMC' then p_to := 'coord_quote'; end if;
  if r.ots_id is not null then
    if p_to = 'coord_quote' then p_to := case when r.no_quote then 'coord_pr' else 'sales_quote' end;
    elsif p_to = 'eng_quote' then p_to := 'sales_approval';
    end if;
  end if;
  insert into qt_events (request_id, by, step, action, to_step, note, process_s)
  values (r.id, me, r.step, p_action, p_to, nullif(btrim(coalesce(p_note, '')), ''),
          case when r.accepted_at is not null then qt_secs(r.accepted_at, now()) end);
  update qt_requests set step = p_to, step_since = now(), accepted_by = null, accepted_at = null,
    done = p_done, closed_at = case when p_done then now() end
  where id = p_id returning * into r;
  -- An OTS spare reaching a Sales step is told here, once, whichever step sent it (0114): OTS messages, which open the OTS.
  -- A test OTS's spare: every step is told here, to Henry - Test, who plays every role (0115).
  if r.ots_id is not null and qt_ots_test(r) then
    perform qt_tell_player(r, p_action);
  elsif r.ots_id is not null and not p_done and p_to = 'sales_quote' then
    perform ots_tell_role('sales_coordinator', qt_ots_test(r),
      case when p_action = 'quote_no' then 'Customer did not approve the quotation' else 'Quotation to make' end,
      r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, ''), r.ots_id);
  elsif r.ots_id is not null and not p_done and p_to = 'sales_approval' then
    perform ots_tell((select o.raised_by from ots_requests o where o.id = r.ots_id),
      case when p_action = 'clarify' then 'Quotation to clarify' else 'Quotation to confirm with the customer' end,
      r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, ''), r.ots_id);
  end if;
  -- The next step is the mover's own role (Coordinator converts to PR, then raises it): no second Accept (the user, 11 Nov).
  if not p_done and qt_needs_accept(p_to) and qt_role_for(r) =
       (select role from qt_people where employee_id = me) then
    update qt_requests set accepted_by = me, accepted_at = now(),
      coord_id = case when qt_role_for(r) = 'coordinator' and coord_id is null then me else coord_id end,
      purchase_id = case when qt_role_of_step(p_to, r.kind) = 'purchase' and purchase_id is null then me else purchase_id end
    where id = p_id returning * into r;
    insert into qt_events (request_id, by, step, action, accept_s) values (r.id, me, r.step, 'accept', 0);
  end if;
  return r;
end $function$;
