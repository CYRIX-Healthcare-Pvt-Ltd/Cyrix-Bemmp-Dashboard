import { useMemo, useState } from 'react';
import { COLUMNS, SHORT, exportDaily, tatOf, visitOne } from '../data/mtDaily.js';

/**
 * Medtronic → Daily tracker, the team side (0109; the user, 8 Dec: "make manager screen better and easy").
 * Overview: the four counts, why entries are pending, one line per engineer. Every number opens
 * All records with that filter already set. Counts, not charts; one press to the list.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayText = (ymd) => { if (!ymd) return '—'; const [y, m, d] = ymd.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const todayYmd = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const who = (r) => r['Engineer Name'] || r.ECODE || '—';
const reasonsOf = (r) => (r['Ticket Status'] === 'Completed' ? [] : String(r['Ticket Remarks'] || '').split(' | ').map((x) => x.trim()).filter(Boolean));
const openDays = (r) => { const v = visitOne(r); return v ? Math.max(0, Math.round((Date.parse(todayYmd()) - Date.parse(v)) / 86400000)) : null; };
const avg = (a) => (a.length ? (a.reduce((s, x) => s + x, 0) / a.length) : null);
const one = (x) => (x == null ? '—' : x.toFixed(1));

/** Filters every list understands: engineer (ECODE), status, reason, call, work, field status. */
export function applyFilter(rows, f) {
  const s = (f.q || '').trim().toLowerCase();
  const keys = ['Internal Ticket Number', 'Hospital Name', 'SAP No', 'Sr No', 'District', 'Engineer Name', 'ECODE', 'Remarks'];
  return rows.filter((r) => (!f.eng || String(r.ECODE).toUpperCase() === f.eng)
    && (!f.status || r['Ticket Status'] === f.status)
    && (!f.reason || reasonsOf(r).includes(f.reason))
    && (!f.call || r['Type of Call'] === f.call)
    && (!f.work || r['Type of Work'] === f.work)
    && (!f.field || (f.field === 'Pending' ? r['Work Status in Field'] !== 'Completed' : r['Work Status in Field'] === f.field))
    && (!s || keys.some((k) => String(r[k] ?? '').toLowerCase().includes(s))));
}

export function Overview({ rows, people = [], onList }) {
  const st = useMemo(() => {
    const done = rows.filter((r) => r['Ticket Status'] === 'Completed');
    const pend = rows.filter((r) => r['Ticket Status'] !== 'Completed');
    const reasons = {};
    pend.forEach((r) => reasonsOf(r).forEach((x) => { reasons[x] = (reasons[x] || 0) + 1; }));
    const eng = {};
    rows.forEach((r) => {
      const k = String(r.ECODE || '').toUpperCase();
      const e = eng[k] ?? (eng[k] = { code: k, name: who(r), total: 0, done: 0, pend: 0, field: 0, visits: 0, tat: [], age: [] });
      e.total++;
      e.visits += Number(r['Visit Count']) || 1;
      if (r['Work Status in Field'] !== 'Completed') e.field++;
      if (r['Ticket Status'] === 'Completed') { e.done++; const t = tatOf(r); if (t != null) e.tat.push(t); } else { e.pend++; const a = openDays(r); if (a != null) e.age.push(a); }
    });
    // Every engineer of the team, those with no entry in the period too, their 0 in red (the user, 10 Dec: Arjun K K
    // had none in December and was not in the table).
    people.forEach((p) => { if (!eng[p.code]) eng[p.code] = { code: p.code, name: p.name, total: 0, done: 0, pend: 0, field: 0, visits: 0, tat: [], age: [], none: true }; });
    const by = (k) => Object.entries(rows.reduce((m, r) => { if (r[k]) m[r[k]] = (m[r[k]] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
    return {
      total: rows.length, done: done.length, pend: pend.length, field: rows.filter((r) => r['Work Status in Field'] !== 'Completed').length,
      reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]),
      eng: Object.values(eng).sort((a, b) => (b.none ? 1 : 0) - (a.none ? 1 : 0) || b.pend - a.pend || b.total - a.total || a.name.localeCompare(b.name)),
      calls: by('Type of Call'), works: by('Type of Work'),
    };
  }, [rows, people]);

  if (!rows.length && !people.length) return <p className="mtd-empty">No entries in this period</p>;
  const Num = ({ n, f, cls = '' }) => (n ? <button type="button" className={`mtd-num ${cls}`} onClick={() => onList(f)}>{n}</button> : <span className="mtd-zero">0</span>);
  const maxR = st.reasons[0]?.[1] ?? 1;

  return (
    <div className="mtd-over">
      <div className="mtd-tiles">
        <button type="button" className="mtd-tile" onClick={() => onList({})}><b>{st.total}</b><span>Entries</span></button>
        <button type="button" className="mtd-tile is-done" onClick={() => onList({ status: 'Completed' })}><b>{st.done}</b><span>Completed</span></button>
        <button type="button" className="mtd-tile is-pending" onClick={() => onList({ status: 'Pending' })}><b>{st.pend}</b><span>Pending</span></button>
        <button type="button" className="mtd-tile" onClick={() => onList({ field: 'Pending' })}><b>{st.field}</b><span>Pending in field</span></button>
      </div>

      {st.reasons.length > 0 && (
        <section className="cal-card mtd-sec">
          <h3 className="cal-sec">Why pending</h3>
          <ul className="mtd-bars">
            {st.reasons.map(([k, n]) => (
              <li key={k}>
                <button type="button" onClick={() => onList({ reason: k })}>
                  <span className="mtd-bar-label">{k}</span>
                  <span className="mtd-bar"><i style={{ width: `${Math.max(4, (n / maxR) * 100)}%` }} /></span>
                  <b>{n}</b>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="cal-card mtd-sec">
        <h3 className="cal-sec">Engineers</h3>
        <div className="mtd-table-wrap">
          <table className="mtd-table">
            <thead>
              <tr><th>Engineer</th><th>Entries</th><th>Pending</th><th>Completed</th><th>Visits</th><th>Avg TAT</th><th>Avg open days</th></tr>
            </thead>
            <tbody>
              {st.eng.map((e) => (
                <tr key={e.code}>
                  <td><button type="button" className="mtd-link" onClick={() => onList({ eng: e.code })}>{e.name}</button><small>{e.code}</small></td>
                  <td>{e.none ? <span className="mtd-none">0</span> : <Num n={e.total} f={{ eng: e.code }} />}</td>
                  <td><Num n={e.pend} f={{ eng: e.code, status: 'Pending' }} cls="is-pending" /></td>
                  <td><Num n={e.done} f={{ eng: e.code, status: 'Completed' }} cls="is-done" /></td>
                  <td>{e.visits}</td>
                  <td>{one(avg(e.tat))}</td>
                  <td>{one(avg(e.age))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mtd-pair">
        {[['Type of call', st.calls, 'call'], ['Type of work', st.works, 'work']].map(([t, list, key]) => (
          <section key={t} className="cal-card mtd-sec">
            <h3 className="cal-sec">{t}</h3>
            <ul className="mtd-bars">
              {list.map(([k, n]) => (
                <li key={k}>
                  <button type="button" onClick={() => onList({ [key]: k })}>
                    <span className="mtd-bar-label">{k}</span>
                    <span className="mtd-bar is-plain"><i style={{ width: `${Math.max(4, (n / list[0][1]) * 100)}%` }} /></span>
                    <b>{n}</b>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

const LIST_COLS = [['Internal Ticket Number', 'Ticket'], ['Ticket Status', 'Status'], ['_v1', 'Visit 1'], ['Engineer Name', 'Engineer'],
  ['Hospital Name', 'Hospital'], ['District', 'District'], ['Type of Call', 'Call'], ['Type of Work', 'Work'], ['SAP No', 'SAP No'],
  ['Visit Count', 'Visits'], ['_tat', 'TAT'], ['Ticket Remarks', 'Pending reasons']];

export function Records({ rows, filter, setFilter, label, narrow }) {
  const [sort, setSort] = useState({ k: '_v1', dir: -1 });
  const [open, setOpen] = useState(null);
  const [err, setErr] = useState(null);
  const list = useMemo(() => {
    const val = (r, k) => (k === '_v1' ? visitOne(r) : k === '_tat' ? (tatOf(r) ?? -1) : k === 'Visit Count' ? Number(r[k]) || 1 : String(r[k] ?? '').toLowerCase());
    return applyFilter(rows, filter).slice().sort((a, b) => {
      const x = val(a, sort.k); const y = val(b, sort.k);
      return (x < y ? -1 : x > y ? 1 : b._rowIndex - a._rowIndex) * sort.dir;
    });
  }, [rows, filter, sort]);
  const opts = (k) => [...new Set(rows.map((r) => r[k]).filter(Boolean))].sort();
  const engs = [...new Map(rows.map((r) => [String(r.ECODE).toUpperCase(), who(r)])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const reasons = [...new Set(rows.flatMap(reasonsOf))].sort();
  const set = (k, v) => setFilter({ ...filter, [k]: v });
  const any = Object.values(filter).some(Boolean);
  const download = () => exportDaily(list, label).then(() => setErr(null), (e) => setErr(e.message));

  return (
    <div className="mtd-records">
      <div className="mtd-filters is-team">
        <input className="mt-input" type="search" placeholder="Search" value={filter.q ?? ''} onChange={(e) => set('q', e.target.value)} />
        <select className="mt-select" value={filter.eng ?? ''} onChange={(e) => set('eng', e.target.value)} aria-label="Engineer">
          <option value="">All engineers</option>{engs.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}
        </select>
        <select className="mt-select" value={filter.status ?? ''} onChange={(e) => set('status', e.target.value)} aria-label="Status">
          <option value="">All status</option><option>Pending</option><option>Completed</option>
        </select>
        <select className="mt-select" value={filter.reason ?? ''} onChange={(e) => set('reason', e.target.value)} aria-label="Pending reason">
          <option value="">All reasons</option>{reasons.map((v) => <option key={v}>{v}</option>)}
        </select>
        <select className="mt-select" value={filter.call ?? ''} onChange={(e) => set('call', e.target.value)} aria-label="Type of call">
          <option value="">All calls</option>{opts('Type of Call').map((v) => <option key={v}>{v}</option>)}
        </select>
        <select className="mt-select" value={filter.work ?? ''} onChange={(e) => set('work', e.target.value)} aria-label="Type of work">
          <option value="">All work</option>{opts('Type of Work').map((v) => <option key={v}>{v}</option>)}
        </select>
      </div>
      <div className="mtd-rec-head">
        <span>{list.length.toLocaleString('en-IN')} of {rows.length.toLocaleString('en-IN')}</span>
        {any && <button type="button" className="mt-btn mtd-small" onClick={() => setFilter({})}>Clear</button>}
        <button type="button" className="mt-btn mtd-small" onClick={download} disabled={!list.length}>Excel</button>
      </div>
      {err && <p className="mt-err" role="alert">{err}</p>}

      {narrow ? (
        <ul className="mtd-list">
          {list.slice(0, 300).map((r) => <Card key={r._rowIndex} r={r} onOpen={() => setOpen(r)} />)}
        </ul>
      ) : (
        <div className="mtd-table-wrap is-records">
          <table className="mtd-table is-records">
            <thead>
              <tr>{LIST_COLS.map(([k, w]) => (
                <th key={k}><button type="button" onClick={() => setSort((s) => ({ k, dir: s.k === k ? -s.dir : 1 }))}>{w}{sort.k === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>
              ))}</tr>
            </thead>
            <tbody>
              {list.slice(0, 500).map((r) => (
                <tr key={r._rowIndex} onClick={() => setOpen(r)} className="is-row">
                  <td><b>{r['Internal Ticket Number']}</b></td>
                  <td><span className={`mtd-badge ${r['Ticket Status'] === 'Completed' ? 'is-done' : 'is-pending'}`}>{r['Ticket Status']}</span></td>
                  <td className="nowrap">{dayText(visitOne(r))}</td>
                  <td>{who(r)}</td>
                  <td>{r['Hospital Name']}</td>
                  <td>{r.District}</td>
                  <td>{r['Type of Call']}</td>
                  <td>{r['Type of Work']}</td>
                  <td>{r['SAP No']}</td>
                  <td>{Number(r['Visit Count']) || 1}</td>
                  <td>{tatOf(r) ?? '—'}</td>
                  <td className="mtd-why">{reasonsOf(r).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > (narrow ? 300 : 500) && <p className="mtd-empty">Showing the first {narrow ? 300 : 500}. Narrow the filters or download Excel for all.</p>}
      {open && <Detail r={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function Card({ r, onOpen }) {
  const done = r['Ticket Status'] === 'Completed';
  const tat = tatOf(r);
  const n = Number(r['Visit Count']) || 1;
  return (
    <li>
      <button type="button" className="mtd-item" onClick={onOpen}>
        <span className="mtd-item-top">
          <b>{r['Internal Ticket Number']}</b>
          <span className={`mtd-badge ${done ? 'is-done' : 'is-pending'}`}>{r['Ticket Status'] || '—'}</span>
        </span>
        <span className="mtd-item-name">{r['Hospital Name'] || '—'}</span>
        <span className="mtd-item-sub">{[r['Engineer Name'], r.District, r['Type of Call'], r['Type of Work']].filter(Boolean).join(' · ')}</span>
        <span className="mtd-item-sub">{dayText(visitOne(r))} · {n} visit{n > 1 ? 's' : ''}{tat != null ? ` · TAT ${tat} d` : ''}{r['SAP No'] ? ` · SAP ${r['SAP No']}` : ''}</span>
        {!done && r['Ticket Remarks'] && <span className="mtd-item-why">{reasonsOf(r).join(' · ')}</span>}
      </button>
    </li>
  );
}

function Detail({ r, onClose }) {
  return (
    <div className="mtd-sheet" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="mtd-sheet-body" onClick={(e) => e.stopPropagation()}>
        <div className="mtd-sheet-head">
          <b>{r['Internal Ticket Number']} · {r['Hospital Name']}</b>
          <button type="button" className="mt-btn mtd-small" onClick={onClose}>Close</button>
        </div>
        <dl className="mtd-dl">
          {COLUMNS.filter((k) => k !== 'Internal Ticket Number').map((k) => {
            const v = k === 'TAT' ? tatOf(r) : r[k];
            if (v === '' || v == null) return null;
            return <div key={k}><dt>{SHORT[k] ?? k}</dt><dd>{k === 'Ticket Remarks' ? String(v).split(' | ').join('\n') : String(v)}</dd></div>;
          })}
        </dl>
      </div>
    </div>
  );
}
