-- =====================================================================
-- BEMMP · 0108 · Medtronic Daily tracker (the user, 8 Dec 2026)
--
-- The Google Apps Script "Metronics" call log, moved into Medtronic as its second sub-module
-- (Ticket tracker = the TM tickets, Daily tracker = this). The form's rules are the old page's,
-- run as they were; a row keeps the old sheet's headings as its keys, so the 2,840 sheet rows
-- come across unchanged later (source 'sheet').
--
-- Shown to E9999, E8888 and E6666 only until it goes out. Test rows are removed before the
-- sheet's rows are brought in, and the MTR numbers then carry on after the sheet's last one.
-- =====================================================================

create sequence if not exists public.mt_log_ticket_seq;

create table if not exists public.mt_log (
  id            bigint generated always as identity primary key,
  ticket_no     text not null unique,
  employee_id   uuid references public.employees (id),
  ecode         text not null,
  data          jsonb not null,
  submitted_at  timestamptz not null default now(),
  edited_at     timestamptz not null default now(),
  source        text not null default 'app' check (source in ('app', 'sheet'))
);
create index if not exists mt_log_emp on public.mt_log (employee_id, id);
create index if not exists mt_log_ecode on public.mt_log (upper(ecode));

alter table public.mt_log enable row level security;
-- No row rules: everything goes through the functions below.

create or replace function public.mt_log_open() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees where id = current_employee_id() and upper(ecode) in ('E9999', 'E8888', 'E6666'));
$$;

-- The sheet's own date-time writing: dd-mm-yyyy HH:mm:ss, India time.
create or replace function public.mt_log_stamp(t timestamptz) returns text
language sql immutable set search_path = public as $$
  select to_char(t at time zone 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI:SS');
$$;

-- My rows, as the old getMyMetronicsData gave them: the sheet headings plus _rowIndex.
create or replace function public.mt_log_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not mt_log_open() then '[]'::jsonb else coalesce((
    select jsonb_agg(l.data || jsonb_build_object('_rowIndex', l.id) order by l.id)
    from mt_log l
    where l.employee_id = current_employee_id()
       or upper(l.ecode) = (select upper(ecode) from employees where id = current_employee_id())
  ), '[]'::jsonb) end;
$$;

-- One entry, new (p_id null) or my own edited. The ticket number, ECODE, name and the two
-- dates are the server's, as in the script.
create or replace function public.mt_log_save(p_id bigint, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_employee_id();
  e record;
  old mt_log;
  tkt text;
  d jsonb;
begin
  if not mt_log_open() then raise exception 'The Daily tracker is not open for you'; end if;
  select id, upper(ecode) as ecode, full_name into e from employees where id = me;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'Nothing to save'; end if;
  d := p_data - '_rowIndex' - 'Internal Ticket Number' - 'ECODE' - 'Engineer Name' - 'Submission Date' - 'Last Edit Date';

  if p_id is null then
    tkt := 'MTR-' || nextval('mt_log_ticket_seq');
    insert into mt_log (ticket_no, employee_id, ecode, data)
    values (tkt, me, e.ecode, d || jsonb_build_object(
      'Internal Ticket Number', tkt, 'ECODE', e.ecode, 'Engineer Name', e.full_name,
      'Submission Date', mt_log_stamp(now()), 'Last Edit Date', mt_log_stamp(now())));
    return jsonb_build_object('success', true, 'ticketNumber', tkt);
  end if;

  select * into old from mt_log where id = p_id and (employee_id = me or upper(ecode) = e.ecode);
  if not found then raise exception 'Record not found'; end if;
  update mt_log set
    data = old.data || d || jsonb_build_object('Last Edit Date', mt_log_stamp(now())),
    edited_at = now()
  where id = p_id;
  return jsonb_build_object('success', true);
end $$;

-- Bulk PDI: new rows (p_insert, each a row of headings) and SAP numbers set on my own MTRs
-- (p_sap, each {idKey, sap}), as bulkSubmitProcess did.
create or replace function public.mt_log_bulk(p_insert jsonb, p_sap jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := current_employee_id();
  e record;
  r jsonb;
  tkt text;
  n int := 0;
begin
  if not mt_log_open() then raise exception 'The Daily tracker is not open for you'; end if;
  select id, upper(ecode) as ecode, full_name into e from employees where id = me;
  if jsonb_array_length(coalesce(p_insert, '[]'::jsonb)) > 500 then raise exception 'At most 500 rows at a time'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_insert, '[]'::jsonb)) loop
    tkt := 'MTR-' || nextval('mt_log_ticket_seq');
    insert into mt_log (ticket_no, employee_id, ecode, data)
    values (tkt, me, e.ecode,
      (r - '_rowIndex' - 'Internal Ticket Number' - 'ECODE' - 'Engineer Name' - 'Submission Date' - 'Last Edit Date')
      || jsonb_build_object('Internal Ticket Number', tkt, 'ECODE', e.ecode, 'Engineer Name', e.full_name,
           'Submission Date', mt_log_stamp(now()), 'Last Edit Date', mt_log_stamp(now())));
    n := n + 1;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p_sap, '[]'::jsonb)) loop
    update mt_log set data = data || jsonb_build_object('SAP No', coalesce(r->>'sap', ''), 'Last Edit Date', mt_log_stamp(now())),
      edited_at = now()
    where ticket_no = btrim(r->>'idKey') and (employee_id = me or upper(ecode) = e.ecode);
  end loop;
  return jsonb_build_object('success', true, 'inserted', n);
end $$;

revoke all on function public.mt_log_open(), public.mt_log_mine(), public.mt_log_save(bigint, jsonb),
  public.mt_log_bulk(jsonb, jsonb) from public, anon;
grant execute on function public.mt_log_open(), public.mt_log_mine(), public.mt_log_save(bigint, jsonb),
  public.mt_log_bulk(jsonb, jsonb) to authenticated, service_role;
revoke all on function public.mt_log_stamp(timestamptz) from public, anon;
