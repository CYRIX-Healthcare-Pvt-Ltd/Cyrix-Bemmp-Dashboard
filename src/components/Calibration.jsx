import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SideNav from './SideNav.jsx';
import { ProjectMasthead } from './ProjectHome.jsx';
import {
  loadCalList, loadCoordList, loadCalFacilities, submitVisit, submitCoord, deleteEntry, setReport, uploadReport, reportLink,
  exportExcel, periodRange, todayIst, dayIst, dayText, whenText, doneOf, excOf, TASKS, EXCEPTIONS, COORD_FIELDS,
} from '../data/calibration.js';
import '../medtronic.css';
import '../calibration.css';

/**
 * Calibration (BEMMP 0103; the user, 2 Dec 2026): the Google "Workload Tracker" brought into Cyra.
 * Engineers and leads log a visit; coordinators log the day's counts; leads, managers and observers see
 * their team's summary and records. Phone first: one choice per line, counts on the number pad.
 */

const PERIODS = [['month', 'This month'], ['all', 'All time'], ['custom', 'Custom']];
const ROLE_WORD = { engineer: 'Engineer', coordinator: 'Coordinator', lead: 'Team lead', manager: 'Manager', observer: 'Observer' };

function tabsFor(role, canEnter) {
  const t = [];
  // An observer or manager with Can enter visits (BEMMP 0118) gets the engineer's form too.
  if (role === 'engineer' || role === 'lead' || role === 'coordinator' || canEnter) t.push({ id: 'new', label: 'New entry', short: 'New' }, { id: 'calls', label: 'My entries', short: 'Mine' });
  if (role === 'lead' || role === 'manager' || role === 'observer') t.push({ id: 'dashboard', label: 'Team summary', short: 'Team' }, { id: 'report', label: 'Records', short: 'Records' });
  return t;
}

export default function CalibrationApp({ me, profile, narrow, switcher, onSignOut }) {
  const role = me?.role ?? 'engineer';
  const tabs = useMemo(() => tabsFor(role, !!me?.can_enter), [role, me?.can_enter]);
  const [tab, setTab] = useState(tabs[0].id);
  const [period, setPeriod] = useState({ id: 'month', from: '', to: '' });
  const [visits, setVisits] = useState(null);
  const [coords, setCoords] = useState(null);
  const [failed, setFailed] = useState(null);
  const [toast, setToast] = useState(null);

  // Each period's lists are kept, so going back to one is instant; an older answer never overwrites a newer choice.
  const cache = useRef(new Map());
  const ask = useRef(0);
  const [busy, setBusy] = useState(false);
  const reload = useCallback((fresh = true) => {
    const [from, to] = periodRange(period);
    const k = `${from}|${to}`;
    const hit = cache.current.get(k);
    if (hit) { setVisits(hit[0]); setCoords(hit[1]); }
    if (hit && !fresh) return Promise.resolve();
    const n = ++ask.current;
    setBusy(!hit);
    return Promise.all([loadCalList(from, to), loadCoordList(from, to)])
      .then(([v, c]) => {
        cache.current.set(k, [v ?? [], c ?? []]);
        if (n !== ask.current) return;
        setVisits(v ?? []); setCoords(c ?? []); setFailed(null); setBusy(false);
      })
      .catch((e) => { if (n === ask.current) { setFailed(e.message); setBusy(false); } });
  }, [period]);
  useEffect(() => {
    // All time is loaded behind This month, so the first switch is instant too.
    const [f, t] = periodRange({ id: 'all' });
    if (!cache.current.has(`${f}|${t}`)) Promise.all([loadCalList(f, t), loadCoordList(f, t)]).then(([v, c]) => cache.current.set(`${f}|${t}`, [v ?? [], c ?? []])).catch(() => {});
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }, [toast]);

  const mine = useMemo(() => ({ v: (visits ?? []).filter((e) => e.mine), c: (coords ?? []).filter((e) => e.mine) }), [visits, coords]);

  // Chosen engineers (the user, 14 Dec: "after that date filter add engineer filter ie check box, and need option to
  // save it as default, so even after logout/close, when opening only that eng data"): kept per person on this device.
  const engKey = `cal_eng_default_${profile?.id ?? me?.ecode ?? ''}`;
  const readEng = () => { try { const v = JSON.parse(localStorage.getItem(engKey) ?? 'null'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const [eng, setEng] = useState(readEng);
  const [engSaved, setEngSaved] = useState(readEng);
  const engIds = useMemo(() => new Set(eng.map((x) => x.id)), [eng]);
  const keyOf = (e) => e.employee_id ?? e.ecode;
  const shownVisits = useMemo(() => (visits && engIds.size ? visits.filter((e) => engIds.has(keyOf(e))) : visits), [visits, engIds]);
  const engineers = useMemo(() => {
    const m = new Map(eng.map((x) => [x.id, x]));
    for (const e of visits ?? []) if (!m.has(keyOf(e))) m.set(keyOf(e), { id: keyOf(e), name: e.name, ecode: e.ecode });
    return [...m.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [visits, eng]);
  const saveEng = () => { try { localStorage.setItem(engKey, JSON.stringify(eng)); } catch { /* memory only */ } setEngSaved(eng); setToast(eng.length ? `Saved: opens with ${eng.length} ${eng.length === 1 ? 'engineer' : 'engineers'}.` : 'Saved: opens with all engineers.'); };

  return (
    <div className="app">
      <ProjectMasthead profile={profile} narrow={narrow} sub={`Calibration · ${ROLE_WORD[role]}`} right={switcher} onSignOut={onSignOut} />
      <div className="shell">
        <SideNav tabs={tabs} active={tab} onSelect={setTab} onSignOut={onSignOut} signedIn={Boolean(profile)} profile={profile} showAccountControls={!narrow} />
        <div className="work">
          {toast && <div className="mt-toast" role="status">{toast}</div>}
          {tab === 'new' ? (
            role === 'coordinator'
              ? <CoordForm onDone={(m) => { setToast(m); setTab('calls'); reload(); }} />
              : <VisitForm me={profile} onDone={(m) => { setToast(m); setTab('calls'); reload(); }} />
          ) : failed ? (
            <div className="status-msg">
              <p>Calibration could not load just now.</p>
              <p className="status-detail">{failed}</p>
              <button type="button" className="mt-btn" onClick={reload}>Try again</button>
            </div>
          ) : !visits ? (
            <div className="status-msg"><div className="loader" aria-hidden="true" /></div>
          ) : (
            <div className={`tabview cal-view${busy ? ' cal-busy' : ''}`} key={tab}>
              <Period period={period} onChange={setPeriod}>
                {tab !== 'calls' && <EngPick all={engineers} value={eng} onChange={setEng} saved={engSaved} onSave={saveEng} />}
              </Period>
              {tab === 'calls' && (role === 'coordinator'
                ? <CoordTable rows={mine.c} own onChanged={reload} />
                : <VisitTable rows={mine.v} own profile={profile} onChanged={reload} label="my-entries" />)}
              {tab === 'dashboard' && <Summary visits={shownVisits} coords={coords} />}
              {tab === 'report' && <Records visits={shownVisits} coords={coords} period={period} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Engineers to show, ticked from a list with search; Save as default keeps the choice for the next opening. */
function EngPick({ all, value, onChange, saved, onSave }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', off);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  const on = new Set(value.map((x) => x.id));
  const w = q.trim().toLowerCase();
  const list = all.filter((p) => !w || `${p.name} ${p.ecode}`.toLowerCase().includes(w));
  const flip = (p) => onChange(on.has(p.id) ? value.filter((x) => x.id !== p.id) : [...value, p]);
  const same = JSON.stringify([...on].sort()) === JSON.stringify(saved.map((x) => x.id).sort());
  const label = !value.length ? 'All engineers' : value.length === 1 ? value[0].name : `${value.length} engineers`;
  return (
    <div className="cal-eng" ref={box}>
      <button type="button" className={`mt-select cal-eng-btn${value.length ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && (
        <div className="cal-eng-pop" role="dialog" aria-label="Engineers">
          <input className="mt-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or e-code" autoFocus />
          <div className="cal-eng-list">
            {list.map((p) => (
              <label key={p.id} className="cal-eng-row">
                <input type="checkbox" checked={on.has(p.id)} onChange={() => flip(p)} />
                <span>{p.name}</span><em>{p.ecode}</em>
              </label>
            ))}
            {!list.length && <p className="cal-eng-none">No engineer found</p>}
          </div>
          <div className="cal-eng-foot">
            <button type="button" className="mt-btn" disabled={!value.length} onClick={() => onChange([])}>Clear</button>
            <button type="button" className="mt-btn cal-eng-save" disabled={same} onClick={onSave}>{same && saved.length ? '✓ Saved as default' : 'Save as default'}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Period({ period, onChange, children }) {
  return (
    <div className="mt-period">
      <div className="cal-seg" role="radiogroup" aria-label="Period">
        {PERIODS.map(([id, w]) => (
          <button key={id} type="button" role="radio" aria-checked={period.id === id} className={period.id === id ? 'on' : ''} onClick={() => onChange({ ...period, id })}>{w}</button>
        ))}
      </div>
      {period.id === 'custom' && (
        <div className="mt-range">
          <label className="mt-field"><span>From</span><input type="date" className="mt-input" max={todayIst()} value={period.from} onChange={(e) => onChange({ ...period, from: e.target.value })} /></label>
          <label className="mt-field"><span>To</span><input type="date" className="mt-input" max={todayIst()} value={period.to} onChange={(e) => onChange({ ...period, to: e.target.value })} /></label>
        </div>
      )}
      {children}
    </div>
  );
}

/* Small drawn icons (stroke paths). */
const Ico = ({ d }) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const PIN = <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>;
const CHECK = <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 12.2l2.4 2.4 4.6-4.8" /></>;
const NOTE = <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 12h7M9 16h5" /></>;
const CAM = <><path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.4" /></>;
const GOV = <><path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" /></>;
const PVT = <><rect x="4" y="5" width="16" height="15" rx="1.5" /><path d="M12 9v6M9 12h6" /></>;
const TASK_ICON = {
  c: <><circle cx="12" cy="13" r="7" /><path d="M12 13l3.5-3.5M12 6V4M5 13H3M21 13h-2" /></>,
  q: <><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M9 12l2 2 4-4" /></>,
  v: <><path d="M4 12h3l2-5 3 10 2-5h6" /></>,
};
function Stepper({ value, onChange, label }) {
  // A typed number only, no − / + (the user, 2 Dec: "dont need plus or minus").
  return <input className="cal-count" inputMode="numeric" pattern="[0-9]*" aria-label={label} placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} />;
}

/* ── New visit (engineer, lead) ───────────────────────────────────────── */
const EMPTY = { bemmp: '', state: '', district: '', facility: '', newFacility: '', counts: {}, remark: '' };
const draftKey = 'bemmp-cal-draft';
function readDraft() { try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(draftKey) ?? 'null') }; } catch { return EMPTY; } }

function VisitForm({ me, onDone }) {
  const [fac, setFac] = useState(null);
  const [f, setF] = useState(readDraft);
  const [open, setOpen] = useState({});
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { loadCalFacilities().then(setFac).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { try { localStorage.setItem(draftKey, JSON.stringify(f)); } catch { /* memory only */ } }, [f]);

  const list = fac ?? [];
  const states = useMemo(() => [...new Set(list.filter((x) => x[0] === f.bemmp).map((x) => x[1]))].sort(), [list, f.bemmp]);
  const districts = useMemo(() => [...new Set(list.filter((x) => x[0] === f.bemmp && x[1] === f.state).map((x) => x[2]))].sort(), [list, f.bemmp, f.state]);
  const facilities = useMemo(() => list.filter((x) => x[0] === f.bemmp && x[1] === f.state && x[2] === f.district).map((x) => x[3]), [list, f.bemmp, f.state, f.district]);
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));
  const setCount = (k, v) => setF((o) => ({ ...o, counts: { ...o.counts, [k]: v.replace(/\D/g, '').slice(0, 4) } }));
  const isNew = f.facility === '__new__';
  const total = TASKS.reduce((t, x) => t + (Number(f.counts[`${x.key}_done`]) || 0), 0);
  const [preview, setPreview] = useState(null);
  useEffect(() => { if (!photo) { setPreview(null); return undefined; } const u = URL.createObjectURL(photo); setPreview(u); return () => URL.revokeObjectURL(u); }, [photo]);

  const submit = async () => {
    setErr(null);
    const facility = isNew ? f.newFacility.trim() : f.facility;
    if (!f.bemmp || !f.state || !f.district || !facility) { setErr('Choose the BEMMP, state, district and facility'); return; }
    const p = { bemmp: f.bemmp, state: f.state, district: f.district, facility, remark: f.remark };
    for (const t of TASKS) {
      p[`${t.key === 'v' ? 'v' : t.key}_done`] = f.counts[`${t.key}_done`] ?? '';
      if (t.exceptions) for (const [k] of EXCEPTIONS) p[`${t.key}_${k}`] = f.counts[`${t.key}_${k}`] ?? '';
    }
    if (!Object.keys(p).some((k) => /_(done|nw|nf|na|ber|oth)$/.test(k) && Number(p[k]) > 0)) { setErr('Enter at least one count'); return; }
    setBusy(true);
    try {
      if (photo) p.report_path = await uploadReport(me.id, photo);
      await submitVisit(p);
      try { localStorage.removeItem(draftKey); } catch { /* nothing kept */ }
      onDone(`Saved: ${facility}`);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="cal-form is-visit">
      <h2 className="cal-title">New visit</h2>
      {/* On a computer: where and the rest on the left, the counts on the right (the user, 2 Dec). */}
      <div className="cal-col cal-card">
      <h3 className="cal-sec"><Ico d={PIN} />Where</h3>
      <div className="cal-kind" role="radiogroup" aria-label="BEMMP">
        {[['Govt', 'Government', GOV], ['PVT', 'Private', PVT]].map(([b, w, d]) => (
          <button key={b} type="button" role="radio" aria-checked={f.bemmp === b} className={`is-${b.toLowerCase()}${f.bemmp === b ? ' on' : ''}`}
            onClick={() => setF((o) => ({ ...o, bemmp: b, state: '', district: '', facility: '', newFacility: '' }))}><Ico d={d} />{w}</button>
        ))}
      </div>
      <div className="cal-pair">
        <label className="cal-field"><span>State</span>
          <select className="mt-select" value={f.state} disabled={!f.bemmp || !fac} onChange={(e) => setF((o) => ({ ...o, state: e.target.value, district: '', facility: '' }))}>
            <option value="">Choose</option>{states.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="cal-field"><span>District</span>
          <select className="mt-select" value={f.district} disabled={!f.state} onChange={(e) => setF((o) => ({ ...o, district: e.target.value, facility: '' }))}>
            <option value="">Choose</option>{districts.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>
      <label className="cal-field"><span>Facility</span>
        <select className="mt-select" value={f.facility} disabled={!f.district} onChange={(e) => set('facility', e.target.value)}>
          <option value="">Choose</option>
          {facilities.map((s) => <option key={s} value={s}>{s}</option>)}
          {f.bemmp === 'PVT' && <option value="__new__">New private facility…</option>}
        </select>
      </label>
      {isNew && <label className="cal-field"><span>Facility name</span><input className="mt-input" value={f.newFacility} onChange={(e) => set('newFacility', e.target.value)} placeholder="Facility name" /></label>}
      </div>

      <div className="cal-col cal-card is-counts">
      <h3 className="cal-sec"><Ico d={CHECK} />What you did<span className="cal-total">{total} done</span></h3>
      {TASKS.map((t) => {
        const exc = t.exceptions && EXCEPTIONS.some(([k]) => Number(f.counts[`${t.key}_${k}`]) > 0);
        return (
          <div key={t.key} className={`cal-task is-${t.key}`}>
            <div className="cal-task-head">
              <span className="cal-task-ico"><Ico d={TASK_ICON[t.key]} /></span>
              <b>{t.name}</b>
              <Stepper label={`${t.name} done`} value={f.counts[`${t.key}_done`] ?? ''} onChange={(v) => setCount(`${t.key}_done`, v)} />
            </div>
            {t.exceptions && (open[t.key] || exc ? (
              <div className="cal-exc">
                {EXCEPTIONS.map(([k, w]) => (
                  <label key={k} className="cal-num is-small"><span>{w}</span>
                    <input inputMode="numeric" pattern="[0-9]*" className="mt-input" placeholder="0" value={f.counts[`${t.key}_${k}`] ?? ''} onChange={(e) => setCount(`${t.key}_${k}`, e.target.value)} />
                  </label>
                ))}
              </div>
            ) : (
              <button type="button" className="cal-link" onClick={() => setOpen((o) => ({ ...o, [t.key]: true }))}>+ Exceptions</button>
            ))}
          </div>
        );
      })}
      </div>

      <div className="cal-col cal-card is-foot">
      <h3 className="cal-sec"><Ico d={NOTE} />Report</h3>
      <label className="cal-field"><input className="mt-input" aria-label="Remark" value={f.remark} onChange={(e) => set('remark', e.target.value)} placeholder="Remark" /></label>
      <label className={`cal-photo${photo ? ' has' : ''}`}>
        {preview ? <img src={preview} alt="" /> : <span className="cal-photo-ico"><Ico d={CAM} /></span>}
        <span className="cal-photo-text"><b>{photo ? 'Service report added' : 'Service report photo'}</b><small>{photo ? 'Press to change' : 'Press to take or pick'}</small></span>
        {photo && <button type="button" className="cal-photo-x" aria-label="Remove photo" onClick={(e) => { e.preventDefault(); setPhoto(null); }}>×</button>}
        <input type="file" accept="image/*" hidden onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
      </label>
      {err && <p className="mt-err" role="alert">{err}</p>}
      <button type="button" className={`cal-submit${f.bemmp ? ` is-${f.bemmp.toLowerCase()}` : ''}`} disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Submit visit'}</button>
      </div>
    </div>
  );
}

/* ── Coordinator's day ────────────────────────────────────────────────── */
function CoordForm({ onDone }) {
  const [bemmp, setBemmp] = useState('');
  const [v, setV] = useState({});
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const fields = COORD_FIELDS.filter((x) => x.for.includes(bemmp));
  const submit = async () => {
    setErr(null);
    if (!bemmp) { setErr('Choose the BEMMP'); return; }
    if (!fields.some((x) => Number(v[x.key]) > 0)) { setErr('Enter at least one count'); return; }
    setBusy(true);
    try { await submitCoord({ bemmp, ...Object.fromEntries(fields.map((x) => [x.key, v[x.key] ?? ''])), remark }); onDone('Saved'); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="cal-form">
      <h2 className="cal-title">Today's work</h2>
      <div className="cal-seg cal-bemmp" role="radiogroup" aria-label="BEMMP">
        {['Govt', 'PVT'].map((b) => <button key={b} type="button" role="radio" aria-checked={bemmp === b} className={`is-${b.toLowerCase()}${bemmp === b ? ' on' : ''}`} onClick={() => setBemmp(b)}>{b === 'Govt' ? 'Government' : 'Private'}</button>)}
      </div>
      <div className="cal-grid">
        {fields.map((x) => (
          <label key={x.key} className="cal-num"><span>{x.label}</span>
            <input inputMode="numeric" pattern="[0-9]*" className="mt-input" placeholder="0" value={v[x.key] ?? ''} onChange={(e) => setV((o) => ({ ...o, [x.key]: e.target.value.replace(/\D/g, '').slice(0, 4) }))} />
          </label>
        ))}
      </div>
      {bemmp && <label className="cal-field"><input className="mt-input" aria-label="Remark" value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="Remark" /></label>}
      {err && <p className="mt-err" role="alert">{err}</p>}
      <button type="button" className="mt-btn mt-btn-primary mt-btn-wide" disabled={busy || !bemmp} onClick={submit}>{busy ? 'Saving…' : 'Submit'}</button>
    </div>
  );
}

/* ── Tables ───────────────────────────────────────────────────────────── */
const counts = (arr) => (arr ?? []).slice(1).map((x, i) => (Number(x) > 0 ? `${EXCEPTIONS[i][1]} ${x}` : null)).filter(Boolean).join(', ');

function useSorted(rows, initial) {
  const [sort, setSort] = useState(initial);
  const sorted = useMemo(() => {
    const [k, dir] = sort;
    // A visit keeps [done, exceptions…]; a person row keeps plain totals.
    const val = (r) => { const x = r[k]; return Array.isArray(x) ? Number(x[0]) || 0 : typeof x === 'number' ? x : ['c', 'q', 'v'].includes(k) ? Number(x) || 0 : (x ?? ''); };
    return [...rows].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  }, [rows, sort]);
  const th = (k, w, num) => (
    <th className={num ? 'mt-num' : undefined} aria-sort={sort[0] === k ? (sort[1] > 0 ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="th-sort" onClick={() => setSort(([s, d]) => [k, s === k ? -d : (num || k === 'at' ? -1 : 1)])}>{w}{sort[0] === k ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</button>
    </th>
  );
  return [sorted, th];
}

function VisitTable({ rows, own, profile, onChanged, showWho }) {
  const [sorted, th] = useSorted(rows, ['at', -1]);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const open = async (e) => { try { const u = await reportLink(e); if (u) window.open(u, '_blank', 'noopener'); } catch (x) { setErr({ id: e.id, m: x.message }); } };
  const addPhoto = async (e, file) => {
    setBusy(e.id); setErr(null);
    try { await setReport(e.id, await uploadReport(profile.id, file)); onChanged(); } catch (x) { setErr({ id: e.id, m: x.message }); }
    setBusy(null);
  };
  const remove = async (e) => {
    if (!window.confirm(`Delete the visit to ${e.facility} on ${dayText(dayIst(e.at))}? This cannot be undone.`)) return;
    setBusy(e.id); setErr(null);
    try { await deleteEntry(e.id, false); onChanged(); } catch (x) { setErr({ id: e.id, m: x.message }); setBusy(null); }
  };
  const [shown, setShown] = useState(100);
  if (!rows.length) return <p className="pm-empty">No visits in this period.</p>;
  return (
    <div className="panel mt-table-wrap">
      <table className="mt-table cal-table">
        <thead><tr>
          {th('at', 'Submitted')}{showWho && th('name', 'Name')}{th('bemmp', 'BEMMP')}{th('facility', 'Facility')}
          {th('c', 'Calibration', true)}{th('q', 'QA', true)}{th('v', 'Validation', true)}<th>Report</th>{own && <th aria-label="Delete" />}
        </tr></thead>
        <tbody>
          {sorted.slice(0, shown).map((e) => (
            <tr key={e.id}>
              <td className="mt-nowrap">{whenText(e.at)}</td>
              {showWho && <td>{e.name}<div className="mt-muted">{e.ecode}</div></td>}
              <td className={`cal-b is-${(e.bemmp||"").toLowerCase()}`}>{e.bemmp}</td>
              <td>{e.facility}<div className="mt-muted">{[e.district, e.state].filter(Boolean).join(', ')}{e.remark ? ` · ${e.remark}` : ''}</div></td>
              <td className="mt-num">{e.c?.[0] ?? '—'}{counts(e.c) && <div className="mt-muted">{counts(e.c)}</div>}</td>
              <td className="mt-num">{e.q?.[0] ?? '—'}{counts(e.q) && <div className="mt-muted">{counts(e.q)}</div>}</td>
              <td className="mt-num">{e.v ?? '—'}</td>
              <td>
                {e.report_path
                  ? <button type="button" className="cal-link" onClick={() => open(e)}>View</button>
                  : own ? <label className="cal-link">{busy === e.id ? 'Adding…' : 'Add'}<input type="file" accept="image/*" hidden onChange={(x) => x.target.files?.[0] && addPhoto(e, x.target.files[0])} /></label> : '—'}
                {err?.id === e.id && <p className="mt-err" role="alert">{err.m}</p>}
              </td>
              {own && <td><button type="button" className="cal-link is-red" disabled={busy === e.id} onClick={() => remove(e)}>Delete</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > shown && <button type="button" className="cal-link cal-more" onClick={() => setShown((x) => x + 200)}>Show more · {sorted.length - shown} left</button>}
    </div>
  );
}

function CoordTable({ rows, own, onChanged, showWho }) {
  const [sorted, th] = useSorted(rows, ['at', -1]);
  const [err, setErr] = useState(null);
  const remove = async (e) => {
    if (!window.confirm(`Delete this entry of ${dayText(dayIst(e.at))}? This cannot be undone.`)) return;
    try { await deleteEntry(e.id, true); onChanged(); } catch (x) { setErr({ id: e.id, m: x.message }); }
  };
  const [shown, setShown] = useState(100);
  if (!rows.length) return <p className="pm-empty">No entries in this period.</p>;
  return (
    <div className="panel mt-table-wrap">
      <table className="mt-table cal-table">
        <thead><tr>
          {th('at', 'Submitted')}{showWho && th('name', 'Name')}{th('bemmp', 'BEMMP')}
          {COORD_FIELDS.map((x) => <th key={x.key} className="mt-num">{x.label}</th>)}<th>Remark</th>{own && <th aria-label="Delete" />}
        </tr></thead>
        <tbody>
          {sorted.slice(0, shown).map((e) => (
            <tr key={e.id}>
              <td className="mt-nowrap">{whenText(e.at)}</td>
              {showWho && <td>{e.name}<div className="mt-muted">{e.ecode}</div></td>}
              <td className={`cal-b is-${(e.bemmp||"").toLowerCase()}`}>{e.bemmp}</td>
              {COORD_FIELDS.map((x) => <td key={x.key} className="mt-num">{e[x.key] ?? '—'}</td>)}
              <td>{e.remark ?? ''}</td>
              {own && <td><button type="button" className="cal-link is-red" onClick={() => remove(e)}>Delete</button>{err?.id === e.id && <p className="mt-err" role="alert">{err.m}</p>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > shown && <button type="button" className="cal-link cal-more" onClick={() => setShown((x) => x + 200)}>Show more · {sorted.length - shown} left</button>}
    </div>
  );
}

/* ── Team summary: counts and people, never one line per visit ───────── */
function Summary({ visits, coords }) {
  const [bemmp, setBemmp] = useState('');
  // A press on an engineer opens their visits and reports (the user, 2 Dec: "on click show their report also").
  const [who, setWho] = useState(null);
  const vs = visits.filter((e) => !bemmp || e.bemmp === bemmp);
  const tot = vs.reduce((t, e) => { const d = doneOf(e); t.c += d.c; t.q += d.q; t.v += d.v; t.x += excOf(e); return t; }, { c: 0, q: 0, v: 0, x: 0 });
  const people = useMemo(() => {
    const m = new Map();
    for (const e of vs) {
      const k = e.employee_id ?? e.ecode;
      const p = m.get(k) ?? { id: k, name: e.name, ecode: e.ecode, visits: 0, c: 0, q: 0, v: 0, x: 0, days: new Set(), last: e.at };
      const d = doneOf(e); p.visits += 1; p.c += d.c; p.q += d.q; p.v += d.v; p.x += excOf(e); p.days.add(dayIst(e.at));
      if (e.at > p.last) p.last = e.at;
      m.set(k, p);
    }
    return [...m.values()].map((p) => ({ ...p, days: p.days.size }));
  }, [vs]);
  const [sorted, th] = useSorted(people, ['c', -1]);
  const byState = useMemo(() => {
    const m = new Map();
    for (const e of vs) { const k = e.state || '—'; const o = m.get(k) ?? [0, 0, 0]; const d = doneOf(e); o[0] += d.c; o[1] += d.q; o[2] += d.v; m.set(k, o); }
    return [...m.entries()].map(([k, o]) => [k, o[0] + o[1] + o[2], o]).sort((a, b) => b[1] - a[1]);
  }, [vs]);
  const top = byState[0]?.[1] || 1;
  const cs = coords.filter((e) => !bemmp || e.bemmp === bemmp);
  // Office work per BEMMP type: each type's own tasks, totalled from that type's entries.
  const cgroups = ['Govt', 'PVT'].filter((b) => !bemmp || bemmp === b).map((b) => {
    const es = cs.filter((e) => e.bemmp === b);
    const rows = COORD_FIELDS.filter((x) => x.for.includes(b)).map((x) => [x.label, es.reduce((t, e) => t + (Number(e[x.key]) || 0), 0)]);
    return { b, rows, top: Math.max(1, ...rows.map((r) => r[1])), people: new Set(es.map((e) => e.ecode)).size };
  }).filter((g) => g.people > 0);

  const person = who && people.find((p) => p.id === who);
  if (person) {
    const theirs = vs.filter((e) => (e.employee_id ?? e.ecode) === who);
    return (
      <>
        <button type="button" className="cal-link cal-back" onClick={() => setWho(null)}>← All engineers</button>
        <h2 className="cal-title">{person.name} <span className="mt-muted">{person.ecode}</span></h2>
        <div className="cal-tiles">
          {[['Calibration', person.c], ['QA', person.q], ['Validation', person.v], ['Exceptions', person.x], ['Visits', person.visits], ['Days', person.days]].map(([w, n]) => (
            <div key={w} className="cal-tile"><span>{w}</span><b>{n.toLocaleString('en-IN')}</b></div>
          ))}
        </div>
        <VisitTable rows={theirs} />
      </>
    );
  }

  return (
    <>
      <div className="cal-seg cal-filter" role="radiogroup" aria-label="BEMMP">
        {[['', 'All'], ['Govt', 'Government'], ['PVT', 'Private']].map(([b, w]) => <button key={w} type="button" role="radio" aria-checked={bemmp === b} className={`${b ? `is-${b.toLowerCase()}` : ''}${bemmp === b ? ' on' : ''}`} onClick={() => setBemmp(b)}>{w}</button>)}
      </div>
      <div className="cal-tiles">
        {[['Calibration', tot.c, 'is-c', TASK_ICON.c], ['QA', tot.q, 'is-q', TASK_ICON.q], ['Validation', tot.v, 'is-v', TASK_ICON.v], ['Exceptions', tot.x, 'is-x', NOTE], ['Visits', vs.length, 'is-n', PIN], ['People', people.length, 'is-n', CHECK]].map(([w, n, k, d]) => (
          <div key={w} className={`cal-tile cal-stat ${k}`}><span className="cal-stat-ico"><Ico d={d} /></span><span>{w}</span><b>{n.toLocaleString('en-IN')}</b></div>
        ))}
      </div>
      <div className="cal-dash">
        <Trend vs={vs} />
        {byState.length > 0 && <States rows={byState} top={top} />}
      </div>
      {cgroups.length > 0 && (
        <div className="panel cal-panel">
          <div className="cal-panel-head"><h2>Office work by coordinators</h2><span className="mt-muted">{new Set(cs.map((e) => e.ecode)).size} people</span></div>
          <div className={`cal-office${cgroups.length > 1 ? ' is-two' : ''}`}>
            {cgroups.map((g) => (
              <div key={g.b} className={`cal-ogroup is-${g.b.toLowerCase()}`}>
                <div className="cal-ohead"><b>{g.b === 'Govt' ? 'Government' : 'Private'}</b><span>{g.people} people</span></div>
                {g.rows.map(([w, n]) => (
                  <div key={w} className="cal-orow">
                    <span>{w}</span><i><em style={{ width: `${(n / g.top) * 100}%` }} /></i><b>{n.toLocaleString('en-IN')}</b>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="panel mt-table-wrap">
        <table className="mt-table cal-table">
          <thead><tr>{th('name', 'Engineer')}{th('days', 'Days', true)}{th('visits', 'Visits', true)}{th('c', 'Calibration', true)}{th('q', 'QA', true)}{th('v', 'Validation', true)}{th('x', 'Exceptions', true)}{th('last', 'Last entry')}</tr></thead>
          <tbody>
            {sorted.map((p) => (
              <tr key={p.id} className="is-press" tabIndex={0} onClick={() => setWho(p.id)} onKeyDown={(e) => { if (e.key === 'Enter') setWho(p.id); }}>
                <td>{p.name}<div className="mt-muted">{p.ecode}</div></td>
                <td className="mt-num">{p.days}</td><td className="mt-num">{p.visits}</td>
                <td className="mt-num">{p.c}</td><td className="mt-num">{p.q}</td><td className="mt-num">{p.v}</td><td className="mt-num">{p.x}</td>
                <td className="mt-nowrap">{dayText(dayIst(p.last))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* Work per day: stacked Calibration / QA / Validation bars, the last 31 days shown (or the period's own days). */
function Trend({ vs }) {
  const days = useMemo(() => {
    const m = new Map();
    for (const e of vs) { const k = dayIst(e.at); const o = m.get(k) ?? [0, 0, 0]; const d = doneOf(e); o[0] += d.c; o[1] += d.q; o[2] += d.v; m.set(k, o); }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-31);
  }, [vs]);
  const [hover, setHover] = useState(null);
  if (!days.length) return null;
  const max = Math.max(1, ...days.map(([, o]) => o[0] + o[1] + o[2]));
  const h = days[hover ?? days.length - 1];
  return (
    <div className="panel cal-panel cal-trend">
      <div className="cal-panel-head"><h2>Per day</h2>
        <span className="cal-legend"><i className="is-c" />Calibration<i className="is-q" />QA<i className="is-v" />Validation</span></div>
      <div className="cal-trend-pick"><b>{dayText(h[0])}</b><span>{(h[1][0] + h[1][1] + h[1][2]).toLocaleString('en-IN')} done</span></div>
      <div className="cal-cols" onMouseLeave={() => setHover(null)}>
        {days.map(([d, o], i) => (
          <button key={d} type="button" className={`cal-colbar${i === (hover ?? days.length - 1) ? ' on' : ''}`} aria-label={`${dayText(d)}: ${o[0] + o[1] + o[2]}`}
            onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}>
            {hover === i && (
              <span className={`cal-tip${i > days.length / 2 ? ' is-left' : ''}`} role="tooltip">
                <b>{dayText(d)}</b>
                <span><i className="is-c" />Calibration<em>{o[0].toLocaleString('en-IN')}</em></span>
                <span><i className="is-q" />QA<em>{o[1].toLocaleString('en-IN')}</em></span>
                <span><i className="is-v" />Validation<em>{o[2].toLocaleString('en-IN')}</em></span>
              </span>
            )}
            <span style={{ height: `${((o[0] + o[1] + o[2]) / max) * 100}%` }}>
              <em className="is-v" style={{ flexGrow: o[2] }} /><em className="is-q" style={{ flexGrow: o[1] }} /><em className="is-c" style={{ flexGrow: o[0] }} />
            </span>
          </button>
        ))}
      </div>
      <div className="cal-axis"><span>{dayText(days[0][0])}</span><span>{dayText(days[days.length - 1][0])}</span></div>
    </div>
  );
}

/* States ranked: the top 5 beside the chart; Show all opens every state in a popup (the user, 2 Dec). */
function StateRows({ rows, top }) {
  return rows.map(([s, n, o], i) => (
    <div key={s} className="cal-srow">
      <span className="cal-rank">{i + 1}</span>
      <div className="cal-sbody">
        <div className="cal-sname"><span>{s}</span><b>{n.toLocaleString('en-IN')}</b></div>
        <div className="cal-split" style={{ width: `${Math.max(2, (n / top) * 100)}%` }}>
          <em className="is-c" style={{ flexGrow: o[0] }} /><em className="is-q" style={{ flexGrow: o[1] }} /><em className="is-v" style={{ flexGrow: o[2] }} />
        </div>
      </div>
    </div>
  ));
}
function States({ rows, top }) {
  const [all, setAll] = useState(false);
  return (
    <div className="panel cal-panel cal-states">
      <div className="cal-panel-head"><h2>By state</h2>
        {rows.length > 5 ? <button type="button" className="cal-link" onClick={() => setAll(true)}>Show all {rows.length}</button> : <span className="mt-muted">{rows.length} states</span>}</div>
      <StateRows rows={rows.slice(0, 5)} top={top} />
      {all && createPortal(
        <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setAll(false); }}>
          <div className="modal mt-modal cal-state-modal" role="dialog" aria-label="By state">
            <div className="modal-head cal-panel-head"><h2>By state · {rows.length}</h2><button type="button" className="cal-photo-x" aria-label="Close" onClick={() => setAll(false)}>×</button></div>
            <div className="modal-body"><StateRows rows={rows} top={top} /></div>
          </div>
        </div>, document.body,
      )}
    </div>
  );
}

/* ── Records: search, filter, sort, Excel ────────────────────────────── */
function Records({ visits, coords, period }) {
  const [kind, setKind] = useState('v');
  const [q, setQ] = useState('');
  const [bemmp, setBemmp] = useState('');
  const [state, setState] = useState('');
  const [err, setErr] = useState(null);
  const states = useMemo(() => [...new Set(visits.map((e) => e.state).filter(Boolean))].sort(), [visits]);
  const words = q.trim().toLowerCase();
  const hit = (e) => !words || [e.name, e.ecode, e.facility, e.district, e.state, e.remark].some((x) => String(x ?? '').toLowerCase().includes(words));
  const vs = visits.filter((e) => (!bemmp || e.bemmp === bemmp) && (!state || e.state === state) && hit(e));
  const cs = coords.filter((e) => (!bemmp || e.bemmp === bemmp) && hit(e));
  const download = async () => {
    setErr(null);
    const [from, to] = periodRange(period);
    try { await exportExcel(kind === 'v' ? vs : [], kind === 'c' ? cs : [], `${from ?? 'all'}${to ? `-to-${to}` : ''}`); } catch (e) { setErr(e.message); }
  };
  return (
    <>
      <div className="cal-toolbar">
        <div className="cal-seg" role="radiogroup" aria-label="Which">
          <button type="button" role="radio" aria-checked={kind === 'v'} className={kind === 'v' ? 'on' : ''} onClick={() => setKind('v')}>Engineers · {vs.length}</button>
          <button type="button" role="radio" aria-checked={kind === 'c'} className={kind === 'c' ? 'on' : ''} onClick={() => setKind('c')}>Coordinators · {cs.length}</button>
        </div>
        <input className="mt-input cal-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, e-code, facility" />
        <select className="mt-select" value={bemmp} onChange={(e) => setBemmp(e.target.value)} aria-label="BEMMP"><option value="">All BEMMP</option><option value="Govt">Government</option><option value="PVT">Private</option></select>
        {kind === 'v' && <select className="mt-select" value={state} onChange={(e) => setState(e.target.value)} aria-label="State"><option value="">All states</option>{states.map((s) => <option key={s}>{s}</option>)}</select>}
        <span className="cal-excel"><button type="button" className="mt-btn" onClick={download}>Excel</button>{err && <p className="mt-err" role="alert">{err}</p>}</span>
      </div>
      {kind === 'v' ? <VisitTable rows={vs} showWho /> : <CoordTable rows={cs} showWho />}
    </>
  );
}
