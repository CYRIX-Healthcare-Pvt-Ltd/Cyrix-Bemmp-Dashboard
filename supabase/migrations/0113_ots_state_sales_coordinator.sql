-- 0113 · OTS: State before District, and the Sales coordinator raises too (the user, 10 Dec 2026).
-- "order should be state (drop down) then district (dropdown based on state)": the OTS keeps the state the New OTS
-- form picks (old OTS have none). "sales coord also need option to request ots": a Sales coordinator raises an OTS,
-- and cancels their own before it is accepted, as a Sales engineer does. The message to the Service coordinators names
-- the type as the screen does ("Asset scoping"), and Asset scoping goes back to whoever raised it, by name.
-- Grants stay as 0112 set them (create or replace keeps them).

alter table public.ots_requests add column if not exists state text;

create or replace function public.ots_raise(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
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
  if length(ph) < 10 then raise exception 'Write the phone number (10 digits).'; end if;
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
  insert into ots_events (request_id, by, step, action, to_step) values (r.id, me, 'raise', 'raise', 'coord');
  perform ots_tell_role('coordinator', t, r.no || ' · new OTS to accept',
    (case k when 'scoping' then 'Asset scoping' else initcap(k) end) || ' · ' || r.hospital || ', ' || r.district, r.id);
  return jsonb_build_object('id', r.id, 'no', r.no);
end $$;

create or replace function public.ots_cancel(p_id uuid, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := current_employee_id(); r ots_requests; n text := ots_need(p_note, 'reason');
begin
  select * into r from ots_requests where id = p_id for update;
  if not found or not ots_sees(r) then raise exception 'No such OTS.'; end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if not ((r.raised_by = me and r.step = 'coord' and r.accepted_at is null and coalesce(ots_role(), '') in ('sales_engineer', 'sales_coordinator'))
          or (r.step = 'coord' and r.coord_id = me and r.accepted_at is not null and coalesce(ots_role(), '') = 'coordinator')) then
    raise exception '% cannot be cancelled now.', r.no;
  end if;
  update ots_requests set cancel_note = n where id = p_id;
  r := ots_move(p_id, 'cancel', 'cancelled', n);
  if r.raised_by <> me then perform ots_tell(r.raised_by, r.no || ' · cancelled', n, p_id); end if;
  return r.no || ' cancelled.';
end $$;

create or replace function public.ots_scope_back(p_id uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r ots_requests;
begin
  r := ots_held(p_id, 'coord');
  if r.kind <> 'scoping' then raise exception '% is not an asset scoping.', r.no; end if;
  perform ots_take_files(p_id, 'scope_back', p->'files', 1, 'Excel');
  update ots_requests set done_note = nullif(btrim(p->>'note'), '') where id = p_id;
  r := ots_move(p_id, 'scope_back', 'done', nullif(btrim(p->>'note'), ''));
  perform ots_tell(r.raised_by, r.no || ' · asset scoping Excel back', r.hospital || ', ' || r.district, p_id);
  return r.no || ' sent back to ' || coalesce((select full_name from employees where id = r.raised_by), 'Sales') || '.';
end $$;
