import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import SideNav from './SideNav.jsx';
import { ProjectMasthead } from './ProjectHome.jsx';
import { FIELDS, VISIT_FIELDS, loadMyDaily, makeDailyForm, loadDailyMe, loadTeam, loadPeople } from '../data/mtDaily.js';
import { Overview, Records, Card } from './MedtronicDailyTeam.jsx';
import '../medtronic.css';
import '../calibration.css';
import '../mtDaily.css';

/**
 * Medtronic → Daily tracker (BEMMP 0108; the user, 8 Dec 2026): the Google "Metronics" call log.
 * The form below draws what the old page's own rule functions decide — which fields show, which are
 * required, what each list holds — so every rule stays as it was. Phone first.
 */

const ADD_TABS = [
  { id: 'new', label: 'New entry', short: 'New' },
  { id: 'mine', label: 'My entries', short: 'Mine' },
];
const TEAM_TABS = [
  { id: 'over', label: 'Overview', short: 'Overview' },
  { id: 'all', label: 'All records', short: 'Records' },
];
const PERIODS = [['month', 'This month'], ['all', 'All time'], ['custom', 'Custom']];

const strip = (h) => String(h ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
/** "Visit 1: 05-12-2026" (or yyyy-mm-dd) → yyyy-mm-dd. */
function visit1(r) {
  const s = String(r['Visit Dates'] || '').split('\n')[0].replace(/Visit\s*1:/i, '').trim();
  let m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : '';
}

function periodDates(period) {
  const t = todayIst();
  if (period.id === 'month') return [`${t.slice(0, 7)}-01`, t];
  if (period.id === 'custom') return [period.from || null, period.to || null];
  return [null, null];
}

function PeriodPick({ period, onChange }) {
  return (
    <div className="mt-period">
      <div className="cal-seg" role="radiogroup" aria-label="Period">
        {PERIODS.map(([id, w]) => (
          <button key={id} type="button" role="radio" aria-checked={period.id === id} className={period.id === id ? 'on' : ''}
                  onClick={() => onChange({ ...period, id })}>{w}</button>
        ))}
      </div>
      {period.id === 'custom' && (
        <div className="mt-range">
          <label className="mt-field"><span>From</span><input type="date" className="mt-input" max={todayIst()} value={period.from} onChange={(e) => onChange({ ...period, from: e.target.value })} /></label>
          <label className="mt-field"><span>To</span><input type="date" className="mt-input" max={todayIst()} value={period.to} onChange={(e) => onChange({ ...period, to: e.target.value })} /></label>
        </div>
      )}
    </div>
  );
}

/** Overview and All records for a manager, his manager, a lead, or whoever sees all of Medtronic. */
function TeamSide({ tab, setTab, narrow }) {
  const [period, setPeriod] = useState({ id: 'month', from: '', to: '' });
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(null);
  const [filter, setFilter] = useState({});
  const [people, setPeople] = useState([]);
  useEffect(() => { loadPeople().then((p) => setPeople(p ?? []), () => {}); }, []);
  useEffect(() => {
    let live = true;
    const [f, t] = periodDates(period);
    if (period.id === 'custom' && (!f || !t)) return undefined;
    setRows(null);
    loadTeam(f, t).then((d) => { if (live) { setRows(d ?? []); setFailed(null); } }, (e) => { if (live) setFailed(e.message); });
    return () => { live = false; };
  }, [period]);
  const label = period.id === 'month' ? todayIst().slice(0, 7) : period.id === 'all' ? 'all' : `${period.from}_${period.to}`;
  return (
    <div className="tabview mtd-team">
      <PeriodPick period={period} onChange={setPeriod} />
      {failed ? <p className="mt-err" role="alert">{failed}</p>
        : !rows ? <div className="status-msg"><div className="loader" aria-hidden="true" /></div>
          : tab === 'over'
            ? <Overview rows={rows} people={people} onList={(f) => { setFilter(f); setTab('all'); }} />
            : <Records rows={rows} filter={filter} setFilter={setFilter} label={label} narrow={narrow} />}
    </div>
  );
}

export default function MedtronicDaily({ profile, narrow, switcher, onSignOut, parts }) {
  const [me, setMe] = useState(null);
  const [tab, setTab] = useState(null);
  useEffect(() => { loadDailyMe().then((m) => { setMe(m ?? {}); setTab((t) => t ?? (m?.add ? 'new' : 'over')); }, () => setMe({})); }, []);
  const tabs = useMemo(() => [...(me?.add ? ADD_TABS : []), ...(me?.team ? TEAM_TABS : [])], [me]);
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(null);
  const [toast, setToast] = useState(null);
  const [, redraw] = useReducer((n) => n + 1, 0);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const formRef = useRef(null);
  const errRef = useRef(null);

  const load = useCallback(() => loadMyDaily()
    .then((d) => { setRows(d ?? []); setFailed(null); formRef.current?.setRows(d ?? []); })
    .catch((e) => setFailed(e.message)), []);

  // The form is made once the person's rows are in, so the state they last worked in is the one it starts with.
  useEffect(() => {
    let live = true;
    loadMyDaily().then((d) => {
      if (!live) return;
      const list = d ?? [];
      const last = list[list.length - 1];
      formRef.current = makeDailyForm({
        session: { ecode: profile?.code ?? '', name: profile?.full_name ?? '', state: last?.State ?? '' },
        onChange: () => { setRows([...(formRef.current?.rows() ?? [])]); redraw(); },
        onTab: (t) => { setErr(null); setTab(t); },
        onToast: (t) => { if (t.ok) { setErr(null); setToast('Saved'); } else setErr(t.text || 'Error.'); },
        onBusy: setBusy,
      });
      formRef.current.setRows(list);
      setRows(list);
      redraw();
    }).catch((e) => setFailed(e.message));
    return () => { live = false; };
  }, [profile?.code, profile?.full_name]);

  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (err) errRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [err]);

  const form = formRef.current;
  const act = (f) => { setErr(null); f(); redraw(); };
  const editing = form?.state().EDITING_METRO_ROW;
  const pickTab = (id) => {
    if (id === 'new' && editing && form) act(() => form.fn.resetMetroForm());
    setErr(null);
    setTab(id);
    if (id === 'mine') load();
  };
  const teamTab = tab === 'over' || tab === 'all';
  const startEdit = (r) => { setErr(null); form.fn.startEditMetronics(r._rowIndex); setTab('new'); redraw(); };

  const n = rows?.length ?? 0;
  return (
    <div className="app">
      <ProjectMasthead profile={profile} narrow={narrow} sub={`Medtronic · Daily tracker${rows ? ` · ${n.toLocaleString('en-IN')} entries` : ''}`} right={switcher} onSignOut={onSignOut} />
      <div className="shell">
        <SideNav tabs={tabs} active={tab} onSelect={pickTab} onSignOut={onSignOut} signedIn={Boolean(profile)} profile={profile} showAccountControls={!narrow} />
        <div className="work">
          {parts}
          {toast && <div className="mt-toast" role="status">{toast}</div>}
          {failed ? (
            <div className="status-msg">
              <p>The Daily tracker could not load just now.</p>
              <p className="status-detail">{failed}</p>
              <button type="button" className="mt-btn" onClick={load}>Try again</button>
            </div>
          ) : teamTab ? (
            <TeamSide tab={tab} setTab={setTab} narrow={narrow} />
          ) : !form || !me ? (
            <div className="status-msg"><div className="loader" aria-hidden="true" /></div>
          ) : tab === 'new' ? (
            <EntryForm form={form} act={act} busy={busy} err={err} errRef={errRef} />
          ) : (
            <MyEntries rows={rows} onOpen={startEdit} />
          )}
        </div>
      </div>
    </div>
  );
}

function Label({ html }) {
  const plain = strip(html);
  const name = plain.replace(/\s*[*(].*$/, '').trim();
  return <span>{name}{html.includes('--red') && <b className="mtd-req" aria-hidden="true"> *</b>}</span>;
}

function shown(form, f) {
  const w = form.el(f.wrap);
  if (w.style.display === 'none') return false;
  return f.cond ? w.classList.contains('visible') : true;
}

function Field({ form, f, act }) {
  if (!shown(form, f)) return null;
  const el = form.el(f.id);
  const w = form.el(f.wrap);
  const set = (v, check) => act(() => { if (check) el.checked = v; else el.value = v; form.changed(f); });
  const bad = Boolean(el.style.borderColor);
  const cls = `mtd-field${f.wide || f.kind === 'area' ? ' is-wide' : ''}`;

  if (f.kind === 'check') {
    return (
      <label className={`${cls} mtd-check`}>
        <input type="checkbox" checked={el.checked} onChange={(e) => set(e.target.checked, true)} />
        <span>{f.text}</span>
      </label>
    );
  }
  return (
    <label className={cls}>
      <Label html={w.label.innerHTML} />
      {f.kind === 'select' ? (
        <select className="mt-select" value={el.value} disabled={el.disabled} onChange={(e) => set(e.target.value)}>
          {el.options.map((o, i) => <option key={`${o.value}-${i}`} value={o.value}>{o.textContent}</option>)}
        </select>
      ) : f.kind === 'area' ? (
        <textarea className="mt-input mtd-area" value={el.value} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />
      ) : f.kind === 'date' ? (
        <input type="date" className={`mt-input${bad ? ' is-bad' : ''}`} value={el.value} min={el.min || undefined} max={el.max || undefined} onChange={(e) => set(e.target.value)} />
      ) : (
        <input
          type={f.type ?? 'text'}
          className="mt-input"
          value={el.value}
          placeholder={f.placeholder}
          maxLength={f.max}
          inputMode={f.numeric ? 'numeric' : undefined}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </label>
  );
}

function Bulk({ form, act }) {
  const errBox = form.el('bulkErrorContainer');
  const removeBtn = form.el('removeBulkFileBtn');
  const { parsedBulkData, EDITING_METRO_ROW } = form.state();
  const isUpdate = form.el('mefTypeOfCall').value === 'Not Registered Call' && Boolean(EDITING_METRO_ROW);
  const errs = errBox.style.display === 'block' ? errBox.innerHTML.split(/<br\s*\/?>/i).map(strip).filter(Boolean) : [];
  return (
    <div className="mtd-field is-wide mtd-bulk">
      <div className="mtd-bulk-head">
        <span>Bulk PDI</span>
        <button type="button" className="mt-btn mtd-small" onClick={() => form.fn.downloadPdiTemplate()}>Template</button>
      </div>
      <div className="mtd-bulk-row">
        <input key={removeBtn.style.display || 'x'} type="file" className="mt-input" accept=".csv, .xlsx"
               onChange={(e) => act(() => form.fn.handleBulkUpload(e))} />
        {removeBtn.style.display === 'block' && (
          <button type="button" className="mt-btn mtd-small" onClick={() => act(() => form.fn.clearBulkFile())}>Remove</button>
        )}
      </div>
      {errs.length > 0 && <div className="mt-err mtd-bulk-err" role="alert">{errs.map((x) => <div key={x}>{x}</div>)}</div>}
      {parsedBulkData.length > 0 && (
        <div className="mtd-preview">
          <table>
            <thead><tr><th>#</th><th>{isUpdate ? 'MTR Ticket ID' : 'SAP No'}</th><th>{isUpdate ? 'SAP No' : 'SR No'}</th></tr></thead>
            <tbody>
              {parsedBulkData.map((r, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <tr key={i}><td>{i + 1}</td><td>{isUpdate ? r.mtr : r.sap || '—'}</td><td>{isUpdate ? r.sap : r.sr || ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function EntryForm({ form, act, busy, err, errRef }) {
  const { EDITING_METRO_ROW, ADD_VISIT_MODE } = form.state();
  const ticket = EDITING_METRO_ROW && form.rows().find((r) => r._rowIndex === EDITING_METRO_ROW.rowIndex)?.['Internal Ticket Number'];
  const bar = form.el('visitBarField').classList.contains('visible');
  const addBtn = form.el('addVisitBtn');
  const panel = form.el('newVisitPanel').classList.contains('visible');
  const remarksHidden = form.el('remarksField').style.display === 'none';
  const cancelShown = form.el('metroCancelEdit').style.display === 'flex';

  return (
    <div className="cal-form mtd-form">
      <h2 className="cal-title">{EDITING_METRO_ROW ? `Edit ${ticket ?? 'entry'}` : 'New entry'}</h2>

      {bar && (
        <div className="cal-card mtd-visits">
          <div className="mtd-visits-text">
            <b>Visits: {form.el('visitCountDisplay').textContent}</b>
            <span title={form.el('visitHistoryPill').title}>{form.el('visitHistoryPill').textContent}</span>
          </div>
          <button type="button" className={`mt-btn${ADD_VISIT_MODE ? '' : ' mt-btn-primary'}`} disabled={addBtn.disabled}
                  title={addBtn.title || undefined} onClick={() => act(() => form.fn.toggleAddVisit())}>
            {strip(addBtn.innerHTML)}
          </button>
        </div>
      )}

      {panel && (
        <div className="cal-card mtd-grid mtd-visit-panel">
          <h3 className="cal-sec mtd-wide">Visit {form.el('newVisitNumLabel').textContent}</h3>
          {VISIT_FIELDS.map((f) => <Field key={f.id} form={form} f={f} act={act} />)}
        </div>
      )}

      <div className="cal-card mtd-grid">
        {FIELDS.map((f) => {
          if (f.kind === 'bulk') return shown(form, f) ? <Bulk key="bulk" form={form} act={act} /> : null;
          if (f.id === 'mefRemarks' && remarksHidden) return null;
          return <Field key={f.id} form={form} f={f} act={act} />;
        })}
      </div>

      <div className="mtd-actions">
        {err && <p className="mt-err" role="alert" ref={errRef}>{err}</p>}
        <div className="mtd-buttons">
          {cancelShown && <button type="button" className="mt-btn" disabled={Boolean(busy)} onClick={() => act(() => form.fn.cancelEditMetronics())}>Cancel edit</button>}
          <button type="button" className="mt-btn mt-btn-primary" disabled={Boolean(busy)} onClick={() => act(() => form.fn.submitMetronicsForm())}>
            {busy ? 'Saving…' : strip(form.el('metroSubmitBtn').innerHTML)}
          </button>
        </div>
      </div>
    </div>
  );
}

function MyEntries({ rows, onOpen }) {
  const [period, setPeriod] = useState({ id: 'month', from: '', to: '' });
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [call, setCall] = useState('');
  const [work, setWork] = useState('');

  const [from, to] = useMemo(() => {
    const t = todayIst();
    if (period.id === 'month') return [`${t.slice(0, 7)}-01`, t];
    if (period.id === 'custom') return [period.from || '0000-01-01', period.to || '9999-12-31'];
    return ['0000-01-01', '9999-12-31'];
  }, [period]);

  const inPeriod = useMemo(() => (rows ?? []).filter((r) => { const d = visit1(r); return !d ? period.id === 'all' : d >= from && d <= to; }), [rows, from, to, period.id]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const keys = ['Internal Ticket Number', 'Hospital Name', 'SAP No', 'Sr No', 'District', 'Remarks'];
    return inPeriod
      .filter((r) => !status || r['Ticket Status'] === status)
      .filter((r) => !call || r['Type of Call'] === call)
      .filter((r) => !work || r['Type of Work'] === work)
      .filter((r) => !s || keys.some((k) => String(r[k] ?? '').toLowerCase().includes(s)))
      .slice().reverse();
  }, [inPeriod, q, status, call, work]);
  const opts = (k) => [...new Set(inPeriod.map((r) => r[k]).filter(Boolean))].sort();
  const count = (s) => inPeriod.filter((r) => r['Ticket Status'] === s).length;

  if (!rows) return <div className="status-msg"><div className="loader" aria-hidden="true" /></div>;
  return (
    <div className="tabview mtd-mine">
      <PeriodPick period={period} onChange={setPeriod} />

      <div className="cal-seg mtd-status" role="radiogroup" aria-label="Ticket status">
        {[['', `All ${inPeriod.length}`], ['Pending', `Pending ${count('Pending')}`], ['Completed', `Completed ${count('Completed')}`]].map(([id, w]) => (
          <button key={id || 'all'} type="button" role="radio" aria-checked={status === id} className={status === id ? 'on' : ''} onClick={() => setStatus(id)}>{w}</button>
        ))}
      </div>

      <div className="mtd-filters">
        <input className="mt-input" type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="mt-select" value={call} onChange={(e) => setCall(e.target.value)} aria-label="Type of call">
          <option value="">All calls</option>{opts('Type of Call').map((v) => <option key={v}>{v}</option>)}
        </select>
        <select className="mt-select" value={work} onChange={(e) => setWork(e.target.value)} aria-label="Type of work">
          <option value="">All work</option>{opts('Type of Work').map((v) => <option key={v}>{v}</option>)}
        </select>
      </div>

      {list.length === 0 ? (
        <p className="mtd-empty">No entries</p>
      ) : (
        <ul className="mtd-list">
          {list.map((r) => <Card key={r._rowIndex} r={r} onOpen={() => onOpen(r)} />)}
        </ul>
      )}
    </div>
  );
}
