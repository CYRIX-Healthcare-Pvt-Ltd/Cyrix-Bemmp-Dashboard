/*
  0106 — The tracker's PI / PR / PO from Procurement (the user, 3 Dec: "link bemmp kl and procurement … pi no, pi date,
  po no, po date etc can be fetched … make that editable also"). Read only: every PI raised against a contract's tickets,
  with its approvals, the PR and the PO made from it. A typed value in the tracker wins; this fills the blanks and feeds
  the popup a PI, PR or PO number opens. Signed-in callers only (0223).
*/
create or replace function public.tracker_proc_links(p_state text)
returns jsonb language sql stable security definer set search_path = public, cyrix as $$
  select case when auth.uid() is null then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
      't', upper(btrim(r.data_json->>'Ticket#')),
      'key', r.record_key,
      'pi', r.data_json->>'Indent No',
      'pi_date', to_char(to_date(nullif(r.data_json->>'Indent Date', ''), 'DD-MM-YYYY'), 'YYYY-MM-DD'),
      'status', coalesce(r.data_json->>'Status', r.status),
      'item', r.data_json->>'Item Desc.', 'code', r.data_json->>'Item Code', 'qty', r.data_json->>'Requested Qty',
      'facility', r.data_json->>'Facility Name', 'district', r.data_json->>'District Name',
      'asset', concat_ws(' · ', nullif(r.data_json->>'Asset Name', ''), nullif(r.data_json->>'Model', '')),
      'requestor', r.data_json->>'Requestor', 'remarks', nullif(r.data_json->>'Remarks', ''),
      'levels', jsonb_build_array(
        jsonb_build_object('who', r.data_json->>'Level-1 Approver', 'status', r.data_json->>'Level-1 Status', 'at', r.data_json->>'Level-1 Approved Date'),
        jsonb_build_object('who', r.data_json->>'Level-2 Approver', 'status', r.data_json->>'Level-2 Status', 'at', r.data_json->>'Level-2 Approved Date'),
        jsonb_build_object('who', r.data_json->>'Level-3 Approver', 'status', r.data_json->>'Level-3 Status', 'at', r.data_json->>'Level-3 Approved Date')),
      'dm', (select jsonb_build_object('status', v.status, 'by', v.by_name, 'at', v.at, 'remark', v.remark) from cyrix.dm_pi_reviews v where v.record_key = r.record_key),
      'itr', (select jsonb_build_object('no', d.itr_doc_num, 'at', d.itr_created_at, 'by', d.itr_by_name, 'from', d.from_warehouse)
                from cyrix.pi_decisions d where d.record_key = r.record_key and d.itr_doc_num is not null order by d.itr_created_at desc limit 1),
      'pr', (select jsonb_build_object('no', d.pr_doc_num, 'at', d.pr_created_at, 'by', d.pr_by_name, 'note', d.pr_note)
               from cyrix.pi_decisions d where d.record_key = r.record_key and d.pr_doc_num is not null order by d.pr_created_at desc limit 1),
      'po', (select jsonb_build_object('no', o.doc_num, 'at', o.created_at, 'by', o.created_by_name, 'vendor', o.vendor_name, 'amount', o.amount, 'status', o.status)
               from cyrix.po_documents o where o.record_key = r.record_key and o.doc_num is not null order by o.created_at desc limit 1)
    ) order by r.created_date), '[]'::jsonb) end
  from cyrix.pi_records r
  where r.source_name = case p_state when 'kl' then 'Kerala' when 'ap' then 'AP' when 'up' then 'UP' when 'rj' then 'Rajasthan' else '-' end
    and coalesce(btrim(r.data_json->>'Ticket#'), '') <> '';
$$;
revoke all on function public.tracker_proc_links(text) from public, anon;
grant execute on function public.tracker_proc_links(text) to authenticated;
