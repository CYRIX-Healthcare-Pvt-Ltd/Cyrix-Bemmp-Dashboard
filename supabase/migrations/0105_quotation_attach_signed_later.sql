-- =====================================================================
-- BEMMP · 0105 · The engineer attaches the signed quotation at any step until the request closes (the user, 2 Dec:
-- QR-242 was approved with no copy; "should give option to upload quote before ticket closure").
-- The engineer (or their Team Lead) of a request with a quotation adds signed copies; the first becomes quote_signed
-- when none was there; the history says so.
-- =====================================================================
create or replace function public.qt_attach_signed(p_id uuid, p_files jsonb, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r qt_requests; first_path text; me uuid := current_employee_id();
begin
  select * into r from qt_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if me is distinct from r.engineer_id and me is distinct from r.team_lead_id and not coalesce(is_sw_admin(), false) then
    raise exception 'Only the engineer of % can attach the signed quotation.', r.no;
  end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if r.quote_file is null or r.quote_ok is not true then raise exception '% has no approved quotation yet.', r.no; end if;
  if jsonb_array_length(coalesce(p_files, '[]'::jsonb)) = 0 then raise exception 'Attach the signed quotation.'; end if;
  first_path := qt_add_files(p_id, 'signed', p_files);
  update qt_requests set quote_signed = coalesce(quote_signed, first_path) where id = p_id;
  insert into qt_events (request_id, by, step, action, note) values (p_id, me, r.step, 'signed', nullif(btrim(p_note), ''));
end $$;
revoke all on function public.qt_attach_signed(uuid, jsonb, text) from public, anon;
grant execute on function public.qt_attach_signed(uuid, jsonb, text) to authenticated;
