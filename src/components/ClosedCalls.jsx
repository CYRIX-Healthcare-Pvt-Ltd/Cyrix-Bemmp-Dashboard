import { useEffect, useMemo, useState } from 'react';
import { writeSheet, saveBlob } from '../data/xlsx.js';
import RevivePopup from './RevivePopup.jsx';
import ProcPopup from './ProcPopup.jsx';
import { ENTRY_WIDTH, exportColumns, fieldsFor, loadClosed, loadProcLinks, loadRlLinks, procFill, rlFor } from '../data/meeting.js';
import { formatDay, label, ticketLabel } from '../data/store.js';

/*
 * Closed calls (the user, 3 Dec): the open ones are in the Ticket tracker; once a
 * call closes, what was entered on it is kept and shown here, view only, with its
 * Revive Lab ticket filled from the Revive Lab database where one exists.
 */
const day = (v) => (v ? new Date(String(v).length === 10 ? `${v}T00:00:00` : v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const iso = (d) => d.toLocaleDateString('en-CA');
const PERIODS = [['this', 'This month'], ['all', 'All time'], ['custom', 'Custom']];

export default function ClosedCalls({ state, ds, onSelectRow }) {
  const [popup, setPopup] = useState(null);
  const [procPop, setProcPop] = useState(null);
  // Drawn 200 at a time: All time is ~14,000 calls and drawing them at once froze the page (the user, 3 Dec).
  const [limit, setLimit] = useState(200);
  /* The machine columns (zone, district, facility…) from the export, where the closed call is still in it (the user, 3 Dec). */
  const machine = useMemo(() => {
    if (!ds || state === 'up' || state === 'c360' || state === 'pvt' || !ds.cols?.district) return null;
    const { cols: c, dict: d } = ds;
    const hasZone = d.zone?.length > 0;
    const byTicket = new Map();
    for (let row = 0; row < ds.rows; row += 1) {
      byTicket.set(String(ticketLabel(ds, row)), {
        row,
        zone: hasZone ? label(d.zone, c.zone[row]) : '',
        district: label(d.district, c.district[row]),
        facility: label(d.facilityName, c.facilityName[row]),
        equipment: label(d.equipment, c.equipment[row]),
        barcode: label(d.barcode, c.barcode[row], ''),
        manufacturer: label(d.manufacturer, c.manufacturer[row], ''),
        model: label(d.model, c.model[row], ''),
        logged: c.loggedDay[row] ? formatDay(c.loggedDay[row]) : '',
        status: label(d.status, c.status[row], ''),
        assigned: label(d.engineer, c.engineer[row], ''),
        remark: label(d.parkedReason, c.parkedReason[row], ''),
      });
    }
    const keys = new Set(['zone', 'district', 'facility', 'equipment', 'barcode', 'manufacturer', 'model', 'logged', 'status', 'assigned', 'remark']);
    return { byTicket, cols: exportColumns(hasZone).filter((x) => keys.has(x.key)) };
  }, [ds, state]);
  const fields = useMemo(() => fieldsFor(state).filter((f) => !f.virtual), [state]);
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [period, setPeriod] = useState('all');
  const now = new Date();
  const [from, setFrom] = useState(iso(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(iso(now));
  const [sort, setSort] = useState({ key: 'closed_on', dir: 'desc' });
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setFull(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [full]);

  useEffect(() => {
    let live = true;
    setRows(null); setErr(null);
    const hasPi = fieldsFor(state).some((f) => f.key === 'pi_no');
    Promise.all([loadClosed(state), loadRlLinks(state).catch(() => null), hasPi ? loadProcLinks(state).catch(() => null) : null]).then(([list, links, proc]) => {
      if (!live) return;
      setRows(list.map((r) => {
        const rl = links ? rlFor(links, r.ticket, r.rl_code) : null;
        return {
          ...(machine?.byTicket.get(String(r.ticket)) ?? {}),
          ...r,
          ...(proc ? procFill(proc, r.ticket, r) : {}),
          rl_code: rl ? rl.codes.join(', ') : r.rl_code ?? '',
          rl_given: rl?.given ?? '',
          rl_back: rl?.back ?? '',
        };
      }));
    }).catch((e) => live && setErr(e.message ?? String(e)));
    return () => { live = false; };
  }, [state, machine]);

  // The same columns, in the same order, as chosen in the Ticket tracker on this device (the user, 3 Dec).
  const [hidden, order, saved] = useMemo(() => {
    const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return Array.isArray(v) ? v : d; } catch { return d; } };
    let w = {}; try { w = JSON.parse(localStorage.getItem(`bemmp.tracker.widths.${state}`) ?? '{}') ?? {}; } catch { /* defaults */ }
    return [new Set(read(`bemmp.tracker.hidden.${state}`, [])), read(`bemmp.tracker.order.${state}`, []), w];
  }, [state]);
  // The tracker's own widths: what was dragged there, else its defaults (the user, 3 Dec).
  const cols = useMemo(() => {
    const width = (k, d) => saved[k] ?? ENTRY_WIDTH[k] ?? d;
    const list = [];
    for (const m of machine?.cols ?? []) list.push({ key: m.key, label: m.label, w: width(m.key, m.w) });
    for (const f of fields) {
      list.push({ key: f.key, label: f.label, date: f.kind === 'date', long: f.kind === 'text' && (f.width ?? 0) >= 200, w: width(f.key, f.width ?? 130) });
      if (f.key === 'rl_code') list.push({ key: 'rl_given', label: 'Given to Revive Lab', date: true, w: 118 }, { key: 'rl_back', label: 'Back from Revive Lab', date: true, w: 118 });
    }
    const at = (k) => { const i = order.indexOf(k); return i < 0 ? 1e6 : i; };
    const picked = list.map((c, i) => [c, i]).filter(([c]) => !hidden.has(c.key))
      .sort((x, y) => at(x[0].key) - at(y[0].key) || x[1] - y[1]).map(([c]) => c);
    return [{ key: 'ticket', label: 'Ticket', w: width('ticket', 118) }, ...picked, { key: 'closed_on', label: 'Closed on', date: true, w: 118 }];
  }, [fields, hidden, order, saved, machine]);

  const shown = useMemo(() => {
    if (!rows) return [];
    const [a, b] = period === 'all' ? [null, null]
      : period === 'this' ? [iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(now)]
        : from <= to ? [from, to] : [to, from];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = rows.filter((r) => {
      const c = String(r.closed_on ?? '').slice(0, 10);
      if (a && (c < a || c > b)) return false;
      if (!words.length) return true;
      const hay = cols.map((k) => (k.date ? day(r[k.key]) : r[k.key] ?? '')).join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (sort) {
      const m = sort.dir === 'asc' ? 1 : -1;
      list.sort((x, y) => String(x[sort.key] ?? '').localeCompare(String(y[sort.key] ?? ''), undefined, { numeric: true }) * m);
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, period, from, to, sort, cols]);

  const toggleSort = (key) => setSort((s) => (s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));

  const download = async () => {
    const out = shown.map((r) => Object.fromEntries(cols.map((c) => [c.key, c.date ? day(r[c.key]) : r[c.key] ?? ''])));
    saveBlob(
      await writeSheet({ sheetName: 'Closed calls', columns: cols.map((c) => ({ header: c.label, key: c.key })), rows: out }),
      `closed-calls-${state}-${iso(new Date())}.xlsx`,
    );
  };

  if (err) return <div className="panel"><p className="caption" style={{ color: 'var(--status-critical)' }}>{err}</p></div>;
  if (!rows) return <div className="panel"><p className="caption">Loading closed calls…</p></div>;

  return (
    <div className={`grid${full ? ' tracker-full' : ''}`} style={{ gap: 16 }}>
      <div className="panel tracker-head">
        <div className="panel-head">
          <div>
            <h2>Closed calls</h2>
            <p className="caption">{shown.length.toLocaleString()} of {rows.length.toLocaleString()} closed</p>
          </div>
        </div>
        <div className="meeting-tools">
          <div className="meeting-search">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" />
            </svg>
            <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(200); }} placeholder="Search ticket, remark or Revive Lab ticket" aria-label="Search closed calls" />
          </div>
          <div className="closed-periods" role="tablist">
            {PERIODS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={period === k} onClick={() => { setPeriod(k); setLimit(200); }}>{l}</button>
            ))}
          </div>
          {period === 'custom' && (
            <span className="closed-dates">
              <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            </span>
          )}
          <button type="button" className="meeting-export" disabled={!shown.length} onClick={() => void download()}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            </svg>
            Excel
          </button>
          <button type="button" className="meeting-full" onClick={() => setFull((f) => !f)}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={full ? 'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6' : 'M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6'} />
            </svg>
            {full ? 'Exit full screen' : 'Full screen'}
          </button>
        </div>
      </div>
      <div className="panel">
        <div className="table-scroll meeting-scroll">
          <table className="meeting-table is-sortable is-care" style={{ width: cols.reduce((n, c) => n + c.w, 0) }}>
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c.key} style={{ width: c.w, minWidth: c.w, maxWidth: c.w }} className={[c.key === 'ticket' ? 'col-pin' : null, null].filter(Boolean).join(' ') || undefined}
                    aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <span className="th-inner">
                      <button type="button" className="th-sort" onClick={() => toggleSort(c.key)}>
                        {c.label}{sort?.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </button>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.length ? shown.slice(0, limit).map((r) => (
                <tr key={r.ticket}>
                  {cols.map((c) => (
                    <td key={c.key} className={[c.key === 'ticket' ? 'col-pin' : null, null].filter(Boolean).join(' ') || undefined}>
                      {c.key === 'ticket' && r.row != null && onSelectRow ? (
                        <button type="button" className="linkish" onClick={() => onSelectRow(r.row)}>{r.ticket}</button>
                      ) : c.key === 'rl_code' && r.rl_code ? (
                        <span className="rl-cell">
                          {String(r.rl_code).split(/\s*,\s*/).filter(Boolean).map((code) => (
                            <button key={code} type="button" className="rl-link" onClick={() => setPopup(code)} title="Revive Lab summary">{code}</button>
                          ))}
                        </span>
                      ) : ['pi_no', 'pr_no', 'po_no'].includes(c.key) && r[c.key] ? (
                        <span className="rl-cell">
                          {String(r[c.key]).split(/\s*,\s*/).filter(Boolean).map((no) => (
                            <button key={no} type="button" className="rl-link" onClick={() => setProcPop(no)} title="Procurement">{no}</button>
                          ))}
                        </span>
                      ) : (
                        <span className="grid-cell-text" title={c.date ? undefined : String(r[c.key] ?? '')}>{c.date ? day(r[c.key]) : String(r[c.key] ?? '')}</span>
                      )}
                    </td>
                  ))}
                </tr>
              )) : (
                <tr><td colSpan={cols.length} className="caption" style={{ textAlign: 'center', padding: 24 }}>No closed call in these days.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {shown.length > limit && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 12 }}>
            <button type="button" className="meeting-full" onClick={() => setLimit((n) => n + 500)}>
              Show more ({(shown.length - limit).toLocaleString()} left)
            </button>
          </div>
        )}
      </div>
      {procPop && <ProcPopup no={procPop} onClose={() => setProcPop(null)} />}
      {popup && <RevivePopup code={popup} onClose={() => setPopup(null)} />}
    </div>
  );
}
