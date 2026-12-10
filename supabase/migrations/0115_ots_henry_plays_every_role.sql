-- 0115 · Henry - Test plays every role in a test OTS (the user, 10 Dec 2026: "yes henry plays all")
--
-- OTS is open to Henry - Test (E9999) alone while it is tested and shown (BEMMP app: otsOpenTo). In a test OTS and its
-- spares he acts as whatever role he has set in Test as, whoever is named on the step: Service coordinator, Team Lead,
-- Engineer, Sales engineer, Sales coordinator, and now Purchase and PV for a spare's tracker steps. Every step of a test
-- OTS or its spare is told to him, one message an action, his own steps too; nobody else is told and no mail goes.
-- Rates are hidden from him as Engineer, Team Lead or Sales engineer, as from them. Real requests are untouched.

-- Test as gains the tracker's Purchase and PV, for a spare's own steps.
alter table public.ots_test_as drop constraint if exists ots_test_as_role_check;
alter table public.ots_test_as add constraint ots_test_as_role_check
  check (role in ('sales_engineer', 'coordinator', 'team_lead', 'engineer', 'sales_coordinator', 'purchase', 'pv'));

create or replace function public.ots_player() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.employees where upper(ecode) = 'E9999' limit 1
$$;

-- Henry's one message for a test OTS's spare at its new step: the role to play, and what to do.
create or replace function public.qt_tell_player(r public.qt_requests, p_action text) returns void
language plpgsql security definer set search_path = public as $$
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
    when r.step = 'coord_pr' then 'Service coordinator · PR to raise'
    when r.step = 'purchase_dispatch' then 'Purchase · PO and dispatch'
    when r.step = 'coord_decide' then 'Service coordinator · hold or cancel to decide'
    when r.step = 'on_hold' then 'Service coordinator · on hold'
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
end $$;

CREATE OR REPLACE FUNCTION public.ots_set_test_role(p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not ots_is_test(current_employee_id()) then raise exception 'Only a test login can switch roles.'; end if;
  if p_role not in ('sales_engineer', 'coordinator', 'team_lead', 'engineer', 'sales_coordinator', 'purchase', 'pv') then raise exception 'Choose the role.'; end if;
  insert into ots_test_as (employee_id, role) values (current_employee_id(), p_role)
  on conflict (employee_id) do update set role = excluded.role;
end $function$;

CREATE OR REPLACE FUNCTION public.ots_mine(r ots_requests)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); ro text := ots_role();
begin
  if r.done or me is null or ro is distinct from ots_role_of_step(r.step) or r.test <> ots_is_test(me) then return false; end if;
  if r.test and me = ots_player() then return true; end if;   -- plays every role: the one set in Test as (0115)
  return case r.step
    when 'coord' then r.accepted_by is null or r.coord_id = me
    when 'tl' then r.team_lead_id = me
    when 'eng' then r.engineer_id = me
    when 'bill' then r.accepted_by is null or r.sales_coord_id = me
    else false end;
end $function$;

CREATE OR REPLACE FUNCTION public.ots_sees(r ots_requests)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); ro text := ots_role();
begin
  if me is null or ro is null then return false; end if;
  if ro = 'viewer' then return true; end if;
  if r.test and me = ots_player() then return true; end if;   -- plays every role (0115)
  if r.test <> ots_is_test(me) then return false; end if;
  if me in (r.raised_by, r.coord_id, r.team_lead_id, r.engineer_id, r.sales_coord_id) then return true; end if;
  return ro in ('coordinator', 'sales_coordinator');
end $function$;

CREATE OR REPLACE FUNCTION public.ots_tell(p_to uuid, p_title text, p_body text, p_req uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mid uuid;
begin
  -- A test OTS: Henry - Test plays every role, so its messages are his, his own steps too, one an action (0115).
  if exists (select 1 from ots_requests o where o.id = p_req and o.test) then
    p_to := ots_player();
    -- One message an action: a step that tells two people (the raiser and the Sales coordinators) tells him once.
    if p_to is null or current_setting('ots.player_told', true) = p_req::text || '@' || statement_timestamp()::text then return; end if;
    perform set_config('ots.player_told', p_req::text || '@' || statement_timestamp()::text, true);
  elsif p_to is null or p_to = current_employee_id() then return;
  end if;
  insert into push_messages (kind, title, body, url, target, sent_by)
  values ('bemmp', left(p_title, 80), left(coalesce(p_body, ''), 400), '/bemmp/?open=ots&ots=' || p_req,
          jsonb_build_object('kind', 'bemmp', 'ots', p_req), current_employee_id())
  returning id into mid;
  insert into push_inbox (message_id, employee_id) values (mid, p_to);
end $function$;

CREATE OR REPLACE FUNCTION public.ots_tell_role(p_role text, p_test boolean, p_title text, p_body text, p_req uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x uuid;
begin
  if p_test then perform ots_tell(ots_player(), p_title, p_body, p_req); return; end if;   -- Henry plays every role (0115)
  for x in
    select p.employee_id from qt_people p join employees e on e.id = p.employee_id
     where e.is_active and not p_test and p.role = p_role and not ots_is_test(p.employee_id)
    union
    select e.id from employees e
     where p_test and ots_is_test(e.id)
       and coalesce((select t.role from ots_test_as t where t.employee_id = e.id), (select q.role from qt_people q where q.employee_id = e.id)) = p_role
  loop
    perform ots_tell(x, p_title, p_body, p_req);
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.qt_tell(p_to uuid, p_title text, p_body text, p_req uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mid uuid;
begin
  if p_to is null or p_to = current_employee_id() then return; end if;
  -- A test OTS's spare is told by qt_move, to Henry - Test (0115).
  if exists (select 1 from qt_requests q join ots_requests o on o.id = q.ots_id where q.id = p_req and o.test) then return; end if;
  insert into push_messages (kind, title, body, url, target, sent_by)
  values ('bemmp', left(p_title, 80), left(coalesce(p_body, ''), 400), '/bemmp/?q=' || p_req,
          jsonb_build_object('kind', 'bemmp', 'quotation', p_req), current_employee_id())
  returning id into mid;
  insert into push_inbox (message_id, employee_id) values (mid, p_to);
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
  if not p_done and qt_needs_accept(p_to) and qt_role_of_step(p_to, r.kind) =
       (select role from qt_people where employee_id = me) then
    update qt_requests set accepted_by = me, accepted_at = now(),
      coord_id = case when qt_role_of_step(p_to, r.kind) = 'coordinator' and coord_id is null then me else coord_id end,
      purchase_id = case when qt_role_of_step(p_to, r.kind) = 'purchase' and purchase_id is null then me else purchase_id end
    where id = p_id returning * into r;
    insert into qt_events (request_id, by, step, action, accept_s) values (r.id, me, r.step, 'accept', 0);
  end if;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.ots_spares_raise(r ots_requests, p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); s jsonb; q qt_requests; k int; made text[] := '{}';
  eq text[] := coalesce(array(select jsonb_array_elements_text(p->'equipment_photos')), '{}');
begin
  if jsonb_typeof(p->'spares') is distinct from 'array' or jsonb_array_length(p->'spares') = 0 then raise exception 'Add a spare.'; end if;
  if r.equipment is null then raise exception 'This OTS has no equipment for a spare request.'; end if;
  if r.team_lead_id is null or r.engineer_id is null then raise exception '% has no Team Lead or engineer yet.', r.no; end if;
  for s in select * from jsonb_array_elements(p->'spares') loop
    perform ots_need(s->>'spare', 'spare name');
    if coalesce((s->>'qty')::int, 0) < 1 then raise exception 'The quantity of % must be at least 1.', btrim(s->>'spare'); end if;
  end loop;
  select count(*) into k from qt_requests where ots_id = r.id;
  for s in select * from jsonb_array_elements(p->'spares') loop
    -- Sent twice (a retry): the spare is already there under its own id.
    if nullif(s->>'id', '') is not null and exists (select 1 from qt_requests where id = (s->>'id')::uuid) then continue; end if;
    k := k + 1;
    insert into qt_requests (id, no, kind, step, engineer_id, team_lead_id, raised_by, state, district, hospital, category,
      equipment, make, model, serial, equipment_photo, equipment_photos, spare, part_no, qty, photos, engineer_note, ots_id)
    values (coalesce(nullif(s->>'id', '')::uuid, gen_random_uuid()),
      'QR-' || r.no || case when k > 1 then '-' || k else '' end, 'request', 'tl_review',
      r.engineer_id, r.team_lead_id, me, r.state, r.district, r.hospital, 'OTS',
      r.equipment, r.make, r.model, r.serial, eq[1], eq,
      btrim(s->>'spare'), nullif(btrim(s->>'part_no'), ''), (s->>'qty')::int,
      coalesce(array(select jsonb_array_elements_text(s->'photos')), '{}'), nullif(btrim(coalesce(p->>'note', '')), ''), r.id)
    returning * into q;
    insert into qt_events (request_id, by, step, action, to_step, note) values (q.id, me, 'raised', 'raise', q.step, q.engineer_note);
    perform qt_tell_next(q, 'New spare request from ' || (select full_name from employees where id = me));
    if r.test then perform qt_tell_player(q, 'raise'); end if;   -- (0115)
    made := made || q.no;
  end loop;
  return nullif(array_to_string(made, ', '), '');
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
      return coalesce(qt_role_of_step(r.step, r.kind) = (select t.role from ots_test_as t where t.employee_id = me), false)
         and (r.accepted_by is null or r.accepted_by = me);
    end if;
  end if;
  if r.step = 'sales_quote' then return ots_role() = 'sales_coordinator' and (r.accepted_by is null or r.accepted_by = me); end if;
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

CREATE OR REPLACE FUNCTION public.qt_sees(r qt_requests)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); p qt_people; early boolean;
begin
  if me is null then return false; end if;
  if coalesce((select role::text = 'admin' from profile where id = auth.uid()), false) then return true; end if;
  if r.ots_id is not null then
    if qt_ots_test(r) <> ots_is_test(me) then return false; end if;
    if qt_ots_test(r) and me = ots_player() then return true; end if;   -- plays every role (0115)
    if exists (select 1 from ots_requests o where o.id = r.ots_id
                and (me in (o.raised_by, o.sales_coord_id) or ots_role() = 'sales_coordinator')) then return true; end if;
  end if;
  select * into p from qt_people where employee_id = me;
  if not found then return false; end if;
  if r.engineer_id = me or r.raised_by = me or r.team_lead_id = me then return true; end if;
  if p.role = 'observer' then
    return p.observes is null
      or qt_role_of_step(r.step, r.kind) = p.observes
      or exists (select 1 from qt_events v join qt_people q on q.employee_id = v.by
                 where v.request_id = r.id and q.role = p.observes and v.action <> 'note');
  end if;
  early := r.kind = 'request' and (r.step in ('tl_review', 'eng_fix')
    or (r.step in ('rejected', 'cancelled') and not exists (
      select 1 from qt_events v where v.request_id = r.id
        and v.to_step is not null and v.to_step not in ('tl_review', 'eng_fix', 'rejected', 'cancelled'))));
  if early then return false; end if;
  return p.role in ('coordinator', 'purchase', 'pv') or p.is_lead;
end $function$;

CREATE OR REPLACE FUNCTION public.qt_hidden_keys()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when coalesce((select role::text = 'admin' from profile where id = auth.uid()), false) then '{}'::text[]
    when coalesce((select t.role from ots_test_as t where t.employee_id = current_employee_id()
                     and ((t.role in ('sales_engineer', 'sales_coordinator') and ots_is_test(t.employee_id))
                          or t.employee_id = ots_player())),   -- Henry sees rates as the role he plays (0115)
                  (select role from qt_people where employee_id = current_employee_id())) in ('engineer', 'team_lead', 'sales_engineer')
      then array['orig_rate', 'orig_tax', 'comp_rate', 'comp_tax', 'orig_photo', 'comp_photo', 'purchase_note']
    else '{}'::text[] end
$function$;

revoke all on function public.ots_player(), public.qt_tell_player(public.qt_requests, text) from public, anon, authenticated;
