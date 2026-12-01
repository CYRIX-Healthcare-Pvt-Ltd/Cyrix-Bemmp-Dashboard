import { useEffect, useState } from 'react';
import { supabase } from '../data/supabase.js';

/*
  A Revive Lab ticket's summary from the Care 360 tracker (the user, 1 Dec: "i type RL-101, so in click can we get a
  summary pop up? ie history and status?"). Read only, through rl_summary (0100); the names and colours are Revive
  Lab's own (Cyrix Revive Lab src/lib/tickets.ts).
*/
const STATUS = {
  awaiting_approval: ['Waiting for approval', '#c026d3'], not_approved: ['Not approved', '#db2777'],
  approved: ['Approved', '#059669'], pending_acceptance: ['Pending acceptance', '#dc2626'],
  transferred: ['Transferred', '#7c3aed'], accepted: ['Accepted', '#d97706'], assigned: ['Assigned', '#0284c7'],
  in_repair: ['In repair', '#4f46e5'], parts_requested: ['Component requested', '#ea580c'],
  parts_ordered: ['Purchasing', '#ca8a04'], parts_ready: ['Component ready', '#0891b2'],
  pi_requested: ['Waiting for PI', '#c026d3'], repaired: ['Pending dispatch', '#65a30d'],
  not_repairable: ['Not repairable', '#e11d48'], service_denied: ['Customer denied', '#64748b'],
  in_transit_return: ['In transit back', '#0d9488'], received_back: ['Received back', '#2563eb'],
  closed: ['Closed', '#16a34a'],
};
const KIND = { observation: 'Observation', eta: 'Expected date', courier: 'Courier', component: 'Component', review: 'Review' };

/** RL-101 from "rl 101" or "101"; a warehouse's WRL-10 the same way. */
export function normRl(v) {
  const x = String(v ?? '').trim().toUpperCase();
  if (!x) return '';
  if (/^\d+$/.test(x)) return `RL-${x}`;
  const m = x.match(/^(W?RL)[\s-]*(\d+)$/);
  return m ? `${m[1]}-${m[2]}` : x;
}

/** A request's status as the Revive Lab names it, for the trackers' Revive Lab status column. */
export const rlStatusLabel = (status, closure) => look({ status, closure })[0];
export const rlStatusLook = (status, closure) => look({ status, closure });

const when = (v, time = true) => (v ? new Date(v).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit' } : {}), timeZone: 'Asia/Kolkata',
}) : '—');

function look(t) {
  if (t.status === 'closed' && t.closure === 'scrapped') return ['Scrapped', '#64748b'];
  if (t.status === 'closed' && t.closure === 'discarded') return ['Discarded', '#64748b'];
  return STATUS[t.status] ?? [t.status, '#64748b'];
}

export default function RevivePopup({ code, onClose }) {
  const [t, setT] = useState(undefined);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let gone = false;
    supabase.rpc('rl_summary', { p_code: code })
      .then(({ data, error }) => { if (gone) return; if (error) setErr(error.message); else setT(data ?? null); });
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => { gone = true; window.removeEventListener('keydown', key); };
  }, [code, onClose]);

  const [label, tone] = t ? look(t) : [];
  const days = t ? Math.max(0, Math.floor(((t.closed_at ? Date.parse(t.closed_at) : Date.now()) - Date.parse(t.created_at)) / 86400000)) : 0;
  const fact = (k, v) => <div><span>{k}</span>{v || '—'}</div>;
  const way = (c, a, d) => [c, a, d && when(d, false)].filter(Boolean).join(' · ');

  return (
    <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal rl-pop" role="dialog" aria-modal="true" aria-label={`Revive Lab ticket ${code}`}>
        <div className="modal-head">
          <div className="rl-pop-title">
            <h2>{t?.code ?? normRl(code)}</h2>
            {t && <span className="rl-pop-badge" style={{ '--c': tone }}>{label}</span>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="modal-body">
          {t === undefined && !err && <div className="loader" aria-hidden="true" />}
          {err && <p className="rl-pop-err" role="alert">{err}</p>}
          {t === null && <p className="rl-pop-err" role="alert">No Revive Lab ticket {normRl(code)}</p>}
          {t && (
            <>
              <p className="caption rl-pop-sub">Raised {when(t.created_at, false)}{t.raised_by ? ` by ${t.raised_by}` : ''} · {t.closed_at ? `closed ${when(t.closed_at, false)}` : `${days} ${days === 1 ? 'day' : 'days'} open`}</p>
              <div className="rl-pop-cols">
              <div className="rl-pop-facts">
                {fact('Spare', t.spare)}
                {fact('Equipment', [t.equipment, [t.make, t.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '))}
                {fact('Facility', [t.facility, t.district].filter(Boolean).join(', '))}
                {fact('Revive Lab', t.lab)}
                {fact('Sent in', way(t.in_courier, t.in_awb, t.in_dispatched_on))}
                {fact('Sent back', way(t.out_courier, t.out_awb, t.out_dispatched_on))}
                {fact('Engineer', t.engineer)}
                {fact('Expected by', t.expected_by ? when(t.expected_by, false) : null)}
              </div>
              <section className="rl-pop-side">
              {/* Latest on top, marked Now, a line joining the steps down to the first (the user, 1 Dec). */}
              <h3 className="rl-pop-h">History</h3>
              <ul className="rl-pop-tl">
                {[...t.events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((e, i) => {
                  const [l, c] = e.kind === 'status' ? (STATUS[e.status] ?? [e.status, '#64748b']) : [KIND[e.kind] ?? e.kind, '#94a3b8'];
                  return (
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={i} className={i === 0 ? 'now' : undefined} style={{ '--c': c }}>
                      <i />
                      <div>
                        <b>{l}</b>{i === 0 && <span className="rl-pop-now">Now</span>}{e.by ? <span className="rl-pop-by"> · {e.by}</span> : null}
                        {e.note && <p>{e.note}</p>}
                      </div>
                      <time>{when(e.at)}</time>
                    </li>
                  );
                })}
              </ul>
              </section>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
