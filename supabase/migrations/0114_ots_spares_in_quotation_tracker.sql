-- 0114 · OTS spares in the Quotation tracker (Phase B; the user, 10 Dec 2026)
--
-- An OTS engineer's "Spare required" raises the spares in the tracker itself (the user: "it should go to our same module
-- ie quotation tracker"; "no need of repeating codes"): QR-OTS-01, then QR-OTS-01-2 for a second spare, on the tracker's own
-- steps and screens — Team Lead, Coordinator rates, Purchase, PV, PR, PO and dispatch, receipt. Only two steps are new,
-- and only an OTS spare meets them:
--   sales_quote     the Sales coordinator: Quotation (made or attached, as the Coordinator's) or No quotation (straight to PR)
--   sales_approval  whoever raised the OTS, the Sales engineer: the customer's answer (yes → PR; no → back to the Sales coordinator)
-- A test OTS's spare stays among test logins: nobody else sees it, acts on it, is told about it or gets a mail; a real OTS's
-- spare is never a test login's. Every other request runs exactly as before (each change below is guarded by ots_id).

alter table public.qt_requests add column if not exists ots_id uuid references public.ots_requests(id);
alter table public.qt_requests add column if not exists no_quote boolean not null default false;
create index if not exists qt_requests_ots on public.qt_requests (ots_id) where ots_id is not null;

-- The two Sales steps have time targets of their own (Settings → Targets saves only steps that have a row), starting as
-- the Coordinator's quotation and the engineer's customer approval.
insert into public.qt_stage_targets (step, accept_h, process_h)
select x.step, t.accept_h, t.process_h
  from (values ('sales_quote', 'coord_quote'), ('sales_approval', 'eng_quote')) as x(step, twin)
  join public.qt_stage_targets t on t.step = x.twin
on conflict (step) do nothing;

-- A spare request of a test OTS.
create or replace function public.qt_ots_test(r public.qt_requests)
returns boolean language sql stable security definer set search_path = public as
$$ select r.ots_id is not null and coalesce((select o.test from ots_requests o where o.id = r.ots_id), false) $$;

-- The two new steps and whose they are.
CREATE OR REPLACE FUNCTION public.qt_role_of_step(p_step text, p_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_step in ('tl_review', 'tl_clarify') then 'team_lead'
    when p_step in ('coord_initial', 'coord_quote', 'coord_pr', 'coord_decide', 'on_hold') then 'coordinator'
    when p_step in ('purchase_rates', 'purchase_dispatch', 'purchase_faulty', 'purchase_replacement', 'on_hold_dispatch') then 'purchase'
    when p_step = 'pv' then 'pv'
    when p_step = 'sales_quote' then 'sales_coordinator'      -- OTS spares (0114)
    when p_step = 'sales_approval' then 'sales_engineer'
    when p_step in ('receipt', 'observation', 'eng_fix', 'eng_quote') then 'engineer'
    when p_step = 'return_dispatch' then case when p_kind = 'stock' then 'coordinator' else 'engineer' end
  end
$function$;

-- Who sees an OTS spare: test with test; the OTS's raiser and Sales coordinators besides the tracker's own people.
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

-- Who acts on an OTS spare: test with test; the Sales coordinator's step any Sales coordinator's until accepted, the customer's answer the raiser's.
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

-- A test OTS's spare tells test logins only.
CREATE OR REPLACE FUNCTION public.qt_tell(p_to uuid, p_title text, p_body text, p_req uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mid uuid;
begin
  if p_to is null or p_to = current_employee_id() then return; end if;
  if not ots_is_test(p_to) and exists (select 1 from qt_requests q join ots_requests o on o.id = q.ots_id where q.id = p_req and o.test) then return; end if;
  insert into push_messages (kind, title, body, url, target, sent_by)
  values ('bemmp', left(p_title, 80), left(coalesce(p_body, ''), 400), '/bemmp/?q=' || p_req,
          jsonb_build_object('kind', 'bemmp', 'quotation', p_req), current_employee_id())
  returning id into mid;
  insert into push_inbox (message_id, employee_id) values (mid, p_to);
end $function$;

-- The Sales steps are told once, by qt_move; a test OTS's spare leaves no mail row.
CREATE OR REPLACE FUNCTION public.qt_tell_next(r qt_requests, p_title text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare body text := r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, '');
  want text := qt_role_of_step(r.step, r.kind);
begin
  -- kept by the person who moved it (0029): nobody to tell
  if not r.done and r.accepted_by is not null and r.accepted_by = current_employee_id() then return; end if;
  if not r.done and want in ('sales_coordinator', 'sales_engineer') then return; end if;   -- told by qt_move (0114)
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

-- No mail for a test OTS's spare unless mails are in test mode (then test logins only, as now).
CREATE OR REPLACE FUNCTION public.qt_mail_queue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k text; m text; r qt_requests; who uuid;
begin
  begin
    m := qt_mail_mode();
    who := new."by";
    k := case when new.action = 'raise' and coalesce(new.to_step, '') <> 'tl_review' then 'raised'
              when new.action = 'approve' and new.step = 'tl_review' then 'tl_ok'
              when new.action = 'quote_yes' then 'quote_ok'
              when new.action in ('rates', 'rates_pr') then 'rates'
              when new.action = 'transfer' then 'transfer' end;
    if k is null or m = 'off' then return new; end if;
    select * into r from qt_requests where id = new.request_id;
    if r.ots_id is not null and qt_ots_test(r) and m <> 'test' then return new; end if;
    if m = 'test' and not qt_is_test(coalesce(r.engineer_id, who)) then return new; end if;
    insert into qt_mails (kind, request_id, by_id, grp)
    values (k, new.request_id, who, case when k = 'transfer' then new.to_person::text || '|' || coalesce(new.note, '')
                                         else concat_ws('|', r.engineer_id, r.facility_id, lower(r.equipment), r.serial) end);
  exception when others then
    raise warning 'qt_mail_queue: %', sqlerrm;
  end;
  return new;
end $function$;

-- An OTS spare's quotation is the Sales coordinator's and the customer's answer the Sales engineer's; No quotation goes to PR; both are told here.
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
  if r.ots_id is not null and not p_done and p_to = 'sales_quote' then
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

-- The Coordinator's quotation form serves the Sales coordinator too: Quotation, or No quotation (OTS only).
CREATE OR REPLACE FUNCTION public.qt_coord_quote(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests := (select x from qt_requests x where x.id = p_id and (x.step = 'eng_quote' and qt_role() = 'coordinator' and qt_sees(x))); a text := p->>'action';
begin
  if r.id is null then r := qt_get(p_id); end if;
  if r.step = 'eng_quote' and a = 'quote' and qt_role() = 'coordinator' then
    null;  -- sent again while the customer decides (0087)
  elsif r.step not in ('coord_quote', 'sales_quote') then raise exception '% is not waiting for a quotation.', r.no;
  else perform qt_check_accepted(r);
  end if;
  if r.step = 'sales_quote' and coalesce(a, '') not in ('quote', 'no_quote') then raise exception 'Choose Quotation or No quotation.'; end if;
  if a = 'quote' then
    if jsonb_array_length(coalesce(p->'files', '[]'::jsonb)) > 0 then
      p := p || jsonb_build_object('quote_file', qt_add_files(p_id, 'quote', p->'files'));
    end if;
    if nullif(p->>'quote_file', '') is null then raise exception 'Attach the quotation.'; end if;
    if split_part(p->>'quote_file', '/', 1) <> r.id::text then raise exception 'Attach the quotation again.'; end if;
    if nullif(p->>'quote_date', '') is null then raise exception 'Choose the quotation date.'; end if;
    if (p->>'quote_date')::date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The quotation date cannot be in the future.'; end if;
    if r.picked is null and nullif(p->>'picked', '') is not null then
      if p->>'picked' not in ('original', 'compatible') then raise exception 'Choose original or compatible.'; end if;
      if (p->>'picked' = 'original' and r.orig_rate is null) or (p->>'picked' = 'compatible' and r.comp_rate is null) then
        raise exception 'There is no % quote to pick.', p->>'picked';
      end if;
      update qt_requests set picked = p->>'picked' where id = p_id;
    end if;
    update qt_requests set quote_file = p->>'quote_file', quote_date = (p->>'quote_date')::date, quote_ok = null, no_quote = false,
      coord_note = nullif(btrim(p->>'note'), '') where id = p_id;
    if r.step = 'eng_quote' then
      r := qt_move(p_id, 'requote', 'eng_quote', p->>'note');
      perform qt_tell(r.engineer_id, 'Revised quotation on ' || r.no, r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, ''), r.id);
      perform qt_tell(r.team_lead_id, 'Revised quotation on ' || r.no, r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, ''), r.id);
      return;
    end if;
    r := qt_move(p_id, 'quote', 'eng_quote', p->>'note');
    perform qt_tell_next(r, 'Quotation to confirm with the customer');
    perform qt_tell(r.team_lead_id, 'Quotation sent to ' || coalesce((select full_name from employees where id = coalesce((select o.raised_by from ots_requests o where o.id = r.ots_id), r.engineer_id)), 'the engineer'),
                    r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, ''), r.id);
  elsif a = 'no_quote' then
    if r.step <> 'sales_quote' then raise exception 'Choose what to do.'; end if;
    update qt_requests set no_quote = true, quote_ok = null where id = p_id;
    r := qt_move(p_id, 'no_quote', 'coord_pr', p->>'note');
    perform qt_tell_next(r, 'No quotation, PR to raise');
  elsif a = 'cancel' then
    r := qt_move(p_id, 'cancel', 'cancelled', qt_need(p->>'note', 'reason for cancelling'), true);
    update qt_requests set close_note = btrim(p->>'note') where id = p_id;
    perform qt_tell_next(r, 'Your spare request was cancelled');
  elsif a = 'hold' then
    update qt_requests set hold_from = 'coord_quote' where id = p_id;
    r := qt_move(p_id, 'hold', 'on_hold', qt_need(p->>'note', 'reason for the hold'));
  else
    raise exception 'Choose what to do.';
  end if;
end $function$;

-- The engineer's customer-answer form serves the Sales engineer too.
CREATE OR REPLACE FUNCTION public.qt_eng_quote(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests := qt_get(p_id);
begin
  if r.step not in ('eng_quote', 'sales_approval') then raise exception '% is not waiting for the customer''s answer.', r.no; end if;
  perform qt_check_accepted(r);
  if coalesce(p->>'approved', '') = 'yes' then
    if jsonb_array_length(coalesce(p->'signed_files', '[]'::jsonb)) > 0 then
      p := p || jsonb_build_object('signed', qt_add_files(p_id, 'signed', p->'signed_files'));
    end if;
    if nullif(p->>'signed', '') is not null and split_part(p->>'signed', '/', 1) <> r.id::text then raise exception 'Attach the signed quotation again.'; end if;
    update qt_requests set quote_ok = true, quote_signed = coalesce(nullif(p->>'signed', ''), quote_signed) where id = p_id;
    r := qt_move(p_id, 'quote_yes', 'coord_pr', p->>'note');
    perform qt_tell_next(r, 'Customer approved the quotation, PR to raise');
  elsif p->>'approved' = 'no' then
    update qt_requests set quote_ok = false where id = p_id;
    r := qt_move(p_id, 'quote_no', 'coord_quote', qt_need(p->>'note', 'reason'));
    perform qt_tell_next(r, 'Customer did not approve the quotation');
  else
    raise exception 'Choose whether the customer approved it.';
  end if;
end $function$;

-- The Sales engineer who raised the OTS may attach the signed quotation too.
CREATE OR REPLACE FUNCTION public.qt_attach_signed(p_id uuid, p_files jsonb, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests; first_path text; me uuid := current_employee_id();
begin
  select * into r from qt_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if me is distinct from r.engineer_id and me is distinct from r.team_lead_id and not coalesce(is_sw_admin(), false)
     and me is distinct from (select o.raised_by from ots_requests o where o.id = r.ots_id) then
    raise exception 'Only the engineer of % can attach the signed quotation.', r.no;
  end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if r.quote_file is null or r.quote_ok is not true then raise exception '% has no approved quotation yet.', r.no; end if;
  if jsonb_array_length(coalesce(p_files, '[]'::jsonb)) = 0 then raise exception 'Attach the signed quotation.'; end if;
  first_path := qt_add_files(p_id, 'signed', p_files);
  update qt_requests set quote_signed = coalesce(quote_signed, first_path) where id = p_id;
  insert into qt_events (request_id, by, step, action, note) values (p_id, me, r.step, 'signed', nullif(btrim(p_note), ''));
end $function$;

-- Rates stay hidden from a Sales engineer as from engineers; a test login acting as a Sales role (OTS "Test as") is that role here.
CREATE OR REPLACE FUNCTION public.qt_hidden_keys()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when coalesce((select role::text = 'admin' from profile where id = auth.uid()), false) then '{}'::text[]
    when coalesce((select t.role from ots_test_as t where t.employee_id = current_employee_id()
                     and t.role in ('sales_engineer', 'sales_coordinator') and ots_is_test(t.employee_id)),
                  (select role from qt_people where employee_id = current_employee_id())) in ('engineer', 'team_lead', 'sales_engineer')
      then array['orig_rate', 'orig_tax', 'comp_rate', 'comp_tax', 'orig_photo', 'comp_photo', 'purchase_note']
    else '{}'::text[] end
$function$;

-- The OTS a spare came from, and who raised it, on the request sheet.
CREATE OR REPLACE FUNCTION public.qt_one(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests;
begin
  select * into r from qt_requests where id = p_id;
  if not found or not qt_sees(r) then return null; end if;
  return (to_jsonb(r) - qt_hidden_keys()) || jsonb_build_object(
    'mine', qt_can_act(r), 'files', qt_files_of(r.id),
    'engineer_name', (select full_name from employees where id = r.engineer_id),
    'engineer_code', (select ecode from employees where id = r.engineer_id),
    'team_lead_name', (select full_name from employees where id = r.team_lead_id),
    'raised_by_name', (select full_name from employees where id = r.raised_by),
    'coord_name', (select full_name from employees where id = r.coord_id),
    'purchase_name', (select full_name from employees where id = r.purchase_id),
    'pv_name', (select full_name from employees where id = r.pv_id),
    'accepted_by_name', (select full_name from employees where id = r.accepted_by),
    'transferred_from_name', (select full_name from employees where id = r.transferred_from),
    'ots_no', (select o.no from ots_requests o where o.id = r.ots_id),
    'ots_raised_by', (select o.raised_by from ots_requests o where o.id = r.ots_id),
    'ots_raised_name', (select e.full_name from ots_requests o join employees e on e.id = o.raised_by where o.id = r.ots_id),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'at', v.at, 'step', v.step, 'action', v.action, 'to_step', v.to_step,
                 'note', v.note, 'accept_s', v.accept_s, 'process_s', v.process_s, 'by_name', b.full_name, 'by_code', b.ecode, 'by_role', q.role,
                 'to_name', tn.full_name) order by v.at, v.id)
               from qt_events v left join employees b on b.id = v.by left join qt_people q on q.employee_id = v.by
               left join employees tn on tn.id = v.to_person where v.request_id = r.id), '[]'::jsonb));
end $function$;

-- Spare required: each spare a tracker request under the OTS number, to the OTS's Team Lead, as the tracker's raise does.
create or replace function public.ots_spares_raise(r public.ots_requests, p jsonb)
returns text language plpgsql security definer set search_path = public as $$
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
    made := made || q.no;
  end loop;
  return nullif(array_to_string(made, ', '), '');
end $$;

-- The engineer's Spare required raises the spares (0114).
CREATE OR REPLACE FUNCTION public.ots_work(p_id uuid, p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r ots_requests; st text := p->>'status'; sb text := nullif(p->>'sub', ''); n text := nullif(btrim(coalesce(p->>'note', '')), ''); nos text;
begin
  r := ots_held(p_id, 'eng');
  if st is null or st not in ('pending', 'hold') then raise exception 'Choose the status.'; end if;
  if st = 'pending' then
    if r.kind = 'inspection' then sb := null;
    elsif sb is null or sb not in ('po_pending', 'wip', 'customer_approval', 'spare_required') then raise exception 'Choose what it is pending on.'; end if;
  else
    sb := null;
    n := ots_need(n, 'reason for the hold');
  end if;
  if sb = 'spare_required' then nos := ots_spares_raise(r, p); end if;
  update ots_requests set work_status = st, work_sub = sb, work_note = n, work_at = now() where id = p_id;
  perform ots_move(p_id, 'status', null,
    concat_ws(' · ', case st when 'hold' then 'Hold' else 'Pending' end,
      case sb when 'po_pending' then 'PO pending' when 'wip' then 'WIP' when 'customer_approval' then 'Customer approval pending' when 'spare_required' then 'Spare required' end, nos, n));
  if nos is not null then
    return nos || ' raised. Sent to ' || coalesce((select full_name from employees where id = r.team_lead_id), 'the Team Lead') || '.';
  end if;
  return r.no || case st when 'hold' then ' on hold.' else ' updated.' end;
end $function$;

-- Each OTS with its spares, their tracker step, and whether one waits for me.
CREATE OR REPLACE FUNCTION public.ots_row(r ots_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select to_jsonb(r) - 'client_token' || jsonb_build_object(
    'mine', ots_mine(r),
    'raised_name', (select full_name from employees where id = r.raised_by),
    'raised_code', (select ecode from employees where id = r.raised_by),
    'coord_name', (select full_name from employees where id = r.coord_id),
    'tl_name', (select full_name from employees where id = r.team_lead_id),
    'eng_name', (select full_name from employees where id = r.engineer_id),
    'sales_coord_name', (select full_name from employees where id = r.sales_coord_id),
    'accepted_name', (select full_name from employees where id = r.accepted_by),
    'files', (select count(*) from ots_files f where f.request_id = r.id),
    'spares', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'no', q.no, 'spare', q.spare, 'qty', coalesce(q.approved_qty, q.qty),
                 'step', q.step, 'done', q.done, 'kind', q.kind, 'category', q.category, 'accepted_by', q.accepted_by, 'po_no', q.po_no,
                 'track_no', q.track_no, 'faulty_qty', q.faulty_qty, 'no_quote', q.no_quote, 'step_since', q.step_since,
                 'accepted_at', q.accepted_at, 'mine', qt_can_act(q)) order by q.created_at), '[]'::jsonb)
               from qt_requests q where q.ots_id = r.id))
$function$;

-- ---------------------------------------------------------------- grants
-- Both new functions are internal: only other functions call them.
revoke all on function public.qt_ots_test(public.qt_requests), public.ots_spares_raise(public.ots_requests, jsonb) from public, anon, authenticated;
