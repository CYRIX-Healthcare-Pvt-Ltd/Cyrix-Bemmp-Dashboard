-- =====================================================================
-- BEMMP · 0112 · OTS (One Time Service), a BEMMP sub-module for the service-sales team (the user, 10 Dec 2026)
--
-- A Sales engineer raises an OTS for a hospital: Service (repair), Installation, Inspection (before taking a CAMC)
-- or Asset scoping. The Service coordinator assigns a Team Lead, who assigns one of his engineers. The engineer
-- works it: Pending (PO pending / WIP / Customer approval pending / Spare required), Hold, or Completed with the
-- service report; the Sales coordinator then marks it billed with the value without tax ("Billed N" keeps it open).
-- Inspection ends with the engineer's Excel; Asset scoping is the Sales engineer's Excel and the Service
-- coordinator's Excel back. Every step waits for an Accept, as the Quotation tracker does, so who accepted late shows.
--
-- People: qt_people gains 'sales_engineer' and 'sales_coordinator' (SW Admin → BEMMP → Quotation tracker: Coordinator
-- is Service or Sales, the user: "sales coord need to only in this flow, serv coord our normal quot flow"). The
-- Service coordinator, Team Lead and Engineer are the tracker's own coordinator, team_lead and engineer.
-- Test logins (E6666–E9999) only for now; each may act as any OTS role (ots_test_as) so one login walks the flow.
-- Spare required → a Quotation tracker request (QR-OTS-01, quotation Yes/No by the Sales coordinator) comes next.
-- =====================================================================

-- ---------------------------------------------------------------- people
alter table public.qt_people drop constraint if exists qt_people_role_check;
alter table public.qt_people add constraint qt_people_role_check
  check (role in ('engineer', 'team_lead', 'coordinator', 'purchase', 'pv', 'observer', 'maker', 'sales_engineer', 'sales_coordinator'));

-- The live qt_save_person (0061) with the two OTS roles allowed.
create or replace function public.qt_save_person(p jsonb)
returns void language plpgsql security definer set search_path = public as $function$
declare who uuid; tl uuid; obs text := nullif(p->>'observes', '');
begin
  if not coalesce(public.is_sw_admin(), false) then
    if coalesce(qt_role(), '') <> 'team_lead' or coalesce(p->>'role', '') <> 'engineer' then
      raise exception 'Only SW Admin can change people.';
    end if;
    if not exists (select 1 from employees x where upper(x.ecode) = upper(btrim(p->>'ecode')) and x.is_active
                   and x.reporting_manager_id = current_employee_id()) then
      raise exception 'Only your own reportees can be added.';
    end if;
    if exists (select 1 from qt_people q join employees x on x.id = q.employee_id where upper(x.ecode) = upper(btrim(p->>'ecode'))) then
      raise exception '% is already in the tracker.', upper(btrim(p->>'ecode'));
    end if;
    p := p || jsonb_build_object('team_lead_ecode', (select ecode from employees where id = current_employee_id()), 'lead', false, 'observes', null);
  end if;
  select id into who from employees where upper(ecode) = upper(btrim(p->>'ecode')) and is_active;
  if who is null then raise exception 'No active employee %.', p->>'ecode'; end if;
  if coalesce(p->>'role', '') not in ('engineer', 'team_lead', 'coordinator', 'purchase', 'pv', 'observer', 'maker', 'sales_engineer', 'sales_coordinator') then
    raise exception 'Choose the role.';
  end if;
  if p->>'role' = 'engineer' then
    if nullif(btrim(coalesce(p->>'team_lead_ecode', '')), '') is not null then
      select id into tl from employees where upper(ecode) = upper(btrim(p->>'team_lead_ecode'));
    else
      select e.reporting_manager_id into tl from employees e where e.id = who;
    end if;
    if tl is null or not exists (select 1 from qt_people where employee_id = tl and role = 'team_lead') then raise exception 'Choose the Team Lead.'; end if;
  end if;
  if p->>'role' <> 'observer' then obs := null; end if;
  if obs is not null and obs not in ('engineer', 'team_lead', 'coordinator', 'purchase', 'pv') then raise exception 'Choose the team observed.'; end if;
  insert into qt_people (employee_id, role, is_lead, team_lead_id, added_by, observes)
  values (who, p->>'role', coalesce((p->>'lead')::boolean, false), tl, current_employee_id(), obs)
  on conflict (employee_id) do update set role = excluded.role, is_lead = excluded.is_lead, team_lead_id = excluded.team_lead_id, observes = excluded.observes;
end $function$;

-- The live qt_people_bemmp (0048): a Sales engineer or Sales coordinator gets nothing yet — BEMMP and the
-- "New in BEMMP: OTS" notice come when OTS goes out to them, not while it is with the test logins.
create or replace function public.qt_people_bemmp()
returns trigger language plpgsql security definer set search_path = public as $function$
declare added int;
begin
  if new.role in ('sales_engineer', 'sales_coordinator') then return null; end if;
  insert into employee_modules (employee_id, module_code) values (new.employee_id, 'bemmp') on conflict do nothing;
  get diagnostics added = row_count;
  if added > 0 and not (select upper(ecode) in ('E6666', 'E7777', 'E8888', 'E9999') or full_name ilike '%- test%' from employees where id = new.employee_id) then
    perform push_queue_module(new.employee_id,
      'New in BEMMP: Quotation tracker',
      'Quotation tracker is now assigned to you in BEMMP. Open it from the Cyrix portal.',
      '/bemmp/',
      'bemmp:' || new.employee_id || ':qt',
      null);
  end if;
  return null;
exception when others then
  return null;  -- never block saving a person
end $function$;

-- ---------------------------------------------------------------- tables
create table if not exists public.ots_requests (
  id              uuid primary key default gen_random_uuid(),
  no              text not null unique,                      -- OTS-01; a test login's TEST-OTS-01
  kind            text not null check (kind in ('service', 'installation', 'inspection', 'scoping')),
  step            text not null check (step in ('coord', 'tl', 'eng', 'bill', 'billed', 'done', 'cancelled')),
  step_since      timestamptz not null default now(),
  accepted_by     uuid references public.employees (id),
  accepted_at     timestamptz,
  done            boolean not null default false,
  closed_at       timestamptz,
  created_at      timestamptz not null default now(),
  test            boolean not null default false,            -- raised by a test login: seen by test logins only
  client_token    text unique,
  raised_by       uuid not null references public.employees (id),   -- the Sales engineer
  coord_id        uuid references public.employees (id),           -- the Service coordinator who accepted
  team_lead_id    uuid references public.employees (id),
  engineer_id     uuid references public.employees (id),
  sales_coord_id  uuid references public.employees (id),
  -- where and who
  hospital        text not null,
  district        text not null,
  contact_name    text not null,
  contact_phone   text not null,
  order_received  boolean not null,
  order_note      text,
  -- what (Service and Installation)
  equipment       text, make text, model text, serial text,
  complaint       text,
  remarks         text,
  -- the engineer's work
  work_status     text check (work_status in ('pending', 'hold', 'completed')),
  work_sub        text check (work_sub in ('po_pending', 'wip', 'customer_approval', 'spare_required')),
  work_note       text,
  work_at         timestamptz,
  done_note       text,
  -- billing
  billed          boolean,
  bill_value      numeric check (bill_value is null or bill_value > 0),
  bill_note       text,
  billed_at       timestamptz,
  cancel_note     text
);
create index if not exists ots_requests_open on public.ots_requests (step) where not done;
create index if not exists ots_requests_raised on public.ots_requests (raised_by);
create index if not exists ots_requests_tl on public.ots_requests (team_lead_id);
create index if not exists ots_requests_eng on public.ots_requests (engineer_id);
alter table public.ots_requests enable row level security;

create table if not exists public.ots_events (
  id          bigint generated always as identity primary key,
  request_id  uuid not null references public.ots_requests (id) on delete cascade,
  at          timestamptz not null default now(),
  by          uuid references public.employees (id),
  step        text not null,          -- the step it happened at
  action      text not null,          -- raise, accept, to_tl, to_eng, status, complete, scope_back, bill, not_billed, cancel
  to_step     text,
  note        text,
  accept_s    int,                    -- waiting before the Accept
  process_s   int                     -- from the Accept to this action
);
create index if not exists ots_events_request on public.ots_events (request_id, at);
alter table public.ots_events enable row level security;

create table if not exists public.ots_files (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.ots_requests (id) on delete cascade,
  kind        text not null check (kind in ('scope', 'scope_back', 'inspection', 'report')),
  path        text not null unique,   -- ots-files/<request id>/<file>
  name        text not null,
  size        bigint,
  by          uuid references public.employees (id),
  at          timestamptz not null default now()
);
create index if not exists ots_files_request on public.ots_files (request_id);
alter table public.ots_files enable row level security;

-- A test login acts as any OTS role (the switch at the top of OTS); everybody else is their tracker role.
create table if not exists public.ots_test_as (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  role        text not null check (role in ('sales_engineer', 'coordinator', 'team_lead', 'engineer', 'sales_coordinator'))
);
alter table public.ots_test_as enable row level security;

-- The live qt_remove_person (0015): nor while the person holds an open OTS.
create or replace function public.qt_remove_person(p_employee uuid)
returns void language plpgsql security definer set search_path = public as $function$
begin
  if not coalesce(public.is_sw_admin(), false) then raise exception 'Only SW Admin can change people.'; end if;
  if exists (select 1 from qt_requests where not done and (engineer_id = p_employee or team_lead_id = p_employee or
       (accepted_by = p_employee))) then
    raise exception 'This person still has open requests. Move them first.';
  end if;
  if exists (select 1 from ots_requests where not done and (engineer_id = p_employee or team_lead_id = p_employee or accepted_by = p_employee)) then
    raise exception 'This person still has open OTS. Close them first.';
  end if;
  delete from qt_people where employee_id = p_employee;
end $function$;

-- ---------------------------------------------------------------- who
create or replace function public.ots_is_test(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select upper(ecode) in ('E6666', 'E7777', 'E8888', 'E9999') from employees where id = p_emp), false)
$$;

/** Who sees OTS now: the test logins and SW Admin (the user's rule: test logins first). */
create or replace function public.ots_open() returns boolean
language sql stable security definer set search_path = public as $$
  select current_employee_id() is not null and (ots_is_test(current_employee_id()) or coalesce(public.is_sw_admin(), false))
$$;

/** The OTS role: a test login's chosen one, else the tracker role (a test login: Sales engineer), else 'viewer' for SW Admin and BEMMP admins. */
create or replace function public.ots_role() returns text
language sql stable security definer set search_path = public as $$
  select case when not ots_open() then null else coalesce(
    (select t.role from ots_test_as t where t.employee_id = current_employee_id() and ots_is_test(t.employee_id)),
    (select p.role from qt_people p where p.employee_id = current_employee_id()
       and p.role in ('sales_engineer', 'coordinator', 'team_lead', 'engineer', 'sales_coordinator')),
    case when ots_is_test(current_employee_id()) then 'sales_engineer' end,   -- a test login with no OTS role starts as one
    case when coalesce(public.is_sw_admin(), false) or coalesce((select role::text = 'admin' from profile where id = auth.uid()), false) then 'viewer' end) end
$$;

create or replace function public.ots_me() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when ots_role() is null then null else jsonb_build_object(
    'id', current_employee_id(),
    'name', (select full_name from employees where id = current_employee_id()),
    'code', (select ecode from employees where id = current_employee_id()),
    'role', ots_role(),
    'test', ots_is_test(current_employee_id())) end
$$;

create or replace function public.ots_set_test_role(p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not ots_is_test(current_employee_id()) then raise exception 'Only a test login can switch roles.'; end if;
  if p_role not in ('sales_engineer', 'coordinator', 'team_lead', 'engineer', 'sales_coordinator') then raise exception 'Choose the role.'; end if;
  insert into ots_test_as (employee_id, role) values (current_employee_id(), p_role)
  on conflict (employee_id) do update set role = excluded.role;
end $$;

/** Can I see this OTS: test logins see test OTS, everybody else real ones; coordinators of both kinds see all. */
create or replace function public.ots_sees(r public.ots_requests) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare me uuid := current_employee_id(); ro text := ots_role();
begin
  if me is null or ro is null then return false; end if;
  if ro = 'viewer' then return true; end if;
  if r.test <> ots_is_test(me) then return false; end if;
  if me in (r.raised_by, r.coord_id, r.team_lead_id, r.engineer_id, r.sales_coord_id) then return true; end if;
  return ro in ('coordinator', 'sales_coordinator');
end $$;

/** The role a step waits with. */
create or replace function public.ots_role_of_step(p_step text) returns text
language sql immutable as $$
  select case p_step when 'coord' then 'coordinator' when 'tl' then 'team_lead' when 'eng' then 'engineer' when 'bill' then 'sales_coordinator' end
$$;

/** Is it mine to act on now. */
create or replace function public.ots_mine(r public.ots_requests) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare me uuid := current_employee_id(); ro text := ots_role();
begin
  if r.done or me is null or ro is distinct from ots_role_of_step(r.step) or r.test <> ots_is_test(me) then return false; end if;
  return case r.step
    when 'coord' then r.accepted_by is null or r.coord_id = me
    when 'tl' then r.team_lead_id = me
    when 'eng' then r.engineer_id = me
    when 'bill' then r.accepted_by is null or r.sales_coord_id = me
    else false end;
end $$;

-- ---------------------------------------------------------------- messages
create or replace function public.ots_tell(p_to uuid, p_title text, p_body text, p_req uuid) returns void
language plpgsql security definer set search_path = public as $$
declare mid uuid;
begin
  if p_to is null or p_to = current_employee_id() then return; end if;
  insert into push_messages (kind, title, body, url, target, sent_by)
  values ('bemmp', left(p_title, 80), left(coalesce(p_body, ''), 400), '/bemmp/?open=ots&ots=' || p_req,
          jsonb_build_object('kind', 'bemmp', 'ots', p_req), current_employee_id())
  returning id into mid;
  insert into push_inbox (message_id, employee_id) values (mid, p_to);
end $$;

/** Everybody of a role (a pool step nobody has accepted yet): test logins for a test OTS. */
create or replace function public.ots_tell_role(p_role text, p_test boolean, p_title text, p_body text, p_req uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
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
end $$;

-- ---------------------------------------------------------------- numbers
create or replace function public.ots_next_no(p_test boolean) returns text
language plpgsql security definer set search_path = public as $$
declare pre text := case when p_test then 'TEST-OTS' else 'OTS' end; n int;
begin
  perform pg_advisory_xact_lock(hashtext('ots_no_' || pre));
  select coalesce(max(substring(no from '^' || pre || '-(\d+)$')::int), 0) + 1 into n
    from ots_requests where no ~ ('^' || pre || '-\d+$');
  return pre || '-' || case when n < 10 then '0' || n::text else n::text end;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function public.ots_need(p_value text, p_what text) returns text
language plpgsql immutable as $$
begin
  if nullif(btrim(coalesce(p_value, '')), '') is null then raise exception 'Write the %.', p_what; end if;
  return btrim(p_value);
end $$;

/** Files sent with an action: each in ots-files under the OTS's own folder, at least p_min of them. */
create or replace function public.ots_take_files(p_req uuid, p_kind text, p_files jsonb, p_min int, p_what text) returns int
language plpgsql security definer set search_path = public as $$
declare f jsonb; n int := 0;
begin
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    if coalesce(f->>'path', '') !~ ('^' || p_req::text || '/[^/]+$') then raise exception 'That file is not this OTS''s.'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'ots-files' and o.name = f->>'path') then
      raise exception 'A file did not finish uploading. Add it again.';
    end if;
    insert into ots_files (request_id, kind, path, name, size, by)
    values (p_req, p_kind, f->>'path', left(coalesce(nullif(btrim(f->>'name'), ''), 'file'), 200), nullif(f->>'size', '')::bigint, current_employee_id())
    on conflict (path) do nothing;
    n := n + 1;
  end loop;
  if n < p_min then raise exception 'Add the %.', p_what; end if;
  return n;
end $$;

/** Move an OTS on: the event (with its waiting and working time), the new step, unaccepted. */
create or replace function public.ots_move(p_id uuid, p_action text, p_to text, p_note text) returns public.ots_requests
language plpgsql security definer set search_path = public as $$
declare r ots_requests;
begin
  select * into r from ots_requests where id = p_id for update;
  insert into ots_events (request_id, by, step, action, to_step, note, process_s)
  values (p_id, current_employee_id(), r.step, p_action, p_to, p_note,
          case when r.accepted_at is not null then extract(epoch from now() - r.accepted_at)::int end);
  if p_to is not null and p_to <> r.step then
    update ots_requests set step = p_to, step_since = now(), accepted_by = null, accepted_at = null,
      done = p_to in ('billed', 'done', 'cancelled'), closed_at = case when p_to in ('billed', 'done', 'cancelled') then now() end
    where id = p_id returning * into r;
  end if;
  return r;
end $$;

/** The OTS, locked, if it waits with me at that step (accepted). */
create or replace function public.ots_held(p_id uuid, p_step text) returns public.ots_requests
language plpgsql security definer set search_path = public as $$
declare r ots_requests;
begin
  select * into r from ots_requests where id = p_id for update;
  if not found or not ots_sees(r) then raise exception 'No such OTS.'; end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if r.step <> p_step or not ots_mine(r) then raise exception '% is not with you now.', r.no; end if;
  if r.accepted_at is null then raise exception 'Accept % first.', r.no; end if;
  return r;
end $$;

-- ---------------------------------------------------------------- raise
create or replace function public.ots_raise(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := current_employee_id(); k text := p->>'kind'; t boolean; r ots_requests; nid uuid := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid());
  ph text := regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g');
begin
  if ots_role() is distinct from 'sales_engineer' then raise exception 'Only a Sales engineer raises an OTS.'; end if;
  if nullif(p->>'client_token', '') is not null then
    select * into r from ots_requests where client_token = p->>'client_token';
    if found then return jsonb_build_object('id', r.id, 'no', r.no); end if;
  end if;
  if k is null or k not in ('service', 'installation', 'inspection', 'scoping') then raise exception 'Choose the type of service.'; end if;
  perform ots_need(p->>'hospital', 'hospital');
  perform ots_need(p->>'district', 'district');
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
  insert into ots_requests (id, no, kind, step, test, client_token, raised_by, hospital, district, contact_name, contact_phone,
    order_received, order_note, equipment, make, model, serial, complaint, remarks)
  values (nid, ots_next_no(t), k, 'coord', t, nullif(p->>'client_token', ''), me, btrim(p->>'hospital'), btrim(p->>'district'),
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
    initcap(case k when 'scoping' then 'asset scoping' else k end) || ' · ' || r.hospital || ', ' || r.district, r.id);
  return jsonb_build_object('id', r.id, 'no', r.no);
end $$;

-- ---------------------------------------------------------------- accept
create or replace function public.ots_accept(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := current_employee_id(); r ots_requests;
begin
  select * into r from ots_requests where id = p_id for update;
  if not found or not ots_sees(r) then raise exception 'No such OTS.'; end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if r.accepted_at is not null then
    if r.accepted_by = me then return r.no || ' is already accepted.'; end if;
    raise exception '% was accepted by %.', r.no, (select full_name from employees where id = r.accepted_by);
  end if;
  if not ots_mine(r) then raise exception '% is not yours to accept.', r.no; end if;
  update ots_requests set accepted_by = me, accepted_at = now(),
    coord_id = case when step = 'coord' then me else coord_id end,
    sales_coord_id = case when step = 'bill' then me else sales_coord_id end
  where id = p_id;
  insert into ots_events (request_id, by, step, action, accept_s)
  values (p_id, me, r.step, 'accept', extract(epoch from now() - r.step_since)::int);
  return r.no || ' accepted.';
end $$;

-- ---------------------------------------------------------------- Service coordinator
/** The people a step can go to: Team Leads (for the Service coordinator) or the Team Lead's own engineers. */
create or replace function public.ots_pick_list(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := current_employee_id(); r ots_requests;
begin
  select * into r from ots_requests where id = p_id;
  if not found or not ots_sees(r) then return '[]'::jsonb; end if;
  if r.test then
    return (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'code', e.ecode) order by e.ecode), '[]'::jsonb)
              from employees e where ots_is_test(e.id));
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'code', e.ecode) order by e.full_name), '[]'::jsonb)
            from qt_people p join employees e on e.id = p.employee_id
           where e.is_active and ((r.step = 'coord' and p.role = 'team_lead')
                               or (r.step = 'tl' and p.role = 'engineer' and p.team_lead_id = me)));
end $$;

create or replace function public.ots_to_tl(p_id uuid, p_tl uuid) returns text
language plpgsql security definer set search_path = public as $$
declare r ots_requests;
begin
  r := ots_held(p_id, 'coord');
  if r.kind = 'scoping' then raise exception 'Asset scoping goes back to the Sales engineer with the Excel.'; end if;
  if p_tl is null or not exists (select 1 from jsonb_array_elements(ots_pick_list(p_id)) x where (x->>'id')::uuid = p_tl) then
    raise exception 'Choose the Team Lead.';
  end if;
  r := ots_move(p_id, 'to_tl', 'tl', (select full_name from employees where id = p_tl));
  update ots_requests set team_lead_id = p_tl where id = p_id;
  perform ots_tell(p_tl, r.no || ' · OTS to assign', initcap(r.kind) || ' · ' || r.hospital || ', ' || r.district, p_id);
  return r.no || ' sent to ' || (select full_name from employees where id = p_tl) || '.';
end $$;

/** Asset scoping: the Excel back to the Sales engineer, and it is done. */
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
  return r.no || ' sent back to the Sales engineer.';
end $$;

create or replace function public.ots_cancel(p_id uuid, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := current_employee_id(); r ots_requests; n text := ots_need(p_note, 'reason');
begin
  select * into r from ots_requests where id = p_id for update;
  if not found or not ots_sees(r) then raise exception 'No such OTS.'; end if;
  if r.done then raise exception '% is closed.', r.no; end if;
  if not ((r.raised_by = me and r.step = 'coord' and r.accepted_at is null and ots_role() = 'sales_engineer')
          or (r.step = 'coord' and r.coord_id = me and r.accepted_at is not null and ots_role() = 'coordinator')) then
    raise exception '% cannot be cancelled now.', r.no;
  end if;
  update ots_requests set cancel_note = n where id = p_id;
  r := ots_move(p_id, 'cancel', 'cancelled', n);
  if r.raised_by <> me then perform ots_tell(r.raised_by, r.no || ' · cancelled', n, p_id); end if;
  return r.no || ' cancelled.';
end $$;

-- ---------------------------------------------------------------- Team Lead
create or replace function public.ots_to_eng(p_id uuid, p_eng uuid) returns text
language plpgsql security definer set search_path = public as $$
declare r ots_requests;
begin
  r := ots_held(p_id, 'tl');
  if p_eng is null or not exists (select 1 from jsonb_array_elements(ots_pick_list(p_id)) x where (x->>'id')::uuid = p_eng) then
    raise exception 'Choose the engineer.';
  end if;
  r := ots_move(p_id, 'to_eng', 'eng', (select full_name from employees where id = p_eng));
  update ots_requests set engineer_id = p_eng where id = p_id;
  perform ots_tell(p_eng, r.no || ' · OTS assigned to you', initcap(r.kind) || ' · ' || r.hospital || ', ' || r.district, p_id);
  return r.no || ' assigned to ' || (select full_name from employees where id = p_eng) || '.';
end $$;

-- ---------------------------------------------------------------- Engineer
/** Pending (with what it waits for) or Hold (with why); it stays with the engineer. */
create or replace function public.ots_work(p_id uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r ots_requests; st text := p->>'status'; sb text := nullif(p->>'sub', ''); n text := nullif(btrim(coalesce(p->>'note', '')), '');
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
  update ots_requests set work_status = st, work_sub = sb, work_note = n, work_at = now() where id = p_id;
  perform ots_move(p_id, 'status', null,
    concat_ws(' · ', case st when 'hold' then 'Hold' else 'Pending' end,
      case sb when 'po_pending' then 'PO pending' when 'wip' then 'WIP' when 'customer_approval' then 'Customer approval pending' when 'spare_required' then 'Spare required' end, n));
  return r.no || case st when 'hold' then ' on hold.' else ' updated.' end;
end $$;

/** Completed: Service and Installation with the service report go to the Sales coordinator; Inspection's Excel ends it. */
create or replace function public.ots_complete(p_id uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r ots_requests; n text := nullif(btrim(coalesce(p->>'note', '')), '');
begin
  r := ots_held(p_id, 'eng');
  if r.kind = 'inspection' then
    perform ots_take_files(p_id, 'inspection', p->'files', 1, 'inspection Excel');
    update ots_requests set work_status = 'completed', work_sub = null, work_at = now(), done_note = n where id = p_id;
    r := ots_move(p_id, 'complete', 'done', n);
    perform ots_tell(r.raised_by, r.no || ' · inspection done', r.hospital || ', ' || r.district, p_id);
    perform ots_tell_role('sales_coordinator', r.test, r.no || ' · inspection done', r.hospital || ', ' || r.district, p_id);
    return r.no || ' done. The Excel went to Sales.';
  end if;
  perform ots_take_files(p_id, 'report', p->'files', 1, 'service report');
  update ots_requests set work_status = 'completed', work_sub = null, work_at = now(), done_note = n where id = p_id;
  r := ots_move(p_id, 'complete', 'bill', n);
  perform ots_tell_role('sales_coordinator', r.test, r.no || ' · completed, to bill', r.hospital || ', ' || r.district, p_id);
  perform ots_tell(r.raised_by, r.no || ' · completed', r.hospital || ', ' || r.district, p_id);
  return r.no || ' completed. Sent to the Sales coordinator.';
end $$;

-- ---------------------------------------------------------------- Sales coordinator
/** Billed: the value without tax, and it closes. Not billed: why, and it stays open with the Sales coordinator. */
create or replace function public.ots_bill(p_id uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r ots_requests; v numeric;
begin
  r := ots_held(p_id, 'bill');
  if p->'billed' is null or jsonb_typeof(p->'billed') <> 'boolean' then raise exception 'Choose billed.'; end if;
  if (p->>'billed')::boolean then
    v := nullif(regexp_replace(coalesce(p->>'value', ''), '[^0-9.]', '', 'g'), '')::numeric;
    if v is null or v <= 0 then raise exception 'Write the billing value without tax.'; end if;
    update ots_requests set billed = true, bill_value = v, bill_note = nullif(btrim(coalesce(p->>'note', '')), ''), billed_at = now() where id = p_id;
    r := ots_move(p_id, 'bill', 'billed', '₹' || to_char(v, 'FM99,99,99,99,990.00') || ' without tax');
    perform ots_tell(r.raised_by, r.no || ' · billed', r.hospital || ', ' || r.district, p_id);
    return r.no || ' billed and closed.';
  end if;
  update ots_requests set billed = false, bill_value = null, bill_note = ots_need(p->>'note', 'reason it is not billed') where id = p_id;
  perform ots_move(p_id, 'not_billed', null, btrim(p->>'note'));
  return r.no || ' kept open: not billed.';
end $$;

-- ---------------------------------------------------------------- read
create or replace function public.ots_row(r public.ots_requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(r) - 'client_token' || jsonb_build_object(
    'mine', ots_mine(r),
    'raised_name', (select full_name from employees where id = r.raised_by),
    'raised_code', (select ecode from employees where id = r.raised_by),
    'coord_name', (select full_name from employees where id = r.coord_id),
    'tl_name', (select full_name from employees where id = r.team_lead_id),
    'eng_name', (select full_name from employees where id = r.engineer_id),
    'sales_coord_name', (select full_name from employees where id = r.sales_coord_id),
    'accepted_name', (select full_name from employees where id = r.accepted_by),
    'files', (select count(*) from ots_files f where f.request_id = r.id))
$$;

create or replace function public.ots_list(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(ots_row(r) order by r.created_at desc), '[]'::jsonb)
    from ots_requests r
   where ots_sees(r)
     and (not r.done or ((p_from is null or r.created_at >= p_from) and (p_to is null or r.created_at < p_to + 1)))
$$;

create or replace function public.ots_one(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select ots_row(r) || jsonb_build_object(
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'at', v.at, 'step', v.step, 'action', v.action, 'to_step', v.to_step,
                 'note', v.note, 'accept_s', v.accept_s, 'process_s', v.process_s, 'by_name', e.full_name, 'by_code', e.ecode) order by v.at, v.id), '[]'::jsonb)
                 from ots_events v left join employees e on e.id = v.by where v.request_id = r.id),
    'file_list', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'path', f.path, 'name', f.name, 'size', f.size, 'at', f.at,
                 'by_name', e.full_name) order by f.at), '[]'::jsonb)
                 from ots_files f left join employees e on e.id = f.by where f.request_id = r.id))
    from ots_requests r where r.id = p_id and ots_sees(r)
$$;

-- ---------------------------------------------------------------- files
insert into storage.buckets (id, name, public, file_size_limit)
values ('ots-files', 'ots-files', false, 10485760)
on conflict (id) do nothing;

/** A file under an OTS's folder: anybody with an OTS role adds; whoever sees the OTS reads (the uploader always). */
create or replace function public.ots_file_ok(p_name text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare f text := (storage.foldername(p_name))[1]; r ots_requests;
begin
  if ots_role() is null or f is null or f !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  select * into r from ots_requests where id = f::uuid;
  if not found then return p_write; end if;        -- a new OTS's files go up before it is raised
  return ots_sees(r) and (not p_write or not r.done);
end $$;
drop policy if exists ots_files_insert on storage.objects;
create policy ots_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ots-files' and public.ots_file_ok(name, true));
drop policy if exists ots_files_read on storage.objects;
create policy ots_files_read on storage.objects for select to authenticated
  using (bucket_id = 'ots-files' and (owner = auth.uid() or public.ots_file_ok(name, false)));

-- Steps reach phones the moment they are saved, as the tracker's do (0049).
drop trigger if exists ots_events_push_now on public.ots_events;
create trigger ots_events_push_now after insert on public.ots_events
  for each statement execute function public.push_queued_now();

-- ---------------------------------------------------------------- grants
revoke all on function public.ots_is_test(uuid), public.ots_open(), public.ots_role(), public.ots_me(), public.ots_set_test_role(text),
  public.ots_sees(public.ots_requests), public.ots_role_of_step(text), public.ots_mine(public.ots_requests),
  public.ots_tell(uuid, text, text, uuid), public.ots_tell_role(text, boolean, text, text, uuid), public.ots_next_no(boolean),
  public.ots_need(text, text), public.ots_take_files(uuid, text, jsonb, int, text), public.ots_move(uuid, text, text, text),
  public.ots_held(uuid, text), public.ots_raise(jsonb), public.ots_accept(uuid), public.ots_pick_list(uuid), public.ots_to_tl(uuid, uuid),
  public.ots_scope_back(uuid, jsonb), public.ots_cancel(uuid, text), public.ots_to_eng(uuid, uuid), public.ots_work(uuid, jsonb),
  public.ots_complete(uuid, jsonb), public.ots_bill(uuid, jsonb), public.ots_row(public.ots_requests), public.ots_list(date, date),
  public.ots_one(uuid), public.ots_file_ok(text, boolean) from public, anon, authenticated;
grant execute on function public.ots_me(), public.ots_set_test_role(text), public.ots_raise(jsonb), public.ots_accept(uuid),
  public.ots_pick_list(uuid), public.ots_to_tl(uuid, uuid), public.ots_scope_back(uuid, jsonb), public.ots_cancel(uuid, text),
  public.ots_to_eng(uuid, uuid), public.ots_work(uuid, jsonb), public.ots_complete(uuid, jsonb), public.ots_bill(uuid, jsonb),
  public.ots_list(date, date), public.ots_one(uuid), public.ots_file_ok(text, boolean) to authenticated;
