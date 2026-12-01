-- =====================================================================
-- BEMMP · 0102 · the tracker's Revive Lab request, found by its ticket
--
-- The user, 1 Dec 2026: "TRC Status, rename to revive lab, before revive lab given add revive lab rqst no, from
-- ticket id get revive lab from our revive lab module, trc spare received is return to eng, so on click revive id
-- pop up like care 360. so these revive lab rqst no should be only editable".
--
-- rl_links(): every Revive Lab ticket's code, the call ticket it was raised for, when it was given to the Revive
-- Lab (sent in, else raised) and when it was received back by the engineer. Signed-in only, as one value (no row
-- cap); the trackers match it to their calls by ticket, or by the request number typed against a call.
-- With its state and contract: a BEMMP request has no contract type (AMC / CAMC / OTS are Care 360 and private), so
-- the KL tracker looks only at BEMMP Kerala (the user, 1 Dec: "first check bemmp kl in revive lab"). And its status,
-- shown in place of Returned to engineer (the user, 1 Dec: "revive lab status, remove returned to eng").
-- =====================================================================

create or replace function public.rl_links() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
      'code', t.code,
      't', nullif(upper(btrim(t.source_ticket_no)), ''), 's', t.state, 'bemmp', t.contract_type is null and t.source = 'hospital',
      'status', t.status, 'closure', t.closure,
      'given', coalesce(t.in_dispatched_on, (t.created_at at time zone 'Asia/Kolkata')::date),
      'back', (select max((v.at at time zone 'Asia/Kolkata')::date) from revive_ticket_events v
                where v.ticket_id = t.id and v.kind = 'status' and v.status = 'received_back'))
    order by t.created_at), '[]'::jsonb) end
  from revive_tickets t;
$$;
revoke all on function public.rl_links() from public, anon;
grant execute on function public.rl_links() to authenticated;
