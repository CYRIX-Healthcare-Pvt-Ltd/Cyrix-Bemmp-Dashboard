-- =====================================================================
-- BEMMP · 0100 · Care 360 tracker: the Revive Lab ticket against a call
--
-- The user, 1 Dec 2026: "user needed to enter revive lab ticket id also new column, so example i type RL-101, so in
-- click can we get a summary pop up? ie history and status?"
--
-- - meeting_note.rl_code: the RL number typed in the tracker; followed in the history like every other field.
-- - rl_summary(code): a signed-in person reads one Revive Lab ticket's summary and history, nothing more. The
--   Revive Lab's own tables stay closed to the trackers.
-- =====================================================================

alter table meeting_note add column if not exists rl_code text;

do $$
declare f text; g text;
begin
  f := pg_get_functiondef('public.log_meeting_note_change()'::regprocedure);
  g := regexp_replace(f, '''ticket_status''(\s*)\]', '''ticket_status'',''rl_code''\1]');
  if g = f then raise exception 'log_meeting_note_change is not as expected; nothing changed'; end if;
  execute g;
end $$;

create or replace function public.rl_summary(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (
    select t.* from revive_tickets t
    where auth.uid() is not null
      -- RL-101, rl 101 or 101; a warehouse's WRL-10 the same way.
      and t.code = (select case when x ~ '^\d+$' then 'RL-' || x else regexp_replace(x, '^(W?RL)[\s-]*(\d+)$', '\1-\2') end
                    from (select upper(btrim(coalesce(p_code, ''))) as x) n)
  )
  select case when not exists (select 1 from t) then null else (
    select jsonb_build_object(
      'code', t.code, 'status', t.status, 'closure', t.closure, 'proposal', t.proposal,
      'spare', t.spare_name, 'equipment', t.equipment_name, 'make', t.equipment_make, 'model', t.equipment_model,
      'facility', t.facility, 'district', t.district, 'state', t.state,
      'lab', (select r.name from revive_trcs r where r.id = t.trc_id),
      'engineer', (select e.full_name from employees e where e.id = t.engineer_id),
      'raised_by', (select e.full_name from employees e where e.id = t.raised_by),
      'created_at', t.created_at, 'received_at', t.received_at, 'closed_at', t.closed_at, 'expected_by', t.expected_by,
      'in_courier', t.in_courier, 'in_awb', t.in_awb, 'in_dispatched_on', t.in_dispatched_on,
      'out_courier', t.out_courier, 'out_awb', t.out_awb, 'out_dispatched_on', t.out_dispatched_on,
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('at', v.at, 'kind', v.kind, 'action', v.action, 'status', v.status,
                                            'note', v.note, 'by', (select e.full_name from employees e where e.id = v.actor_id))
                         order by v.at desc)
        from revive_ticket_events v where v.ticket_id = t.id), '[]'::jsonb))
    from t) end;
$$;
revoke all on function public.rl_summary(text) from public, anon;
grant execute on function public.rl_summary(text) to authenticated;
