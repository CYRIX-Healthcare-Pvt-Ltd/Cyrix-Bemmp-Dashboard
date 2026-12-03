import { useEffect } from 'react';
import { procEntry } from '../data/meeting.js';

/*
  A PI, PR or PO number in the tracker opens what Procurement knows about it (the user, 3 Dec: "clicking pi, pr or po need
  a pop up like" the Revive Lab one): the PI, its approvals, the stock transfer, the PR and the PO. Read only, from
  tracker_proc_links (0106); typed numbers Procurement does not know say so.
*/
const when = (v, time = true) => {
  if (!v) return null;
  const m = String(v).match(/^(\d{2})-(\d{2})-(\d{4})(?: (\d{2}):(\d{2}))?/);
  const d = m ? new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00'}:${m[5] ?? '00'}:00+05:30`) : new Date(v);
  if (Number.isNaN(+d)) return String(v);
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', ...(time && (m ? m[4] : true) ? { hour: 'numeric', minute: '2-digit' } : {}), timeZone: 'Asia/Kolkata' });
};
const TONE = { approved: '#16a34a', pending: '#d97706', rejected: '#dc2626' };

export default function ProcPopup({ no, onClose }) {
  const p = procEntry(no);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const fact = (k, v) => <div><span>{k}</span>{v || '—'}</div>;

  // Newest on top, like the Revive Lab history.
  const steps = p ? [
    { l: 'PI raised', at: p.pi_date, by: p.requestor, c: '#94a3b8' },
    ...(p.dm ? [{ l: `Divisional Manager ${p.dm.status}`, at: p.dm.at, by: p.dm.by, note: p.dm.remark, c: TONE[p.dm.status] ?? '#64748b' }] : []),
    ...p.levels.filter((x) => x.who).map((x, i) => ({ l: `Level ${i + 1} ${String(x.status || 'Pending').toLowerCase()}`, at: x.at || null, by: x.who, c: TONE[String(x.status).toLowerCase()] ?? '#d97706' })),
    ...(p.itr ? [{ l: `Stock transfer ${p.itr.no}`, at: p.itr.at, by: p.itr.by, note: p.itr.from ? `From ${p.itr.from}` : null, c: '#0891b2' }] : []),
    ...(p.pr ? [{ l: `PR ${p.pr.no}`, at: p.pr.at, by: p.pr.by, note: p.pr.note, c: '#7c3aed' }] : []),
    ...(p.po ? [{ l: `PO ${p.po.no}`, at: p.po.at, by: p.po.by, note: p.po.vendor, c: '#2563eb' }] : []),
  ] : [];
  const dated = steps.filter((s) => s.at).sort((a, b) => +new Date(when(b.at) ?? 0) - +new Date(when(a.at) ?? 0));
  const pending = steps.filter((s) => !s.at);

  return (
    <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal rl-pop" role="dialog" aria-modal="true" aria-label={`Procurement ${no}`}>
        <div className="modal-head">
          <div className="rl-pop-title">
            <h2>{p?.pi ?? no}</h2>
            {p && <span className="rl-pop-badge" style={{ '--c': p.po ? '#2563eb' : p.pr ? '#7c3aed' : '#d97706' }}>{p.po ? 'PO made' : p.pr ? 'PR raised' : p.status}</span>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="modal-body">
          {!p && <p className="rl-pop-err" role="alert">{no} is not in Procurement</p>}
          {p && (
            <>
              <p className="caption rl-pop-sub">Raised {when(p.pi_date, false)}{p.requestor ? ` by ${p.requestor}` : ''}</p>
              <div className="rl-pop-cols">
                <div className="rl-pop-facts">
                  {fact('Spare', [p.item, p.qty && `Qty ${p.qty}`].filter(Boolean).join(' · '))}
                  {fact('Item code', p.code)}
                  {fact('Equipment', p.asset)}
                  {fact('Facility', [p.facility, p.district].filter(Boolean).join(', '))}
                  {fact('PR', p.pr ? `${p.pr.no} · ${when(p.pr.at, false)}` : null)}
                  {fact('PO', p.po ? `${p.po.no} · ${when(p.po.at, false)}` : null)}
                  {fact('Vendor', p.po?.vendor)}
                  {fact('Remarks', p.remarks)}
                  <div><span /><a href={`/purchase?pi=${encodeURIComponent(p.key)}`} target="_blank" rel="noreferrer">Open in Procurement</a></div>
                </div>
                <section className="rl-pop-side">
                  <h3 className="rl-pop-h">History</h3>
                  <ul className="rl-pop-tl">
                    {[...pending.reverse(), ...dated].map((s, i) => (
                      // eslint-disable-next-line react/no-array-index-key
                      <li key={i} className={i === 0 ? 'now' : undefined} style={{ '--c': s.c }}>
                        <i />
                        <div>
                          <b>{s.l}</b>{i === 0 && <span className="rl-pop-now">Now</span>}{s.by ? <span className="rl-pop-by"> · {s.by}</span> : null}
                          {s.note && <p>{s.note}</p>}
                        </div>
                        <time>{s.at ? when(s.at) : 'Pending'}</time>
                      </li>
                    ))}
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
