-- 0119 (the user, 16 Dec): CAMC no longer jumps from the Team Lead to PR. The Coordinator checks it first, as for AMC:
-- Send to PR, From stock - ITR, or Create quotation (then the engineer's customer approval, then PR). QR-296, a CAMC
-- request sitting at PR untouched, goes back to the Coordinator's check.

CREATE OR REPLACE FUNCTION public.qt_coord_initial(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests := qt_get(p_id); a text := p->>'action';
begin
  if r.step <> 'coord_initial' then raise exception '% is not at the Coordinator''s first look.', r.no; end if;
  perform qt_check_accepted(r);
  if r.category ilike '%amc%&%amc%' then
    if coalesce(p->>'contract', '') not in ('AMC', 'CAMC') then raise exception 'Choose the contract.'; end if;
    update qt_requests set category = p->>'contract' where id = p_id;
    r := qt_get(p_id);
  end if;
  if coalesce(p->>'action', '') not in ('to_purchase', 'itr', 'to_quote') then perform qt_need(p->>'note', 'remarks'); end if;
  if a = 'hold' then
    update qt_requests set hold_from = 'coord_initial' where id = p_id;
    r := qt_move(p_id, 'hold', 'on_hold', btrim(p->>'note'));
  elsif a = 'camc_pr' then
    if upper(coalesce(r.category, '')) <> 'CAMC' then raise exception 'Only a CAMC request goes straight to PR.'; end if;
    r := qt_move(p_id, 'approve', 'coord_pr', coalesce(nullif(btrim(p->>'note'), ''), 'CAMC: no pricing, straight to PR'));
  elsif a = 'close' then
    r := qt_move(p_id, 'close', 'closed', qt_need(p->>'note', 'reason for closing'), true);
    update qt_requests set close_note = btrim(p->>'note'),
      pr_no = coalesce(nullif(btrim(p->>'pr_no'), ''), pr_no),
      pr_date = coalesce(nullif(p->>'pr_date', '')::date, pr_date) where id = p_id;
    perform qt_tell_next(r, 'Your spare request was closed by the Coordinator');
  elsif a = 'ask_tl' then
    r := qt_move(p_id, 'ask', 'tl_clarify', qt_need(p->>'note', 'question for the Team Lead'));
    perform qt_tell_next(r, 'The Coordinator asks about a spare request');
  elsif a = 'itr' then
    -- From stock at the first check of a CAMC request (the user, 27 Nov: "in camc in this step itr needed"; 0093),
    -- the same as at the PR step (0062).
    if upper(coalesce(r.category, '')) <> 'CAMC' then raise exception 'From stock at this step is for a CAMC request.'; end if;
    if coalesce((p->>'approved_qty')::int, 0) < 1 then raise exception 'Write the approved quantity.'; end if;
    if nullif(p->>'itr_date', '') is null then raise exception 'Choose the ITR date.'; end if;
    update qt_requests set itr_no = qt_need(p->>'itr_no', 'ITR number'), itr_date = (p->>'itr_date')::date,
      item_code = qt_need(p->>'item_code', 'item code'), approved_qty = (p->>'approved_qty')::int,
      coord_note = nullif(btrim(p->>'note'), '') where id = p_id;
    r := qt_move(p_id, 'itr', 'completed', p->>'note', true);
    perform qt_tell_next(r, 'Your spare request was completed from stock');
  elsif a = 'to_quote' then
    -- Straight to the quotation, no Purchase rates (the user, 1 Dec; 0096). A CAMC request too (16 Dec; 0119): the
    -- engineer then gets the customer's approval and it comes back to PR, as for AMC.
    r := qt_move(p_id, 'to_quote', 'coord_quote', coalesce(nullif(btrim(p->>'note'), ''), 'Quotation made by the Coordinator'));
  elsif upper(coalesce(r.category, '')) = 'CAMC' then
    raise exception 'A CAMC request needs no pricing: send it to PR, take it from stock or create a quotation.';
  elsif a = 'to_purchase' then
    r := qt_move(p_id, 'to_purchase', 'purchase_rates', p->>'note');
    perform qt_tell_next(r, 'Rates needed');
  elsif a in ('sap_confirm', 'sap_pr') then
    if coalesce((p->>'rate')::numeric, 0) <= 0 then raise exception 'Write the SAP rate.'; end if;
    if p->>'tax' is null or (p->>'tax')::numeric < 0 then raise exception 'Write the tax %% (0 if none).'; end if;
    update qt_requests set sap = true, item_code = qt_need(p->>'item_code', 'item code'),
      orig_vendor = qt_need(p->>'vendor', 'vendor'), orig_rate = (p->>'rate')::numeric,
      orig_tax = (p->>'tax')::numeric where id = p_id;
    if a = 'sap_pr' then
      update qt_requests set picked = 'original' where id = p_id;
      r := qt_move(p_id, 'sap_pr', 'coord_pr', p->>'note');
    else
      r := qt_move(p_id, 'sap_confirm', 'purchase_rates', p->>'note');
      perform qt_tell_next(r, 'SAP rate to confirm');
    end if;
  else
    raise exception 'Choose what to do.';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.qt_tl_approve(p_ids uuid[], p jsonb DEFAULT NULL::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r qt_requests; i uuid; n int := 0; nxt text;
begin
  foreach i in array p_ids loop
    r := qt_get(i);
    if r.step <> 'tl_review' then raise exception '% is not waiting for approval.', r.no; end if;
    perform qt_check_accepted(r);
    if p is not null and array_length(p_ids, 1) = 1 then
      if coalesce((p->>'qty')::int, 0) < 1 then raise exception 'The quantity must be at least 1.'; end if;
      update qt_requests set equipment = qt_need(p->>'equipment', 'equipment name'), make = nullif(btrim(p->>'make'), ''),
        model = nullif(btrim(p->>'model'), ''), serial = nullif(btrim(p->>'serial'), ''),
        spare = qt_need(p->>'spare', 'spare name'), qty = (p->>'qty')::int where id = r.id;
      if jsonb_typeof(p->'photos') = 'array' then
        update qt_requests set photos = array(select jsonb_array_elements_text(p->'photos')) where id = r.id;
      end if;
      if jsonb_typeof(p->'equipment_photos') = 'array' then
        update qt_requests set equipment_photos = array(select jsonb_array_elements_text(p->'equipment_photos')),
          equipment_photo = p->'equipment_photos'->>0 where id = r.id;
      end if;
    end if;
    -- CAMC too stops at the Coordinator, who sends it to PR, takes it from stock or makes a quotation (16 Dec; 0119).
    nxt := 'coord_initial';
    r := qt_move(r.id, 'approve', nxt, null);
    perform qt_tell_next(r, 'Spare request approved by the Team Lead');
    n := n + 1;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.qt_raise(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); pp qt_people; f qt_facilities; s jsonb; r qt_requests; out jsonb := '[]'::jsonb;
begin
  select * into pp from qt_people where employee_id = me;
  if not found or pp.role not in ('engineer', 'team_lead') then raise exception 'Only an engineer or a Team Lead on the quotation tracker can raise a request.'; end if;
  if pp.role = 'engineer' and pp.team_lead_id is null then raise exception 'You have no Team Lead in the quotation tracker yet. Ask the Coordinator Lead to add one.'; end if;
  if nullif(p->>'client_token', '') is not null and exists (select 1 from qt_requests where client_token = p->>'client_token') then
    return (select jsonb_agg(no order by no) from qt_requests where client_token = p->>'client_token');
  end if;
  select * into f from qt_facilities where id = (p->>'facility_id')::uuid;
  if not found then raise exception 'Choose the hospital.'; end if;
  if not coalesce((p->>'for_stock')::boolean, false) then perform qt_need(p->>'ticket', 'ticket ID'); end if;
  perform qt_need(p->>'equipment', 'equipment name');
  if jsonb_typeof(p->'spares') <> 'array' or jsonb_array_length(p->'spares') = 0 then raise exception 'Add a spare.'; end if;
  for s in select * from jsonb_array_elements(p->'spares') loop
    perform qt_need(s->>'spare', 'spare name');
    if coalesce((s->>'qty')::int, 0) < 1 then raise exception 'The quantity of % must be at least 1.', s->>'spare'; end if;
  end loop;
  for s in select * from jsonb_array_elements(p->'spares') loop
    insert into qt_requests (id, no, kind, step, engineer_id, team_lead_id, raised_by, client_token,
      facility_id, state, district, hospital, category, equipment, make, model, serial, equipment_photo, equipment_photos,
      spare, part_no, qty, photos, engineer_note, for_stock)
    values (coalesce((s->>'id')::uuid, gen_random_uuid()), qt_next_no('request'), 'request',
      case when pp.role = 'team_lead' then 'coord_initial' else 'tl_review' end,
      me, case when pp.role = 'team_lead' then me else pp.team_lead_id end, me, nullif(p->>'client_token', ''),
      f.id, f.state, f.district, f.name, f.category, btrim(p->>'equipment'), nullif(btrim(p->>'make'), ''), nullif(btrim(p->>'model'), ''),
      nullif(btrim(p->>'serial'), ''), coalesce(nullif(p->>'equipment_photo', ''), p->'equipment_photos'->>0),
      coalesce(array(select jsonb_array_elements_text(p->'equipment_photos')), case when nullif(p->>'equipment_photo', '') is null then '{}' else array[p->>'equipment_photo'] end),
      btrim(s->>'spare'), nullif(btrim(s->>'part_no'), ''), (s->>'qty')::int,
      coalesce(array(select jsonb_array_elements_text(s->'photos')), '{}'), nullif(btrim(p->>'note'), ''), coalesce((p->>'for_stock')::boolean, false))
    returning * into r;
    if nullif(btrim(p->>'ticket'), '') is not null then
      update qt_requests set ticket_id = upper(btrim(p->>'ticket')), barcode = nullif(btrim(p->>'barcode'), '') where id = r.id returning * into r;
    end if;
    insert into qt_events (request_id, by, step, action, to_step, note) values (r.id, me, 'raised', 'raise', r.step, r.engineer_note);
    perform qt_tell_next(r, 'New spare request from ' || (select full_name from employees where id = me));
    out := out || to_jsonb(r.no);
  end loop;
  return out;
end $function$;

-- QR-296 back to the Coordinator's check (the user: "qr 296 we need the flow that coordinator need to decide").
select qt_move(id, 'reopen', 'coord_initial', 'Back to the Coordinator''s check: CAMC now offers a quotation (0119)')
  from qt_requests where no = 'QR-296' and step = 'coord_pr';
