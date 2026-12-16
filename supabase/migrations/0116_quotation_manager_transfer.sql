-- 0116 · Quotation tracker: the reporting manager transfers too (the user, 14 Dec 2026)
--
-- "Suhail accepts the tickets, so he has to transfer them, and he is on leave: give the option to Sabin, his reporting
-- manager, to transfer from Suhail to Namitha or the reverse. The same for Javid's reporting manager." Besides the person
-- it is with (0050), the reporting manager of a request's Coordinator or Purchase person transfers it to another of that
-- role, at any step. While it waits with them it lands with the new person to accept, with a bell and a mail, as 0050.
-- At another step only the name changes, so it comes back to the new person; a bell, no mail. The person it was taken
-- from is told who moved it. The time since their Accept is nobody's work on the Dashboard: they did not finish it and
-- the manager did not do it. The Timeline reads "Transferred · Suhail KS → Namitha K V", done by the manager.

-- Who it was taken from (the one who transferred it, before 0116).
alter table public.qt_events add column if not exists from_person uuid references public.employees(id);

create or replace function public.qt_transfer(p_id uuid, p_to uuid, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := current_employee_id(); r qt_requests; at_role text; want text; holder uuid; boss boolean := false;
  k text; tp qt_people; nm text; tn text; body text;
begin
  select * into r from qt_requests where id = p_id for update;
  if not found or r.done then raise exception 'This request is closed.'; end if;
  at_role := qt_role_of_step(r.step, r.kind);
  -- The person it is with, on their own step (0050).
  if at_role in ('coordinator', 'purchase') and me = (case at_role when 'coordinator' then r.coord_id else r.purchase_id end) then
    want := at_role;
  else
    -- Or the reporting manager of its Coordinator or Purchase person, at any step; the one it waits with first.
    foreach k in array array[coalesce(at_role, ''), 'coordinator', 'purchase'] loop
      if k in ('coordinator', 'purchase') and exists (
          select 1 from employees e where e.id = case k when 'coordinator' then r.coord_id else r.purchase_id end and e.reporting_manager_id = me) then
        want := k; boss := true; exit;
      end if;
    end loop;
  end if;
  if want is null then
    if at_role is null or at_role not in ('coordinator', 'purchase') then raise exception 'Only a Coordinator or Purchase step can be transferred.'; end if;
    raise exception 'Only the person it is with, or their reporting manager, can transfer it.';
  end if;
  holder := case want when 'coordinator' then r.coord_id else r.purchase_id end;
  if p_to is null or p_to = holder then raise exception 'Choose who to transfer it to.'; end if;
  select p.* into tp from qt_people p join employees e on e.id = p.employee_id where p.employee_id = p_to and e.is_active;
  if not found or tp.role <> want then
    raise exception 'Choose a % to transfer it to.', case want when 'coordinator' then 'Coordinator' else 'Purchase person' end;
  end if;
  -- Test accounts only on test requests, as Accept pending lists them.
  if qt_is_test(p_to) <> qt_is_test(coalesce(r.engineer_id, r.raised_by)) then
    raise exception 'Choose a % to transfer it to.', case want when 'coordinator' then 'Coordinator' else 'Purchase person' end;
  end if;

  -- The time since the Accept is the holder's work only when they transfer it themselves.
  insert into qt_events (request_id, by, step, action, note, to_person, from_person, process_s)
  values (r.id, me, r.step, 'transfer', nullif(btrim(coalesce(p_note, '')), ''), p_to, holder,
          case when not boss and r.accepted_at is not null then qt_secs(r.accepted_at, now()) end);
  -- Waiting with them: the new person accepts it. At another step: only the name, so it comes back to the new person.
  update qt_requests set
    coord_id = case when want = 'coordinator' then p_to else coord_id end,
    purchase_id = case when want = 'purchase' then p_to else purchase_id end,
    accepted_by = case when want = at_role then null else accepted_by end,
    accepted_at = case when want = at_role then null else accepted_at end,
    transferred_from = case when want = at_role then holder else transferred_from end
  where id = r.id;

  select full_name into nm from employees where id = me;
  select full_name into tn from employees where id = p_to;
  body := r.no || ' · ' || r.spare || ' × ' || r.qty || coalesce(' · ' || r.hospital, '');
  perform qt_tell(p_to, 'Transferred to you by ' || coalesce(split_part(nm, ' ', 1), ''), body, r.id);
  -- The person it was taken from hears who moved it, and to whom.
  if boss then perform qt_tell(holder, coalesce(split_part(nm, ' ', 1), '') || ' transferred ' || r.no || ' to ' || coalesce(split_part(tn, ' ', 1), ''), body, r.id); end if;
  return jsonb_build_object('no', r.no, 'to', tn);
end $$;
revoke all on function public.qt_transfer(uuid, uuid, text) from public, anon;
grant execute on function public.qt_transfer(uuid, uuid, text) to authenticated;

-- The bell and mail for a transfer that is not waiting with the new person.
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
    -- A transfer of a request that waits with somebody else (a reporting manager moving it ahead, 0116): a bell, no mail.
    if k = 'transfer' and qt_role_of_step(new.step, r.kind) is distinct from (select p.role from qt_people p where p.employee_id = new.to_person) then
      return new;
    end if;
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

-- The Transfer button needs each person's reporting manager.
CREATE OR REPLACE FUNCTION public.qt_people_list()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', p.employee_id, 'name', e.full_name, 'ecode', e.ecode, 'role', p.role,
           'lead', p.is_lead, 'team_lead_id', p.team_lead_id, 'team_lead_name', t.full_name, 'team_lead_ecode', t.ecode,
           'active', e.is_active, 'designation', e.designation, 'observes', p.observes,
           'manager_id', e.reporting_manager_id)
           order by p.role, e.full_name), '[]'::jsonb)
  from qt_people p join employees e on e.id = p.employee_id left join employees t on t.id = p.team_lead_id
  where qt_me() is not null or coalesce(public.is_sw_admin(), false)
$function$;

-- The Timeline: who it was taken from.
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
                 'to_name', tn.full_name, 'from_name', fp.full_name) order by v.at, v.id)
               from qt_events v left join employees b on b.id = v.by left join qt_people q on q.employee_id = v.by
               left join employees tn on tn.id = v.to_person
               left join employees fp on fp.id = v.from_person where v.request_id = r.id), '[]'::jsonb));
end $function$;
