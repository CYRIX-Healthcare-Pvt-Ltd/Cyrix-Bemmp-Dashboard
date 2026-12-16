import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SideNav from './SideNav.jsx';
import Picker from './Picker.jsx';
import { ProjectMasthead } from './ProjectHome.jsx';
import { supabase } from '../data/supabase.js';
import {
  loadOtsMe, setTestRole, loadList, loadOne, raise, accept, pickList, toTl, toEng, scopeBack, cancel, work, complete, bill,
  KINDS, kindName, ROLES, SALES_SPARE_STEPS, sendBack, resend, ROLE_NAME, STEPS, roleOfStep, SUBS, subName, statusOf, toneOf, ACTIONS, FILE_KIND,
  dayText, whenText, spanText, periodRange, money, person, uploadFile, fileUrl,
} from '../data/ots.js';
import { DISTRICTS, STATES } from '../data/indiaDistricts.js';
import { QtRequestSheet, SpareCards, PhotoAdd, blankSpare } from './Quotation.jsx';
import { accept as qtAccept, statusOf as qtStatus, stepOf as qtStepOf, roleOfStep as qtRoleOfStep, workOf as qtWorkOf } from '../data/quotation.js';
const qtRoleOf = (s) => (SALES_SPARE_STEPS.has(s) ? 'sales_coordinator' : qtRoleOfStep(s));
import '../medtronic.css';
import '../pm.css';
import '../quotation.css';
import '../ots.css';

/**
 * OTS · One time service (the user, 10 Dec 2026), in the Quotation tracker's design: a To accept / With you list,
 * a big Accept on each card, the step's form inside the OTS, the role colours, every decision asked first and every
 * result with OK only. A test login acts as any role from the row at the top, so one login walks the whole flow.
 */

const PERIODS = [['all', 'All time'], ['month', 'This month'], ['custom', 'Custom']];
const EXCEL = '.xlsx,.xls,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';
const REPORT = 'image/*,application/pdf';
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* the draft is only lost on reload */ } },
};
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16)));

/** Who raises an OTS: a Sales engineer, and a Sales coordinator too (the user, 10 Dec). */
const RAISES = ['sales_engineer', 'sales_coordinator'];
/** An OTS's spare requests (Quotation tracker requests, 0114) waiting for me put the OTS in my lists too. */
const sparesMine = (r) => (r.spares ?? []).filter((x) => x.mine && !x.done);
const isMine = (r) => (r.mine && !r.done) || sparesMine(r).length > 0;
const isWaiting = (r) => (r.mine && !r.done && !r.accepted_at) || sparesMine(r).some((x) => !x.accepted_at);
/** What waits in each role: open OTS steps and their spares' steps, for Test as (the user, 10 Dec: "in which role it is
    pending, highligh it so in demo it is easy"). */
const waitingByRole = (list) => {
  const n = {};
  const add = (role) => { if (role) n[role] = (n[role] ?? 0) + 1; };
  for (const r of list ?? []) {
    if (!r.done) add(roleOfStep(r.step));
    for (const x of r.spares ?? []) if (!x.done) add(qtRoleOf(x.step));
  }
  return n;
};

function tabsFor(me) {
  const t = [{ id: 'requests', label: 'Requests', short: 'Requests' }];
  if (RAISES.includes(me.role)) t.push({ id: 'new', label: 'New OTS', short: 'New' });
  return t;
}

export default function OtsApp({ me: meIn, qtMe, profile, narrow, switcher, onSignOut }) {
  const [me, setMe] = useState(meIn);
  const [tab, setTabRaw] = useState(() => {
    const t = new URL(window.location.href).searchParams.get('tab');
    return t && tabsFor(meIn).some((x) => x.id === t) ? t : 'requests';
  });
  const setTab = (t) => {
    setTabRaw(t);
    const u = new URL(window.location.href); u.searchParams.set('tab', t);
    window.history.replaceState(null, '', u);
  };
  const [period, setPeriod] = useState({ id: 'all', from: '', to: '' });
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(null);
  const [openId, setOpenId] = useState(() => new URLSearchParams(window.location.search).get('ots'));
  const [spareId, setSpareId] = useState(() => new URLSearchParams(window.location.search).get('qr'));
  const [toast, setToast] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [view, setView] = useState(null);

  const reload = useCallback(() => {
    const [from, to] = periodRange(period);
    // Test as may have been changed on another device: the pills follow the role the server has.
    if (meIn?.test) loadOtsMe().then((m) => { if (m) setMe((o) => (o.role === m.role ? o : m)); }).catch(() => {});
    return loadList(from, to).then((l) => { setList(l ?? []); setFailed(null); }).catch((e) => setFailed(e.message));
  }, [period, meIn?.test]);
  useEffect(() => {
    setView(null);
    if (!tabsFor(me).some((x) => x.id === tab)) setTab('requests');
  }, [me.role]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    reload();
    const check = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const tick = setInterval(() => setNow(Date.now()), 30000);
    return () => { window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); clearInterval(tick); };
  }, [reload]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const open = (id, spare = null) => {
    setOpenId(id); setSpareId(spare);
    const u = new URL(window.location.href);
    if (id) u.searchParams.set('ots', id); else u.searchParams.delete('ots');
    if (id && spare) u.searchParams.set('qr', spare); else u.searchParams.delete('qr');
    window.history.replaceState(null, '', u);
  };
  const openSpare = (spare) => open(openId, spare);

  // A test login plays each role in turn (0112: ots_test_as).
  const [switching, setSwitching] = useState(false);
  const switchRole = async (role) => {
    setSwitching(true);
    try {
      await setTestRole(role);
      const m = await loadOtsMe();
      if (m) setMe(m);
      setView(null);
      if (m && !tabsFor(m).some((x) => x.id === tab)) setTab('requests');
      await reload();
    } catch (e) { setToast(e.message); } finally { setSwitching(false); }
  };

  const tabs = tabsFor(me);
  const mine = list?.filter(isMine) ?? [];
  const waiting = useMemo(() => waitingByRole(list), [list]);
  const acts = me.role !== 'viewer' && (me.role !== 'sales_engineer' || mine.length > 0);
  // The tracker's sheet of a spare: the tracker profile, with a test login's Test as role in place of its tracker role
  // (0115: Henry - Test plays every role, Purchase and PV included).
  const qtUser = useMemo(() => ({ ...(qtMe ?? {}), id: qtMe?.id ?? me.id, role: me.test ? me.role : qtMe?.role ?? me.role }), [qtMe, me]);
  const sub = `OTS · ${ROLE_NAME[me.role] ?? ''}${list && acts ? ` · ${mine.length} to do` : ''}`;
  const done = (msg) => { setToast(msg); reload(); };

  return (
    <div className="app qt-app ots-app">
      <ProjectMasthead profile={profile} narrow={narrow} sub={sub}
                       right={<div className="qt-head-right"><Bell onOpen={open} />{switcher}</div>} onSignOut={onSignOut} />
      <div className="shell">
        <SideNav tabs={tabs.map((t) => ({ ...t, label: t.id === 'requests' && mine.length && acts ? `${t.label} · ${mine.length}` : t.label }))}
                 active={tab} onSelect={(t) => { setView(null); setTab(t); }} onSignOut={onSignOut} signedIn={Boolean(profile)} profile={profile}
                 roleLabel={ROLE_NAME[me.role] ?? null} showAccountControls={!narrow} />
        <div className="work">
          {toast && <div className="mt-toast" role="status">{toast}</div>}
          {me.test && <TestAs role={me.role} waiting={waiting} busy={switching} onChange={switchRole} />}
          {failed ? (
            <div className="status-msg">
              <p>OTS could not load just now.</p>
              <p className="status-detail">{failed}</p>
              <button type="button" className="mt-btn" onClick={reload}>Try again</button>
            </div>
          ) : !list ? (
            <div className="status-msg"><div className="loader" aria-hidden="true" /></div>
          ) : (
            <div className="tabview" key={`${tab}-${me.role}`}>
              {tab === 'requests' && <Work me={me} list={list} mine={mine} now={now} period={period} setPeriod={setPeriod} onOpen={open} onDone={done} view={view} setView={setView} />}
              {tab === 'new' && <RaiseForm me={me} onDone={(m) => { done(m); setView(me.role === 'sales_coordinator' ? 'others' : null); setTab('requests'); }} />}
            </div>
          )}
        </div>
      </div>
      {openId && <Sheet key={`${openId}-${me.role}`} id={openId} me={me} now={now} onClose={() => open(null)} onChanged={done}
                        qtUser={qtUser} profile={profile} spareId={spareId} onSpare={openSpare}
                        onFinished={() => { open(null); reload(); }} />}
    </div>
  );
}

/* ================================================================ bits == */

const Icon = ({ d, size = 18 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const I = {
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  hourglass: <><path d="M7 4h10M7 20h10" /><path d="M8 4c0 4 8 4 8 8s-8 4-8 8M16 4c0 4-8 4-8 8s8 4 8 8" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  down: <><path d="M12 4v11M8 11l4 4 4-4" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  doc: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>,
  phone: <path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z" />,
  wrench: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
  box: <><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" /><path d="M12 22V12M3.3 7l8.7 5 8.7-5M7.5 4.27l9 5.15" /></>,
  inspect: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3M8 11l2 2 4-4" /></>,
  clipboard: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01" /></>,
};
/** Type of service: repair a wrench, installation a box, inspection a magnifier with a tick, asset scoping a list (the user, 10 Dec). */
const KIND_ICON = { service: I.wrench, installation: I.box, inspection: I.inspect, scoping: I.clipboard };

function gapLabel(ms) {
  const MIN = 60000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
  if (!Number.isFinite(ms) || ms < MIN) return '<1m';
  const d = Math.floor(ms / DAY); const h = Math.floor((ms % DAY) / HOUR); const m = Math.floor((ms % HOUR) / MIN);
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

const Field = ({ label, children, wide, bad }) => <label className={`pm-in${wide ? ' qt-wide' : ''}${bad ? ' is-bad' : ''}`}><span>{label}</span>{children}</label>;
const Group = ({ label, children, bad }) => <div className={`pm-in${bad ? ' is-bad' : ''}`}><span>{label}</span>{children}</div>;

/** Rupees with Indian commas while typing; the number itself is what is kept. */
const commas = (x) => {
  if (x === '' || x == null) return '';
  const [a, b] = String(x).split('.');
  return `${a === '' ? '0' : Number(a).toLocaleString('en-IN')}${b !== undefined ? `.${b}` : ''}`;
};
function MoneyInput({ value, onChange, ...rest }) {
  return (
    <input type="text" inputMode="decimal" autoComplete="off" value={commas(value)} {...rest}
           onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, '').replace(/^(\d*\.\d{0,2}).*$/, '$1'))} />
  );
}

/** A form's values and its boxes in red: a box leaves the red when it is changed. */
function useForm(initial) {
  const [v, setV] = useState(initial);
  const [bad, setBad] = useState(() => new Set());
  const set = (k, x) => {
    setV((o) => ({ ...o, [k]: x }));
    setBad((b) => { if (!b.has(k)) return b; const n = new Set(b); n.delete(k); return n; });
  };
  /** [[ok, key, message], …]: every missing box red at once; true when nothing is missing. */
  const check = (rules, show) => {
    const miss = rules.filter(([ok]) => !ok);
    setBad(new Set(miss.map(([, k]) => k)));
    if (!miss.length) return true;
    show(miss.length === 1 ? miss[0][2] : `Fill the ${miss.length} boxes in red.`);
    return false;
  };
  return { v, set, setV, bad, check, clearBad: () => setBad(new Set()) };
}

function Err({ text, at }) {
  if (!text) return null;
  return <p className="mt-err qt-err" role="alert" ref={at}>{text}</p>;
}

/** An error shown where the button is, and scrolled to with the first red box (the user's rule). */
function useErr() {
  const [err, setErr] = useState(null);
  const at = useRef(null);
  const show = (e) => {
    setErr(e?.message ?? e);
    setTimeout(() => {
      const root = at.current?.closest('.qt-action, .pm-form');
      const first = root?.querySelector('.pm-in.is-bad');
      (first ?? at.current)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first?.querySelector('input:not([type=hidden]), textarea')?.focus({ preventScroll: true });
    }, 40);
  };
  return [err, show, () => setErr(null), at];
}

/** Every decision asks first (the user's rule): what, which OTS, where it goes. */
function Confirm({ title, lines, ok = 'Yes', no = 'Cancel', tone, busy, err, onOk, onCancel }) {
  return createPortal(
    <div className="modal-scrim qt-scrim-top" role="presentation" onClick={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className="modal mt-modal" role="dialog" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2></div>
        <div className="modal-body">
          {lines.filter(Boolean).map((l, i) => <p key={i} className="pm-confirm-line">{l}</p>)}
          {err && <p className="mt-err" role="alert">{err}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="mt-btn" onClick={onCancel} disabled={busy}>{no}</button>
          <button type="button" className={`mt-btn mt-btn-primary${tone === 'bad' ? ' qt-btn-bad' : ''}`} onClick={onOk} disabled={busy}>{busy ? 'Please wait…' : ok}</button>
        </div>
      </div>
    </div>, document.body);
}

/** A result: OK only, never a cross (the user's rule). */
function Notice({ title, onOk }) {
  return createPortal(
    <div className="modal-scrim qt-scrim-top" role="presentation">
      <div className="modal mt-modal qt-notice" role="alertdialog" aria-label={title}>
        <div className="modal-body"><span className="qt-notice-tick"><Icon d={I.check} size={26} /></span><p>{title}</p></div>
        <div className="modal-foot"><button type="button" className="mt-btn mt-btn-primary" onClick={onOk} autoFocus>OK</button></div>
      </div>
    </div>, document.body);
}

/** A press that asks first, then runs; the error stays in the box. */
function useAsk() {
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const box = ask && (
    <Confirm {...ask} busy={busy} err={err} onCancel={() => { setAsk(null); setErr(null); }}
             onOk={async () => {
               setBusy(true); setErr(null);
               try { const m = await ask.run(); setAsk(null); ask.after?.(m); } catch (e) { setErr(e.message); } finally { setBusy(false); }
             }} />
  );
  return [setAsk, box];
}

function PeriodBar({ period, setPeriod }) {
  return (
    <div className="mt-period">
      <div className="segmented" role="tablist" aria-label="Period">
        {PERIODS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={period.id === id} onClick={() => setPeriod((p) => ({ ...p, id }))}>{label}</button>
        ))}
      </div>
      {period.id === 'custom' && (
        <div className="mt-range">
          <label className="mt-field"><span>From</span><input type="date" value={period.from} max={period.to || undefined} onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))} /></label>
          <label className="mt-field"><span>To</span><input type="date" value={period.to} min={period.from || undefined} onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))} /></label>
        </div>
      )}
    </div>
  );
}

function Search({ value, onChange, placeholder }) {
  return (
    <div className="field-search mt-search qt-search">
      <Icon d={I.search} size={16} />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

const hay = (r) => [r.no, r.hospital, r.district, r.state, r.equipment, r.make, r.model, r.serial, r.contact_name, r.raised_name, r.raised_code,
  r.tl_name, r.eng_name, r.coord_name, r.sales_coord_name, kindName(r.kind), statusOf(r), ...(r.spares ?? []).flatMap((x) => [x.no, x.spare])]
  .filter(Boolean).join(' ').toLowerCase();
const matches = (r, q) => q.trim().toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay(r).includes(w));

/** The row a test login switches roles in (test logins only). */
function TestAs({ role, waiting = {}, busy, onChange }) {
  return (
    <div className="ots-as" role="group" aria-label="Test as">
      <span className="ots-as-label">Test as</span>
      {ROLES.map(([id, label]) => {
        const n = waiting[id] ?? 0;
        return (
          <button key={id} type="button" data-role={id} data-waiting={n > 0 || undefined} aria-pressed={role === id} disabled={busy}
            aria-label={n ? `${label}, ${n} waiting` : label} onClick={() => role !== id && onChange(id)}>
            {label}{n > 0 && <span className="ots-as-n" aria-hidden="true">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================== bell == */

function Bell({ onOpen }) {
  const [msgs, setMsgs] = useState([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => supabase?.rpc('my_app_messages', { p_app: 'bemmp' }).then(({ data }) => setMsgs((data ?? []).filter((m) => /[?&]ots=/.test(m.url ?? '')))), []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const unread = msgs.filter((m) => m.unread).length;
  const toggle = () => {
    setOpen((o) => !o);
    if (!open && unread) supabase.rpc('mark_app_messages_read', { p_app: 'bemmp' }).then(() => setMsgs((m) => m.map((x) => ({ ...x, unread: false }))));
  };
  return (
    <div className="qt-bell">
      <button type="button" className="icon-toggle" onClick={toggle} aria-label="Messages">
        <Icon d={I.bell} />{unread > 0 && <span className="qt-bell-n">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && createPortal(
        <div className="qt-bell-scrim" onClick={() => setOpen(false)} role="presentation">
          <div className="qt-bell-list" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Messages">
            <h3>Messages</h3>
            {!msgs.length ? <p className="empty-inline">No messages.</p> : (
              <ul>{msgs.map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => { setOpen(false); const q = new URL(m.url ?? '', window.location.origin).searchParams; if (q.get('ots')) onOpen(q.get('ots'), q.get('qr')); }}>
                    <strong>{m.title}</strong><span>{m.body}</span><time>{whenText(m.created_at)}</time>
                  </button>
                </li>
              ))}</ul>
            )}
          </div>
        </div>, document.body)}
    </div>
  );
}

/* ============================================================== cards == */

function Badge({ r }) {
  return <span className="qt-badge" data-tone={toneOf(r)}>{statusOf(r)}</span>;
}

/** Nobody has accepted the step yet: amber, with how long it has waited. */
function PendingChip({ r, now, withRole }) {
  if (r.done || r.accepted_at || !STEPS[r.step]?.who) return null;
  return (
    <span className="qt-pending-chip">
      <Icon d={I.hourglass} size={12} />Accept pending · {withRole ? STEPS[r.step].who : gapLabel(now - Date.parse(r.step_since))}
    </span>
  );
}

/** How long it has been with me since I accepted it. */
function Since({ r, now }) {
  if (!r.mine || !r.accepted_at || r.done) return null;
  return <span className="qt-clock" data-tone="good"><Icon d={I.clock} size={14} />{spanText((now - Date.parse(r.accepted_at)) / 1000)}</span>;
}

/** The person it was sent to; a Service or Sales coordinator step is anybody of the role, which the status already says. */
const waitName = (r) => ({ tl: r.tl_name, eng: r.eng_name }[r.step] ?? null);

function nextLabel(r) {
  if (r.step === 'coord') return r.kind === 'scoping' ? 'Send the Excel back' : 'Send to Team Lead';
  return { back: 'Correct and send again', tl: 'Assign engineer', eng: 'Update', bill: 'Billing' }[r.step] ?? 'Open';
}

const what = (r) => [r.equipment, r.make, r.model].filter(Boolean).join(' · ');

function Card({ r, now, onOpen, onDone }) {
  const [ask, box] = useAsk();
  const waiting = r.mine && !r.accepted_at;
  const spares = sparesMine(r);
  return (
    <li className="qt-card" data-tone={toneOf(r)} data-role={r.done ? undefined : roleOfStep(r.step) ?? undefined}>
      <button type="button" className="qt-card-body" onClick={() => onOpen(r.id)}>
        <span className="qt-card-top"><span className="qt-no">{r.no}</span><Badge r={r} /><PendingChip r={r} now={now} /><Since r={r} now={now} /></span>
        <span className="qt-card-spare">{r.hospital}<b> · {r.district}</b></span>
        {/* The status: the badge above on a computer, at the start of this line on a phone (as the tracker's cards). */}
        <span className="qt-card-line"><span className="qt-card-step">{statusOf(r)} · </span>{kindName(r.kind)}{what(r) ? ` · ${what(r)}` : ''}</span>
        {/* Who, never the role again: the status already names it (the user's rule: nothing said twice). */}
        {!r.mine && !r.done && (r.accepted_at
          ? <span className="qt-card-with">Accepted by <b>{r.accepted_name}</b></span>
          : waitName(r) && <span className="qt-card-with">Waiting for <b>{waitName(r)}</b> to accept</span>)}
        <span className="qt-card-foot">{person(r.raised_name, r.raised_code)} · {dayText(r.created_at)}</span>
      </button>
      {waiting && (
        <div className="qt-card-acts">
          <button type="button" className="mt-go qt-accept" onClick={() => ask({
            title: `Accept ${r.no}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, `Raised by ${person(r.raised_name, r.raised_code)}`], ok: 'Accept',
            run: () => accept(r.id), after: (m) => { onDone(m); onOpen(r.id); },
          })}>Accept</button>
        </div>
      )}
      {r.mine && r.accepted_at && <div className="qt-card-acts"><button type="button" className="mt-btn qt-next" onClick={() => onOpen(r.id)}>{nextLabel(r)}</button></div>}
      {spares.map((x) => (
        <div key={x.id} className="qt-card-acts ots-card-spare" data-role={qtRoleOf(x.step) ?? undefined}>
          {x.accepted_at
            ? <button type="button" className="mt-btn qt-next" onClick={() => onOpen(r.id, x.id)}>{x.no} · {qtWorkOf(x.step)}</button>
            : <button type="button" className="mt-go qt-accept" onClick={() => ask({
                title: `Accept ${x.no}?`, lines: [`${x.spare} × ${x.qty}`, qtStatus(x)], ok: 'Accept',
                run: () => qtAccept([x.id]), after: () => { onDone(`${x.no} accepted.`); onOpen(r.id, x.id); },
              })}>Accept {x.no}</button>}
        </div>
      ))}
      {box}
    </li>
  );
}

/* ============================================================ requests == */

const EMPTY = { accept: 'Nothing to accept.', mine: 'Nothing with you.', others: 'Nothing with others.', open: 'No open OTS.', done: 'Nothing closed.', all: 'No OTS yet.' };

/** One Requests tab, as the tracker's: To accept · With you · With others · Closed · All (Open · Closed · All for a Sales engineer). */
function Work({ me, list, mine, now, period, setPeriod, onOpen, onDone, view, setView }) {
  const [q, setQ] = useState('');
  const watcher = me.role === 'viewer' || me.role === 'sales_engineer';
  const waiting = isWaiting;
  const nWait = mine.filter(waiting).length;
  const nWork = mine.length - nWait;
  const nOthers = list.filter((r) => !r.done && !isMine(r)).length;
  const nOpen = list.filter((r) => !r.done).length;
  // A Sales engineer watches, and answers for the customer when a spare's quotation comes (0114).
  const views = watcher
    ? [...(mine.length ? [['accept', 'To accept', nWait], ['mine', 'With you', nWork]] : []), ['open', 'Open', nOpen], ['done', 'Closed'], ['all', 'All']]
    : [['accept', 'To accept', nWait], ['mine', 'With you', nWork], ['others', 'With others', nOthers], ['done', 'Closed'], ['all', 'All']];
  const v0 = view ?? (nWait ? 'accept' : watcher ? (nWork ? 'mine' : 'open') : 'mine');
  const v = views.some(([id]) => id === v0) ? v0 : watcher ? 'open' : 'mine';
  const shown = useMemo(() => {
    let xs = v === 'accept' ? mine.filter(waiting) : v === 'mine' ? mine.filter((r) => !waiting(r))
      : v === 'others' ? list.filter((r) => !r.done && !isMine(r)) : v === 'open' ? list.filter((r) => !r.done)
        : v === 'done' ? list.filter((r) => r.done) : list;
    if (q.trim()) xs = xs.filter((r) => matches(r, q));
    // What waits with you: the longest waiting first; everything else newest first.
    return [...xs].sort((a, b) => (v === 'accept' || v === 'mine'
      ? Date.parse(sinceOf(a)) - Date.parse(sinceOf(b))
      : String(b.created_at).localeCompare(String(a.created_at))));
  }, [v, list, mine, q]);
  return (
    <div className="qt-work">
      <div className="qt-views-row">
        <div className="segmented qt-views" role="tablist" aria-label="Requests">
          {views.map(([id, label, n]) => (
            <button key={id} type="button" role="tab" aria-selected={v === id} data-view={id} data-hot={n ? 'true' : undefined}
                    onClick={() => setView(id)}><i aria-hidden="true" />{label}{n != null ? <b> {n}</b> : null}</button>
          ))}
        </div>
        <PeriodBar period={period} setPeriod={setPeriod} />
      </div>
      <div className="qt-views-pick">
        <Picker value={v} title="Requests" onChange={setView}
                options={views.map(([id, label, n]) => ({ value: id, label: <span className="qt-view-opt" data-view={id}><i aria-hidden="true" />{label}{n != null ? <b> · {n}</b> : null}</span> }))} />
      </div>
      <div className="mt-filters qt-filters"><Search value={q} onChange={setQ} placeholder="OTS no, hospital, equipment, person" /></div>
      {!shown.length ? <p className="empty-inline pm-empty">{EMPTY[v]}</p> : (
        <ul className="qt-cards">{shown.map((r) => <Card key={r.id} r={r} now={now} onOpen={onOpen} onDone={onDone} />)}</ul>
      )}
    </div>
  );
}

/** Since when it has waited with me: the OTS's own step, else its spare's. */
const sinceOf = (r) => { const x = sparesMine(r)[0]; return r.mine && !r.done ? r.accepted_at ?? r.step_since : x?.accepted_at ?? x?.step_since ?? r.step_since; };

/* =============================================================== sheet == */

function Sheet({ id, me, now, onClose, onChanged, onFinished, qtUser, profile, spareId, onSpare }) {
  const [r, setR] = useState(undefined);
  const [notice, setNotice] = useState(null);
  const load = useCallback(() => loadOne(id).then((x) => setR(x ?? null)).catch(() => setR(null)), [id]);
  useEffect(() => { load(); }, [load]);
  const spareOpen = useRef(spareId); spareOpen.current = spareId;
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && !spareOpen.current) onClose(); };
    document.addEventListener('keydown', esc);
    const was = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = was; };
  }, [onClose]);
  const changed = (msg) => { onChanged(msg); load(); };
  const ownCancel = r && RAISES.includes(me.role) && r.raised_by === me.id && r.step === 'coord' && !r.accepted_at;

  return (
    <div className="mt-scrim" onClick={onClose}>
      <div className="mt-sheet qt-sheet" role="dialog" aria-modal="true" aria-label={r?.no ?? 'OTS'} onClick={(e) => e.stopPropagation()}>
        <header className="mt-sheet-head">
          <div className="mt-sheet-title">
            {r && <span className="qt-card-top"><Badge r={r} /><PendingChip r={r} now={now} withRole /><Since r={r} now={now} /></span>}
            <h2>{r?.no ?? ' '}</h2>
            {r && <p>{kindName(r.kind)} · {r.hospital}, {r.district}</p>}
          </div>
          <div className="qt-sheet-acts">
            <button type="button" className="mt-sheet-x" onClick={onClose} aria-label="Close"><Icon d={I.x} size={20} /></button>
          </div>
        </header>
        <div className="mt-sheet-body">
          {r === undefined ? <div className="loader" aria-hidden="true" /> : r === null ? <p>This OTS is not one you can see.</p> : (
            <div className="qt-sheet-cols" data-acting={r.mine ? 'true' : undefined}>
              <div className="qt-sheet-col">
                {r.mine && <Action r={r} onDone={changed} onFinish={setNotice} />}
                {ownCancel && (
                  <section className="qt-action" data-role={me.role}>
                    <p className="qt-action-title">Not accepted yet</p>
                    <CancelBox r={r} onDone={setNotice} />
                  </section>
                )}
                {/* The box above already says it is not accepted yet (nothing said twice). */}
                {!r.mine && !r.done && !ownCancel && (
                  <p className="qt-with">{r.accepted_at
                    ? `With ${STEPS[r.step]?.who} · ${r.accepted_name} accepted ${whenText(r.accepted_at)}`
                    : `Sent to ${STEPS[r.step]?.who} ${whenText(r.step_since)} · not accepted yet`}</p>
                )}
                {r.step === 'cancelled' && r.cancel_note && <p className="qt-closed-note">Cancelled: {r.cancel_note}</p>}
                <Spares r={r} onOpen={onSpare} />
                <Flow r={r} />
                {!r.mine && <Facts r={r} now={now} />}
              </div>
              <div className="qt-sheet-col">
                {r.mine && <Facts r={r} now={now} />}
                <Files r={r} />
                <Timeline r={r} />
              </div>
            </div>
          )}
        </div>
      </div>
      {notice && <Notice title={notice} onOk={onFinished} />}
      {/* A spare is the tracker's own request: its sheet and forms on top (0114). */}
      {spareId && <QtRequestSheet id={spareId} me={qtUser} profile={profile} onClose={() => { onSpare(null); load(); }} onChanged={changed} />}
    </div>
  );
}

/** The spare requests of this OTS: each opens in the Quotation tracker's own sheet. */
function Spares({ r, onOpen }) {
  if (!r.spares?.length) return null;
  return (
    <section className="mt-card-block ots-spares">
      <span className="mt-block-label">Spare requests</span>
      <ul className="ots-spare-list">
        {r.spares.map((x) => (
          <li key={x.id}>
            <button type="button" className="ots-spare" data-mine={x.mine && !x.done ? 'true' : undefined} data-role={x.done ? undefined : qtRoleOf(x.step) ?? undefined} onClick={() => onOpen(x.id)}>
              <span className="ots-spare-top"><b>{x.no}</b><span className="qt-badge" data-tone={qtStepOf(x.step).tone}>{qtStatus(x)}</span></span>
              <span className="ots-spare-name">{x.spare} × {x.qty}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* The way through, at a glance: each stage done, the one it is at, those ahead. */
const FLOWS = {
  service: [['Service coordinator', 'coord'], ['Team Lead', 'tl'], ['Engineer', 'eng'], ['Billing', 'bill']],
  installation: [['Service coordinator', 'coord'], ['Team Lead', 'tl'], ['Engineer', 'eng'], ['Billing', 'bill']],
  inspection: [['Service coordinator', 'coord'], ['Team Lead', 'tl'], ['Engineer', 'eng']],
  scoping: [['Service coordinator', 'coord']],
};
function Flow({ r }) {
  if (r.step === 'cancelled') return null;
  const stages = [['Raised', 'raise'], ...(FLOWS[r.kind] ?? []), [r.step === 'billed' ? 'Billed' : 'Closed', 'end']];
  const at = r.step === 'back' ? 0 : stages.findIndex(([, s]) => s === r.step);
  return (
    <section className="mt-card-block">
      <span className="mt-block-label qt-tl-head">Flow</span>
      <ol className="qt-flow" style={{ '--n': stages.length }}>
        {stages.map(([name], i) => {
          const state = r.done || i < at ? 'done' : i === at ? 'now' : 'ahead';
          return <li key={name} data-state={state}><i aria-hidden="true">{state === 'done' ? '✓' : ''}</i><span>{name}</span></li>;
        })}
      </ol>
    </section>
  );
}

function Fact({ label, children, sub }) {
  if (children == null || children === '' || children === false) return null;
  return (
    <div className="mt-fact"><span className="mt-fact-text"><span className="mt-fact-label">{label}</span><span className="mt-fact-value">{children}</span>{sub && <span className="mt-fact-sub">{sub}</span>}</span></div>
  );
}

function Facts({ r, now }) {
  const total = spanText(Math.max(0, ((r.closed_at ? Date.parse(r.closed_at) : now) - Date.parse(r.created_at)) / 1000));
  const tel = String(r.contact_phone ?? '').replace(/[^\d+]/g, '');
  return (
    <section className="mt-facts qt-facts">
      <Fact label="Type of service">{kindName(r.kind)}</Fact>
      <Fact label="Hospital" sub={[r.district, r.state].filter(Boolean).join(', ')}>{r.hospital}</Fact>
      <Fact label="Responsible person" sub={tel ? <a className="ots-tel" href={`tel:${tel}`}><Icon d={I.phone} size={13} />{r.contact_phone}</a> : r.contact_phone}>{r.contact_name}</Fact>
      {r.step === 'back' && <Fact label="Sent back">{r.back_note}</Fact>}
      <Fact label="Order received" sub={r.order_received ? null : r.order_note}>{r.order_received ? 'Yes' : 'No'}</Fact>
      <Fact label="Equipment" sub={[r.make, r.model, r.serial && `Serial ${r.serial}`].filter(Boolean).join(' · ')}>{r.equipment}</Fact>
      <Fact label="Complaint">{r.complaint}</Fact>
      <Fact label="Remarks">{r.remarks}</Fact>
      <Fact label="Raised" sub={`by ${person(r.raised_name, r.raised_code)}`}>{whenText(r.created_at)}</Fact>
      <Fact label="Service coordinator">{r.coord_name}</Fact>
      <Fact label="Team Lead">{r.tl_name}</Fact>
      <Fact label="Engineer">{r.eng_name}</Fact>
      <Fact label="Work" sub={r.work_note}>{r.work_status ? (r.work_status === 'completed' ? 'Completed' : r.work_status === 'hold' ? 'On hold' : `Pending${r.work_sub ? ` · ${subName(r.work_sub)}` : ''}`) : null}</Fact>
      <Fact label="Completed note">{r.done_note}</Fact>
      <Fact label="Sales coordinator">{r.sales_coord_name}</Fact>
      <Fact label="Billing" sub={r.billed ? [r.bill_note, whenText(r.billed_at)].filter(Boolean).join(' · ') : r.bill_note}>{r.billed === true ? (r.bill_unit != null ? `Unit ${money(r.bill_unit)} · total ${money(r.bill_value)} with tax` : `${money(r.bill_value)} without tax`) : r.billed === false ? 'Not billed' : null}</Fact>
      <Fact label="Total TAT" sub={r.done ? `Closed ${whenText(r.closed_at)}` : 'Still open'}>{total}</Fact>
    </section>
  );
}

function Files({ r }) {
  const list = r.file_list ?? [];
  if (!list.length) return null;
  return (
    <section className="mt-card-block">
      <span className="mt-block-label">Files</span>
      <ul className="ots-files">{list.map((f) => <li key={f.id}><FileLink f={f} /></li>)}</ul>
    </section>
  );
}

function FileLink({ f }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  // The signed link downloads under the file's own name, so the page stays where it is.
  const go = async () => {
    setBusy(true); setErr(null);
    try { window.location.assign(await fileUrl(f.path, f.name)); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className="ots-file" onClick={go} disabled={busy}>
        <Icon d={I.doc} size={18} />
        <span className="ots-file-text"><strong>{f.name}</strong><span>{FILE_KIND[f.kind] ?? f.kind} · {f.by_name} · {whenText(f.at)}</span></span>
        <Icon d={I.down} size={16} />
      </button>
      {err && <p className="mt-err qt-err" role="alert">{err}</p>}
    </>
  );
}

function Timeline({ r }) {
  const evs = r.events ?? [];
  return (
    <section className="mt-card-block">
      <span className="mt-block-label">Timeline</span>
      <ol className="qt-timeline">
        {evs.map((e, i) => {
          const next = evs[i + 1];
          const gap = next ? Math.max(0, Date.parse(next.at) - Date.parse(e.at)) : null;
          const role = e.step === 'raise' ? 'sales_engineer' : roleOfStep(e.step);
          return (
            <li key={e.id} data-role={role ?? undefined} data-next={next ? 'true' : undefined}>
              <span className="qt-tl-dot" />
              {gap !== null && <span className="qt-tl-gap" data-long={gap >= 86400000 ? 'true' : undefined}>{gapLabel(gap)}</span>}
              <div className="qt-tl-text">
                <span className="qt-tl-what">{ACTIONS[e.action] ?? e.action}{e.action === 'accept' && STEPS[e.step]?.who ? ` · ${STEPS[e.step].who}` : ''}</span>
                <span className="qt-tl-who">{person(e.by_name, e.by_code)} · {whenText(e.at)}</span>
                {e.note && <span className="qt-tl-note">{e.action === 'to_tl' || e.action === 'to_eng' ? `→ ${e.note}` : e.note}</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ============================================================= actions == */

function Action({ r, onDone, onFinish }) {
  const [ask, box] = useAsk();
  const role = roleOfStep(r.step) ?? undefined;
  if (!r.accepted_at) {
    return (
      <section className="qt-action" data-role={role}>
        <p className="qt-action-title">{statusOf(r)}</p>
        <p className="qt-action-sub">Waiting since {whenText(r.step_since)}</p>
        <button type="button" className="mt-go" onClick={() => ask({
          title: `Accept ${r.no}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, `Raised by ${person(r.raised_name, r.raised_code)}`], ok: 'Accept',
          run: () => accept(r.id), after: onDone,
        })}>Accept</button>
        {box}
      </section>
    );
  }
  if (r.step === 'back') return <section className="qt-action" data-role={role}><p className="qt-action-title">Correct and send again</p><RaiseForm back={r} onDone={onFinish} /></section>;
  const F = r.step === 'coord' ? (r.kind === 'scoping' ? ScopeBack : ToTl) : r.step === 'tl' ? ToEng : r.step === 'eng' ? EngWork : r.step === 'bill' ? Billing : null;
  if (!F) return null;
  const title = r.step === 'coord' ? nextLabel(r) : r.step === 'tl' ? 'Assign engineer' : r.step === 'eng' ? statusOf(r) : 'Billing';
  return <section className="qt-action" data-role={role}><p className="qt-action-title">{title}</p><F r={r} onDone={onFinish} onChanged={onDone} /></section>;
}

/** Team Leads for the Service coordinator, the Team Lead's own engineers for the Team Lead: one press each. */
function PeoplePick({ id, label, role, value, onChange, bad }) {
  const [xs, setXs] = useState(null);
  useEffect(() => { pickList(id).then((x) => setXs(x ?? [])).catch(() => setXs([])); }, [id]);
  return (
    <Group label={label} bad={bad}>
      {!xs ? <div className="loader ots-loader" aria-hidden="true" /> : !xs.length ? <p className="empty-inline">No one to choose.</p> : (
        <div className="ots-people" data-role={role} role="radiogroup" aria-label={label}>
          {xs.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={value?.id === p.id} onClick={() => onChange(p)}>
              <strong>{p.name}</strong><span>{p.code}</span>
            </button>
          ))}
        </div>
      )}
    </Group>
  );
}

function ToTl({ r, onDone }) {
  const f = useForm({ tl: null });
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  const send = () => {
    clear();
    if (!f.check([[f.v.tl, 'tl', 'Choose the Team Lead.']], show)) return;
    ask({ title: `Send ${r.no} to ${f.v.tl.name}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, `${f.v.tl.name} assigns the engineer.`], ok: 'Send',
      run: () => toTl(r.id, f.v.tl.id), after: onDone });
  };
  return (
    <>
      <PeoplePick id={r.id} label="Team Lead" role="team_lead" value={f.v.tl} onChange={(p) => { f.set('tl', p); clear(); }} bad={f.bad.has('tl')} />
      <button type="button" data-role="team_lead" className="mt-go" onClick={send}>Send to Team Lead</button>
      <Err text={err} at={at} />
      <SendBackBox r={r} onDone={onDone} />
      <CancelBox r={r} onDone={onDone} />
      {box}
    </>
  );
}

function ToEng({ r, onDone }) {
  const f = useForm({ eng: null });
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  const send = () => {
    clear();
    if (!f.check([[f.v.eng, 'eng', 'Choose the engineer.']], show)) return;
    ask({ title: `Assign ${r.no} to ${f.v.eng.name}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, what(r) || null], ok: 'Assign',
      run: () => toEng(r.id, f.v.eng.id), after: onDone });
  };
  return (
    <>
      <PeoplePick id={r.id} label="Engineer" role="engineer" value={f.v.eng} onChange={(p) => { f.set('eng', p); clear(); }} bad={f.bad.has('eng')} />
      <button type="button" data-role="engineer" className="mt-go" onClick={send}>Assign</button>
      <Err text={err} at={at} />
      {box}
    </>
  );
}

/** Files picked here go up at once into the OTS's folder; the press that sends names them. */
function FileAdd({ folder, files, onChange, accept: types, label, max = 5 }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const add = async (list) => {
    setBusy(true); setErr(null);
    try {
      const out = [...files];
      for (const file of [...list].slice(0, max - files.length)) out.push(await uploadFile(folder, file));
      onChange(out);
    } catch (e) { setErr(e.message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return (
    <div className="ots-file-add">
      {files.map((x) => (
        <div key={x.path} className="ots-file is-picked">
          <Icon d={I.doc} size={18} />
          <span className="ots-file-text"><strong>{x.name}</strong><span>{x.size ? `${Math.max(1, Math.round(x.size / 1024)).toLocaleString('en-IN')} KB` : ''}</span></span>
          <button type="button" className="ots-file-x" onClick={() => onChange(files.filter((y) => y.path !== x.path))} aria-label={`Remove ${x.name}`}><Icon d={I.x} size={14} /></button>
        </div>
      ))}
      {files.length < max && (
        <button type="button" className="ots-add" onClick={() => input.current?.click()} disabled={busy}>
          <Icon d={I.plus} size={18} />{busy ? 'Adding…' : label}
        </button>
      )}
      <input ref={input} type="file" accept={types} multiple hidden onChange={(e) => e.target.files?.length && add(e.target.files)} />
      {err && <p className="mt-err qt-err" role="alert">{err}</p>}
    </div>
  );
}

/** Asset scoping: the Service coordinator's Excel back to the Sales engineer, and it closes. */
function ScopeBack({ r, onDone }) {
  const f = useForm({ files: [], note: '' });
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  const send = () => {
    clear();
    if (!f.check([[f.v.files.length, 'files', 'Add the Excel.']], show)) return;
    ask({ title: `Send the Excel back to ${r.raised_name}?`, lines: [`${r.no} · ${r.hospital}, ${r.district}`, f.v.files.map((x) => x.name).join(', '), f.v.note.trim() || null, 'The OTS closes.'],
      ok: 'Send back', run: () => scopeBack(r.id, { files: f.v.files, note: f.v.note.trim() }), after: onDone });
  };
  return (
    <>
      <Group label="Excel" bad={f.bad.has('files')}><FileAdd folder={r.id} files={f.v.files} onChange={(x) => { f.set('files', x); clear(); }} accept={EXCEL} label="Add Excel" /></Group>
      <Field label="Remarks" wide><textarea rows={2} value={f.v.note} onChange={(e) => f.set('note', e.target.value)} /></Field>
      <button type="button" data-role="sales_engineer" className="mt-go" onClick={send}>Send back to {r.raised_name}</button>
      <Err text={err} at={at} />
      <SendBackBox r={r} onDone={onDone} />
      <CancelBox r={r} onDone={onDone} />
      {box}
    </>
  );
}

/** The Service coordinator sends it back to whoever raised it, with why; they correct it and send it again (0120). */
function SendBackBox({ r, onDone }) {
  const [open, setOpen] = useState(false);
  const f = useForm({ why: '' });
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  if (!open) return <button type="button" className="qt-side-choice ots-cancel" data-role="sales_engineer" onClick={() => setOpen(true)}>Send back to {r.raised_name}</button>;
  const go = () => {
    clear();
    if (!f.check([[f.v.why.trim(), 'why', 'Write what to correct.']], show)) return;
    ask({ title: `Send ${r.no} back to ${r.raised_name}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, f.v.why.trim()], ok: 'Send back', no: 'Back',
      run: () => sendBack(r.id, f.v.why.trim()), after: onDone });
  };
  return (
    <div className="ots-cancel-box">
      <Field label="What to correct" wide bad={f.bad.has('why')}><textarea rows={2} value={f.v.why} autoFocus onChange={(e) => { f.set('why', e.target.value); clear(); }} /></Field>
      <div className="ots-yn">
        <button type="button" className="mt-btn" onClick={() => { setOpen(false); f.set('why', ''); f.clearBad(); clear(); }}>Back</button>
        <button type="button" className="mt-go" data-role="sales_engineer" onClick={go}>Send back</button>
      </div>
      <Err text={err} at={at} />
      {box}
    </div>
  );
}

/** Cancel with a reason: whoever raised it (Sales engineer or Sales coordinator) before anyone accepts, the Service coordinator at that step. */
function CancelBox({ r, onDone }) {
  const [open, setOpen] = useState(false);
  const f = useForm({ why: '' });
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  if (!open) return <button type="button" className="qt-side-choice ots-cancel" data-tone="bad" onClick={() => setOpen(true)}>Cancel OTS</button>;
  const go = () => {
    clear();
    if (!f.check([[f.v.why.trim(), 'why', 'Write the reason.']], show)) return;
    ask({ title: `Cancel ${r.no}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, f.v.why.trim(), 'The OTS ends here.'], ok: 'Cancel OTS', no: 'Back', tone: 'bad',
      run: () => cancel(r.id, f.v.why.trim()), after: onDone });
  };
  return (
    <div className="ots-cancel-box">
      <Field label="Reason" wide bad={f.bad.has('why')}><textarea rows={2} value={f.v.why} autoFocus onChange={(e) => { f.set('why', e.target.value); clear(); }} /></Field>
      <div className="ots-yn">
        <button type="button" className="mt-btn" onClick={() => { setOpen(false); f.set('why', ''); f.clearBad(); clear(); }}>Back</button>
        <button type="button" className="mt-go qt-btn-bad" onClick={go}>Cancel OTS</button>
      </div>
      <Err text={err} at={at} />
      {box}
    </div>
  );
}

/** The engineer: Pending (on what) or Hold (why) keep it with the engineer; Completed sends it on with the report or the Excel. */
function EngWork({ r, onDone, onChanged }) {
  const insp = r.kind === 'inspection';
  const f = useForm({ status: '', sub: '', note: '', files: [] });
  const [spares, setSpares] = useState(() => [blankSpare()]);
  const [eq, setEq] = useState([]);
  const spareReq = f.v.status === 'pending' && f.v.sub === 'spare_required';
  // The equipment photo sits in the first spare's folder (as the tracker's form): a removed first spare takes it along.
  useEffect(() => { if (eq.length && !eq.every((x) => x.startsWith(`${spares[0].id}/`))) setEq([]); }, [spares, eq]);
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  const pick = (k) => { f.setV((o) => ({ ...o, status: k, note: '' })); f.clearBad(); clear(); };
  const save = () => {
    clear();
    const s = f.v.status;
    if (!f.check([
      [s, 'status', 'Choose the status.'],
      [s !== 'pending' || insp || f.v.sub, 'sub', 'Choose what it is pending on.'],
      [s !== 'hold' || f.v.note.trim(), 'note', 'Write the reason for the hold.'],
      [s !== 'completed' || f.v.files.length, 'files', insp ? 'Add the inspection Excel.' : 'Add the service report.'],
    ], show)) return;
    if (s === 'completed') {
      ask({ title: `Complete ${r.no}?`, lines: [`${kindName(r.kind)} · ${r.hospital}, ${r.district}`, f.v.files.map((x) => x.name).join(', '), f.v.note.trim() || null,
        insp ? 'The Excel goes to Sales and the OTS closes.' : 'It goes to the Sales coordinator for billing.'], ok: 'Complete',
        run: () => complete(r.id, { files: f.v.files, note: f.v.note.trim() }), after: onDone });
      return;
    }
    if (spareReq) {
      const bad = spares.findIndex((x) => !x.spare.trim() || !(Number(x.qty) >= 1));
      if (bad >= 0) { show(`Write the spare name and quantity of spare ${bad + 1}.`); return; }
      const few = spares.findIndex((x) => x.photos.length < 2);
      if (few >= 0) { show(`Add 2 photos of spare ${few + 1}.`); return; }
      if (!eq.length) { show('Add a photo of the equipment.'); return; }
      ask({ title: spares.length === 1 ? 'Send the spare request?' : `Send ${spares.length} spare requests?`,
        lines: [...spares.map((x) => `${x.spare.trim()} × ${x.qty}`), f.v.note.trim() || null, `It goes to ${r.tl_name}.`], ok: 'Send',
        run: () => work(r.id, { status: 'pending', sub: 'spare_required', note: f.v.note.trim(), equipment_photos: eq,
          spares: spares.map((x) => ({ id: x.id, spare: x.spare.trim(), part_no: x.part_no.trim(), qty: Number(x.qty), photos: x.photos })) }),
        after: (m) => { f.setV({ status: '', sub: '', note: '', files: [] }); setSpares([blankSpare()]); setEq([]); onChanged(m); } });
      return;
    }
    const line = s === 'hold' ? 'On hold' : `Pending${f.v.sub ? ` · ${subName(f.v.sub)}` : ''}`;
    ask({ title: s === 'hold' ? `Put ${r.no} on hold?` : `Mark ${r.no} pending?`, lines: [line, f.v.note.trim() || null], ok: 'Save',
      run: () => work(r.id, { status: s, sub: f.v.sub || null, note: f.v.note.trim() }),
      after: (m) => { f.setV({ status: '', sub: '', note: '', files: [] }); onChanged(m); } });
  };
  return (
    <>
      {r.work_status && r.work_note && <p className="qt-question"><b>{r.work_status === 'hold' ? 'On hold' : 'Pending'}:</b> {r.work_note}</p>}
      <Group label="Status" bad={f.bad.has('status')}>
        <div className="qt-choices ots-three" role="tablist">
          {[['pending', 'Pending'], ['hold', 'Hold'], ['completed', 'Completed']].map(([k, label]) => (
            <button key={k} type="button" className="pm-choice" data-tone="good" aria-pressed={f.v.status === k} onClick={() => pick(k)}>{label}</button>
          ))}
        </div>
      </Group>
      {f.v.status === 'pending' && !insp && (
        <Group label="Pending on" bad={f.bad.has('sub')}>
          <div className="qt-choices ots-subs">
            {SUBS.map(([k, label]) => (
              <button key={k} type="button" className="qt-side-choice" data-role="engineer" aria-pressed={f.v.sub === k} onClick={() => { f.set('sub', k); clear(); }}>{label}</button>
            ))}
          </div>
        </Group>
      )}
      {spareReq && (
        <>
          <SpareCards spares={spares} setSpares={setSpares} onEdit={clear} />
          <div className="pm-in"><span>Equipment photos · 1 needed</span><PhotoAdd folder={spares[0].id} paths={eq} onChange={(x) => { setEq(x); clear(); }} /></div>
        </>
      )}
      {f.v.status === 'completed' && (
        <Group label={insp ? 'Inspection Excel' : 'Service report'} bad={f.bad.has('files')}>
          <FileAdd folder={r.id} files={f.v.files} onChange={(x) => { f.set('files', x); clear(); }} accept={insp ? EXCEL : REPORT} label={insp ? 'Add Excel' : 'Add report'} />
        </Group>
      )}
      {f.v.status && (
        <Field label={f.v.status === 'hold' ? 'Reason for the hold' : 'Remarks'} wide bad={f.bad.has('note')}>
          <textarea rows={2} value={f.v.note} onChange={(e) => { f.set('note', e.target.value); clear(); }} />
        </Field>
      )}
      {f.v.status && (
        <button type="button" data-role={f.v.status === 'completed' ? (insp ? 'sales_engineer' : 'sales_coordinator') : 'engineer'} className="mt-go" onClick={save}>
          {f.v.status === 'completed' ? 'Complete' : f.v.status === 'hold' ? 'Put on hold' : spareReq ? 'Send spare request' : 'Save'}
        </button>
      )}
      <Err text={err} at={at} />
      {box}
    </>
  );
}

/** The Sales coordinator: Billed with the unit price with tax and the total closes it; Not billed keeps it open, with why. */
function Billing({ r, onDone, onChanged }) {
  const f = useForm({ billed: null, unit: '', value: '', note: '' });
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  const save = () => {
    clear();
    if (!f.check([
      [f.v.billed !== null, 'billed', 'Choose billed.'],
      [f.v.billed !== true || Number(f.v.unit) > 0, 'unit', 'Write the unit price with tax.'],
      [f.v.billed !== true || Number(f.v.value) > 0, 'value', 'Write the total.'],
      [f.v.billed !== false || f.v.note.trim(), 'note', 'Write the reason it is not billed.'],
    ], show)) return;
    if (f.v.billed) {
      ask({ title: `Mark ${r.no} billed?`, lines: [`${r.hospital}, ${r.district}`, `Unit price with tax ${money(f.v.unit)}`, `Total ${money(f.v.value)}`, f.v.note.trim() || null, 'The OTS closes.'], ok: 'Billed',
        run: () => bill(r.id, { billed: true, unit: f.v.unit, value: f.v.value, note: f.v.note.trim() }), after: onDone });
    } else {
      ask({ title: `Keep ${r.no} open, not billed?`, lines: [`${r.hospital}, ${r.district}`, f.v.note.trim()], ok: 'Save',
        run: () => bill(r.id, { billed: false, note: f.v.note.trim() }), after: (m) => { f.setV({ billed: null, unit: '', value: '', note: '' }); onChanged(m); } });
    }
  };
  return (
    <>
      {r.billed === false && r.bill_note && <p className="qt-question"><b>Not billed:</b> {r.bill_note}</p>}
      <Group label="Billed" bad={f.bad.has('billed')}>
        <div className="ots-yn">
          <button type="button" className="pm-choice" data-tone="good" aria-pressed={f.v.billed === true} onClick={() => { f.set('billed', true); clear(); }}>Yes</button>
          <button type="button" className="pm-choice" data-tone="bad" aria-pressed={f.v.billed === false} onClick={() => { f.set('billed', false); clear(); }}>No</button>
        </div>
      </Group>
      {f.v.billed === true && (
        <div className="pm-in-row">
          <Field label="Unit price with tax (₹)" bad={f.bad.has('unit')}><MoneyInput value={f.v.unit} onChange={(x) => { f.set('unit', x); clear(); }} placeholder="0" /></Field>
          <Field label="Total (₹)" bad={f.bad.has('value')}><MoneyInput value={f.v.value} onChange={(x) => { f.set('value', x); clear(); }} placeholder="0" /></Field>
        </div>
      )}
      {f.v.billed !== null && (
        <Field label={f.v.billed ? 'Remarks' : 'Reason'} wide bad={f.bad.has('note')}>
          <textarea rows={2} value={f.v.note} onChange={(e) => { f.set('note', e.target.value); clear(); }} />
        </Field>
      )}
      {f.v.billed !== null && <button type="button" data-role="sales_coordinator" className={`mt-go${f.v.billed ? '' : ' qt-btn-bad'}`} onClick={save}>{f.v.billed ? 'Billed' : 'Not billed'}</button>}
      <Err text={err} at={at} />
      {box}
    </>
  );
}

/* ================================================================ raise == */

const BLANK = { kind: '', state: '', district: '', hospital: '', contact_name: '', contact_phone: '', order_received: null, order_note: '',
  equipment: '', make: '', model: '', serial: '', complaint: '', remarks: '' };

/** A Sales engineer's or Sales coordinator's request: one page, kept as a draft until sent. */
function RaiseForm({ me, onDone, back }) {
  // back: an OTS the Service coordinator sent back, corrected here and sent again (0120); no draft kept.
  const key = back ? null : `ots-raise-draft:${me.code ?? ''}`;
  const [draft] = useState(() => (key ? store.get(key) : null));
  const f = useForm(back ? Object.fromEntries(Object.keys(BLANK).map((k) => [k, back[k] ?? BLANK[k]])) : { ...BLANK, ...(draft?.v ?? {}) });
  const [files, setFiles] = useState(draft?.files ?? []);
  const [photos, setPhotos] = useState(draft?.photos ?? []);
  const [order, setOrder] = useState(draft?.order ?? []);
  const had = (k) => (back?.file_list ?? []).filter((x) => x.kind === k).length;
  const [id, setId] = useState(() => back?.id ?? draft?.id ?? uuid());
  const [ask, box] = useAsk();
  const [err, show, clear, at] = useErr();
  const { v } = f;
  const set = (k, x) => { f.set(k, x); clear(); };
  const filled = Object.keys(BLANK).some((k) => v[k] !== BLANK[k]) || files.length > 0 || photos.length > 0 || order.length > 0;
  const sent = useRef(false);
  useEffect(() => { if (key && !sent.current) store.set(key, filled ? { v, files, photos, order, id } : null); }, [key, filled, v, files, photos, order, id]);
  const eq = v.kind === 'service' || v.kind === 'installation';
  // A new state keeps the district only when it is one of that state's.
  const pickState = (st) => { set('state', st); if (!DISTRICTS[st]?.includes(v.district)) f.set('district', ''); };

  const startAgain = () => ask({ title: 'Clear this form?', lines: [], ok: 'Clear', tone: 'bad', run: async () => {
    f.setV(BLANK); setFiles([]); setPhotos([]); setOrder([]); setId(uuid()); f.clearBad(); clear(); store.set(key, null);
  } });

  const send = () => {
    clear();
    if (!f.check([
      [v.kind, 'kind', 'Choose the type of service.'],
      [v.state, 'state', 'Choose the state.'],
      [DISTRICTS[v.state]?.includes(v.district), 'district', 'Choose the district.'],
      [v.hospital.trim(), 'hospital', 'Write the hospital.'],
      [v.contact_name.trim(), 'contact_name', 'Write the responsible person.'],
      [v.contact_phone.replace(/\D/g, '').length === 10, 'contact_phone', 'Write the phone number (10 digits).'],
      [v.order_received !== null, 'order_received', 'Choose order received.'],
      [v.order_received !== true || order.length + had('order') > 0, 'order', 'Add the order copy.'],
      [v.order_received !== false || v.order_note.trim(), 'order_note', 'Write the reason the order is not received.'],
      [!eq || v.equipment.trim(), 'equipment', 'Write the equipment name.'],
      [!eq || v.make.trim(), 'make', 'Write the make.'],
      [!eq || v.model.trim(), 'model', 'Write the model.'],
      [v.kind !== 'service' || v.complaint.trim(), 'complaint', 'Write the complaint.'],
      [v.kind !== 'scoping' || files.length + had('scope'), 'files', 'Add the asset scoping Excel.'],
    ], show)) return;
    const p = { ...v, id, client_token: id, files: v.kind === 'scoping' ? files : [], photos, order_files: v.order_received ? order : [] };
    ask({
      title: back ? `Send ${back.no} again?` : 'Send this OTS?',
      lines: [`${kindName(v.kind)} · ${v.hospital.trim()}`, `${v.district}, ${v.state}`, `${v.contact_name.trim()} · ${v.contact_phone.trim()}`,
        v.order_received ? 'Order received' : `Order not received · ${v.order_note.trim()}`,
        eq ? [v.equipment, v.make, v.model].map((x) => x.trim()).filter(Boolean).join(' · ') : null,
        v.kind === 'scoping' ? files.map((x) => x.name).join(', ') : null,
        'It goes to the Service coordinator.'],
      ok: back ? 'Send again' : 'Send',
      run: () => (back ? resend(back.id, p) : raise(p)),
      after: (x) => { sent.current = true; if (key) store.set(key, null); onDone(back ? x : `${x?.no ?? 'OTS'} raised.`); },
    });
  };

  return (
    <div className="pm-form qt-raise ots-raise">
      <section className="pm-card pm-details">
        {back ? <p className="qt-question"><b>Sent back:</b> {back.back_note}</p> : <div className="pm-sec-head"><h3>New OTS</h3>{filled && <button type="button" className="pm-clear" onClick={startAgain}>Clear</button>}</div>}
        <Group label="Type of service" bad={f.bad.has('kind')}>
          <div className="ots-kinds-box">
            <div className="ots-kinds">
              {KINDS.map(([k, label]) => (
                <button key={k} type="button" className="pm-choice" data-tone="good" data-kind={k} aria-pressed={v.kind === k} onClick={() => set('kind', k)}><Icon d={KIND_ICON[k]} size={20} />{label}</button>
              ))}
            </div>
          </div>
        </Group>
        {/* State first, then a district of that state (the user, 10 Dec); the app's own dropdown, never the phone's. */}
        <div className="pm-in-row">
          <Group label="State" bad={f.bad.has('state')}>
            <Picker title="State" placeholder="Choose" value={v.state} bad={f.bad.has('state')}
                    options={STATES.map((st) => ({ value: st, label: st }))} onChange={pickState} />
          </Group>
          <Group label="District" bad={f.bad.has('district')}>
            <Picker title={v.state ? `District · ${v.state}` : 'District'} placeholder="Choose" value={v.district} bad={f.bad.has('district')} disabled={!v.state}
                    options={(DISTRICTS[v.state] ?? []).map((d) => ({ value: d, label: d }))} onChange={(d) => set('district', d)} />
          </Group>
        </div>
        <Field label="Hospital" wide bad={f.bad.has('hospital')}><input value={v.hospital} onChange={(e) => set('hospital', e.target.value)} placeholder="Hospital name" /></Field>
        <div className="pm-in-row">
          <Field label="Responsible person" bad={f.bad.has('contact_name')}><input value={v.contact_name} onChange={(e) => set('contact_name', e.target.value)} placeholder="Name" /></Field>
          <Field label="Phone" bad={f.bad.has('contact_phone')}><input type="tel" inputMode="tel" autoComplete="off" value={v.contact_phone} onChange={(e) => set('contact_phone', e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10 digits" maxLength={10} /></Field>
        </div>
        <Group label="Order received" bad={f.bad.has('order_received')}>
          <div className="ots-yn">
            <button type="button" className="pm-choice" data-tone="good" aria-pressed={v.order_received === true} onClick={() => set('order_received', true)}>Yes</button>
            <button type="button" className="pm-choice" data-tone="bad" aria-pressed={v.order_received === false} onClick={() => set('order_received', false)}>No</button>
          </div>
        </Group>
        {v.order_received === true && (
          <Group label={had('order') ? `Order copy · ${had('order')} added` : 'Order copy'} bad={f.bad.has('order')}>
            <FileAdd folder={id} files={order} onChange={(x) => { setOrder(x); clear(); }} accept={REPORT} label="Add order copy" max={3} />
          </Group>
        )}
        {v.order_received === false && (
          <Field label="Reason" wide bad={f.bad.has('order_note')}><textarea rows={2} value={v.order_note} onChange={(e) => set('order_note', e.target.value)} /></Field>
        )}
        {eq && (
          <>
            <div className="pm-in-row">
              <Field label="Equipment" bad={f.bad.has('equipment')}><input value={v.equipment} onChange={(e) => set('equipment', e.target.value)} placeholder="Equipment name" /></Field>
              <Field label="Make" bad={f.bad.has('make')}><input value={v.make} onChange={(e) => set('make', e.target.value)} /></Field>
            </div>
            <div className="pm-in-row">
              <Field label="Model" bad={f.bad.has('model')}><input value={v.model} onChange={(e) => set('model', e.target.value)} /></Field>
              <Field label="Serial no"><input value={v.serial} onChange={(e) => set('serial', e.target.value)} placeholder="Optional" /></Field>
            </div>
          </>
        )}
        {v.kind === 'service' && (
          <Field label="Complaint" wide bad={f.bad.has('complaint')}><textarea rows={3} value={v.complaint} onChange={(e) => set('complaint', e.target.value)} /></Field>
        )}
        {v.kind === 'scoping' && (
          <Group label="Asset scoping Excel" bad={f.bad.has('files')}>
            <FileAdd folder={id} files={files} onChange={(x) => { setFiles(x); f.set('files', x); clear(); }} accept={EXCEL} label="Add Excel" />
          </Group>
        )}
        <Group label={had('photo') ? `Photos · ${had('photo')} added` : 'Photos'}>
          <FileAdd folder={id} files={photos} onChange={(x) => { setPhotos(x); clear(); }} accept="image/*" label="Add photo" max={Math.max(0, 2 - had('photo'))} />
        </Group>
        <Field label="Remarks" wide><textarea rows={2} value={v.remarks} onChange={(e) => set('remarks', e.target.value)} /></Field>
        <button type="button" data-role="coordinator" className="mt-go" onClick={send}>{back ? 'Send again' : 'Send'}</button>
        <Err text={err} at={at} />
      </section>
      {box}
    </div>
  );
}
