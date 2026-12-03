import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  loadDataset, loadStates, datasetFrom, formatDay, BUCKET, BUCKET_LABEL,
} from './data/store.js';
import { listUploads, getUpload } from './data/uploads.js';
import { listSharedDatasets, fetchSharedDataset } from './data/datasets.js';
import { STATES } from '../shared/schema.mjs';

/** The Care 360 module's contracts (the user, 25 Nov). */
const CARE_IDS = ['c360', 'pvt'];
import UploadPanel from './components/UploadPanel.jsx';
import {
  filterRows, summarize, analyzeRepeats, countBy, topN, buildSeries, periodStart, periodLabel,
  defaultGranularity, rowsInBucket, penaltyRows, resolvedRows, FTFR_MAX_DAYS,
  accruingRows, closurePenalty, penaltyEligibleThrough, ftfrSettledThrough,
  maxResolvedDay, defaultFiltersFor, isFirstTimeFix, areaLimitFor, setAreaLimit,
} from './data/query.js';
import Logo, { Tagline } from './components/Logo.jsx';
import SideNav from './components/SideNav.jsx';
import AdminTab from './components/AdminTab.jsx';
import MeetingTab from './components/MeetingTab.jsx';
import ClosedCalls from './components/ClosedCalls.jsx';
import Boundary from './components/Boundary.jsx';
import {
  supabase, isConfigured, loadProfile, signOut, canEditMeeting, isAdmin, firstName, canUseCyra,
} from './data/supabase.js';
import ThemeToggle from './components/ThemeToggle.jsx';
import Avatar from './components/Avatar.jsx';
import ProjectSwitcher from './components/ProjectSwitcher.jsx';
import ProjectHome from './components/ProjectHome.jsx';
import MedtronicApp from './components/Medtronic.jsx';
import { MEDTRONIC, loadMtMe, roleOf } from './data/medtronic.js';
import PmApp from './components/PmChecklist.jsx';
import CalibrationApp from './components/Calibration.jsx';
import { PM_PROJECT, loadPmMe } from './data/pm.js';
import { CAL_PROJECT, loadCalMe } from './data/calibration.js';
import QuotationApp from './components/Quotation.jsx';
import { QT_PROJECT, loadQtMe } from './data/quotation.js';
import RefreshButton from './components/RefreshButton.jsx';
import Filters from './components/Filters.jsx';
import KpiTiles from './components/KpiTiles.jsx';
import MetricChart, { SPLIT_COLORS } from './components/MetricChart.jsx';
import BarList from './components/BarList.jsx';
import DrillExplorer, { TOP_N } from './components/DrillExplorer.jsx';
import TicketDrawer from './components/TicketDrawer.jsx';
import AssistantPanel from './components/AssistantPanel.jsx';
import CareReport from './components/CareReport.jsx';
import { fixedFirstTime } from './data/careFix.js';
import { allDates, averageTat, tatSeries, byJob, contractOf, contractTable, endedIn, ftfrOf, hasTicketContract, isCare, jobSplit, notStarted, startedIn, tatOf } from './data/careReport.js';
import { fetchAssets, listAssetMasters } from './data/assetMaster.js';
import { careUptime, summaryOf, uptimeBy } from './data/careUptime.js';
import { extraMask } from './data/extraFilters.js';
import CareUptime from './components/CareUptime.jsx';
import { STATUS_CHOICES, loadCareStatuses, statusByRow } from './data/careStatus.js';
import ContractPanel from './components/ContractPanel.jsx';

/*
 * The width where the rail becomes a strip along the bottom. The same
 * number SideNav uses, and the stylesheet with it — below it there is no
 * column beside the work, so the account controls have nowhere to sit but
 * the header.
 */
const NARROW = '(max-width: 860px)';

/**
 * Whether the layout is in its phone shape.
 *
 * Asked in JavaScript rather than answered twice in CSS because these
 * controls must be *rendered* once, not rendered twice and one copy
 * hidden: two theme switches would each keep their own idea of the
 * current theme, and the hidden one would be wrong the moment the visible
 * one was pressed.
 */
function useNarrow() {
  const [narrow, setNarrow] = useState(
    () => window.matchMedia(NARROW).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const sync = (e) => setNarrow(e.matches);
    mq.addEventListener('change', sync);
    // A window dragged across the split between mount and here.
    setNarrow(mq.matches);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return narrow;
}

/** The upload arrow, in the two places that offer it. */
const DataIcon = () => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none"
       stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
       aria-hidden="true">
    <path d="M12 15V4M8 8l4-4 4 4" />
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </svg>
);

/** The door out, in the two places that offer it. */
const SignOutIcon = () => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none"
       stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
       aria-hidden="true">
    <path d="M15 17l5-5-5-5M20 12H9M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6" />
  </svg>
);

/**
 * Back to the portal, which signs people in for every module.
 *
 * Rendered where the login form used to be. A render-time answer to "who
 * is this", not a redirect fired from an effect somewhere further up — the
 * spinner is only what shows for the moment the browser takes to leave.
 */
function ToPortal() {
  useEffect(() => {
    window.location.assign('/');
  }, []);
  return (
    <div className="status-msg">
      <div className="loader" aria-hidden="true" />
    </div>
  );
}

/**
 * Signing in on the dev server only. There is no portal on localhost to send
 * anybody to, so a local check of a signed-in screen had no way in (the user,
 * 31 Oct: "i will login in local"). `import.meta.env.DEV` keeps it out of
 * every build Vercel makes.
 */
function DevSignIn() {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithPassword({
      email: `${code.trim().toLowerCase()}@cyrix.local`, password,
    });
    if (error) { setErr('Wrong employee code or password.'); setBusy(false); }
  };
  return (
    <form className="status-msg dev-signin" onSubmit={go}>
      <p><strong>Local sign-in</strong></p>
      <input className="mt-select" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Employee code" autoComplete="username" />
      <input className="mt-select" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="current-password" />
      <button type="submit" className="mt-btn mt-btn-primary" disabled={busy || !code || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      {err && <p className="mt-err">{err}</p>}
    </form>
  );
}

/**
 * The portal owns the session, so signing out here signs you out of every
 * module — and the way out is its front door rather than this app's, which
 * would only render a spinner on the way to the same place.
 */
async function signOutToPortal() {
  try { sessionStorage.removeItem('bemmp_nav_open'); } catch { /* none kept */ } // the next sign-in starts expanded
  await signOut();
  window.location.assign('/');
}

/** The charted metrics. All read from one `buildSeries` result. */
const METRICS = [
  {
    id: 'volume', tab: 'Call volume', label: 'Calls logged',
    color: 'var(--series-1)', value: (d) => d.volume,
    caption: 'Tickets logged per period in the current selection',
  },
  {
    id: 'ftfr', tab: 'FTFR %', label: 'First time fix rate',
    color: 'var(--status-good)', value: (d) => d.ftfrPct, percent: true,
    caption: 'Share of each period\'s logged calls fixed by the next service day',
    // Stops where the verdict is final. Sunday is not a service day, so the gap
    // is two days midweek and three on a Monday.
    through: (ds, referenceDay) => ftfrSettledThrough(referenceDay, maxResolvedDay(ds)),
    note: (ds, referenceDay) =>
      `Ends ${formatDay(ftfrSettledThrough(referenceDay, maxResolvedDay(ds)))}`
      + ' — later calls can still be fixed',
    detail: (d) => [['Fixed in window', d.fixes]],
  },
  {
    id: 'repeats', tab: 'Repeat calls', label: 'Repeat calls',
    // The same violet as the rail icon and the KPI tile. A measure that is one
    // colour in the tile and another on the chart is two measures to the eye.
    color: 'var(--series-5)', value: (d) => d.repeats,
    caption: 'Calls that were not the first on their asset, by period logged',
  },
  {
    id: 'penalty', tab: 'Penalty calls', label: 'Penalty calls',
    color: 'var(--status-critical)', value: (d) => d.penalties,
    caption: 'Calls still open past their non-penalty period, plotted where they were logged',
    // The last days before the reference date cannot breach yet, whatever
    // happens in them, so plotting them would draw a cliff that is not there.
    through: penaltyEligibleThrough,
    note: (ds, referenceDay) =>
      `Ends ${formatDay(penaltyEligibleThrough(ds, referenceDay))} — later calls are still `
      + 'inside their non-penalty period',
  },
];

const GRANULARITIES = [
  { id: 'month', label: 'Monthly' },
  { id: 'week', label: 'Weekly' },
  { id: 'day', label: 'Daily' },
];

/*
 * `short` is what the bottom bar shows on a phone. A cell there is about
 * nine characters wide, and "FTFR and Closure TAT" is twenty — left to
 * truncate it reads "FTFR an…", which is not a shorter name for anything.
 * The full label stays for the rail, where there is room for it.
 */
const TABS = [
  { id: 'dashboard', label: 'Dashboard', short: 'Home' },
  { id: 'calls', label: 'Open calls', short: 'Open' },
  { id: 'repeats', label: 'Repeat calls', short: 'Repeats' },
  { id: 'performance', label: 'FTFR and Closure TAT', short: 'FTFR' },
  // Penalty calls and penalty rupees are the same backlog counted two ways, so
  // they are sub-tabs of one section rather than two sections asking the same
  // question.
  { id: 'money', label: 'Penalty', short: 'Penalty' },
  // Care 360 only (the user, 27 Nov); before Report.
  { id: 'uptime', label: 'Uptime %', short: 'Uptime' },
  // Care 360 only, in place of Penalty (the user, 26 Nov).
  { id: 'report', label: 'Report', short: 'Report' },
];

const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Caption suffix telling the reader the list is longer than what is on screen. */
const inScope = (items) => (items.length > TOP_N
  ? ` · ${items.length.toLocaleString()} in this selection`
  : '');

/**
 * The two money measures from "KL Penalty Logic.xlsx".
 *
 * Per-day penalty is column AU summed over tickets accruing inside the selected
 * range — the daily burn rate. Closure penalty is column AZ over tickets *closed*
 * inside the range, which is why it filters on Resolved Date instead of Logged
 * Date: the charge settles when the ticket closes, however long ago it was logged.
 */
const MONEY = [
  {
    id: 'perday',
    label: 'Per-day penalty',
    tab: 'Per-day penalty',
    color: 'var(--status-critical)',
    kind: 'sum',
    sort: 'desc',
    dateField: 'loggedDay',
    format: (v) => `${inr(v)}/d`,
    subtitle: (n) => `${n.toLocaleString()} tickets`,
    caption: 'Penalty accruing each day, by Asset Value band (column AU)',
  },
  /*
   * The calls the money is charged on, between the two rupee views rather than
   * in a section of its own. They were separate tabs asking one question twice —
   * a per-day figure is the same backlog counted in rupees, and reading one
   * without the other is how a small number of expensive calls hides behind a
   * large number of cheap ones.
   *
   * `money: false` marks it out: it needs no rate card, so it is the one penalty
   * view Andhra can still show.
   */
  {
    id: 'calls',
    label: 'Penalty calls',
    tab: 'Penalty calls',
    money: false,
  },
  {
    id: 'closure',
    label: 'Closure penalty',
    tab: 'Closure penalty',
    color: 'var(--series-2)',
    kind: 'sum',
    sort: 'desc',
    dateField: 'resolvedDay',
    format: inr,
    subtitle: (n) => `${n.toLocaleString()} closed`,
    caption: 'Penalty settled on tickets closed in this period (column AZ)',
  },
];

/**
 * Drill measures that are a rate or a mean rather than a count.
 *
 * The two run over **different row sets**, which is the thing to keep straight.
 * Avg resolution is over resolved calls, because an open call has no resolution
 * time to average. FTFR is over calls *logged*, because a call still open is a
 * call that was not fixed in its window — dropping it is what made the drill
 * read 58.9% for a zone the tile scored 49%.
 *
 * `minSamples` keeps one-ticket groups off the ranking, which would otherwise
 * show a perfect or terrible score with no evidence behind it.
 */
const PERFORMANCE = [
  {
    id: 'ftfr',
    label: 'FTFR',
    tab: 'FTFR %',
    color: 'var(--status-good)',
    sort: 'asc',
    minSamples: 10,
    format: (v) => `${(v * 100).toFixed(1)}%`,
    /* "logged", not "resolved" — the noun is the denominator, and it is the
       only thing on screen that says which of the two figures this is. */
    subtitle: (n) => `${n.toLocaleString()} logged`,
    caption: 'Share of logged calls fixed within 1 working day of logging, worst first',
  },
  {
    id: 'resolution',
    label: 'Avg resolution',
    tab: 'Avg resolution',
    color: 'var(--series-2)',
    sort: 'desc',
    minSamples: 10,
    format: (v) => `${v.toFixed(1)} d`,
    subtitle: (n) => `${n.toLocaleString()} resolved`,
    caption: 'Mean days from logged to resolved, slowest first',
  },
];

/*
 * Care 360's FTFR and TAT views (the user, 26 Nov): FTFR on Breakdown calls; Response over calls raised in range;
 * Resolution over calls closed in range ("if nov filtered ie nov closed calls"); and raised and closed in range.
 * Fractional days from the export's date-times, as on the tiles and the Report.
 */
const CARE_PERF = [
  { ...PERFORMANCE[0], caption: 'Share of Breakdown calls fixed within 24 hours (Saturday: 48 hours), worst first' },
  {
    id: 'response', label: 'Response TAT', tab: 'Response TAT', color: 'var(--series-1)', sort: 'desc', minSamples: 5,
    format: (v) => `${v.toFixed(2)} d`, subtitle: (n) => `${n.toLocaleString()} started`,
    caption: 'Mean days from raised to job start, calls raised in range, slowest first',
  },
  {
    id: 'resolution', label: 'Resolution TAT', tab: 'Resolution TAT', color: 'var(--series-2)', sort: 'desc', minSamples: 5,
    format: (v) => `${v.toFixed(2)} d`, subtitle: (n) => `${n.toLocaleString()} closed`,
    caption: 'Mean days from raised to job end, calls closed in range, slowest first',
  },
  {
    id: 'same', label: 'Logged & closed', tab: 'Logged & closed', color: 'var(--series-5)', sort: 'desc', minSamples: 5,
    format: (v) => `${v.toFixed(2)} d`, subtitle: (n) => `${n.toLocaleString()} closed`,
    caption: 'Mean days from raised to job end, calls raised and closed in range, slowest first',
  },
];

const STATE_KEY = 'bemmp-state';
/**
 * Where you were, so a reload puts you back.
 *
 * Refreshing on Repeat calls returned to the dashboard, which is the
 * wrong answer to every reason somebody reloads: the export has changed,
 * the page has misbehaved, or the browser did it for them. None of those
 * mean "take me somewhere else".
 *
 * localStorage rather than the URL, matching how the contract is already
 * remembered a few lines below. A URL would also make a view linkable,
 * which is worth doing and is a different change.
 */
const VIEW_KEY = 'bemmp-view';

/*
 * Whether this page was reloaded, or arrived at.
 *
 * The saved view exists so a refresh does not throw away where you were.
 * Arriving from the portal is not a refresh: somebody who has just
 * pressed "BEMMP Dashboard" is asking for the dashboard, and putting them
 * back on the ticket tracker because that is where they were yesterday
 * answers a question they did not ask.
 *
 * The Navigation Timing entry knows the difference — "reload" against
 * "navigate" — and it is the only thing that does. Guarded because the
 * API is absent in older Safari, where the honest default is to treat an
 * arrival as an arrival.
 */
/*
 * The project open, kept for a reload only. A fresh visit opens on the grid of
 * projects, the way the portal opens on its modules (the user, 31 Oct).
 */
const PROJECT_KEY = 'bemmp-project';
function savedProject() {
  // ?open=cal (or qt, mt, pm, a contract) opens that module straight away: links from the old sheets (the user, 3 Dec).
  try { const open = new URLSearchParams(window.location.search).get('open'); if (open) return open; } catch { /* no link */ }
  try { return wasReloaded() ? localStorage.getItem(PROJECT_KEY) || null : null; } catch { return null; }
}

function wasReloaded() {
  try {
    const [nav] = performance.getEntriesByType('navigation');
    return nav?.type === 'reload';
  } catch {
    return false;
  }
}

/** Reading storage throws outright in a browser with site data blocked. */
function savedView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Sub-tab id for the tracker. A string, so it can never collide with a bucket. */
const TRACKER = 'tracker';
const CLOSED = 'closed';

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

/** "beyond 7 days" for Kerala, "beyond 2 days for critical…" for Andhra. */
function describeSla(penaltyDays) {
  const crit = penaltyDays.CRITICAL;
  const non = penaltyDays['NON CRITICAL'];
  if (crit === non) return `beyond ${non} days`;
  return `beyond ${crit} days for critical and ${non} days for non-critical equipment`;
}

/** The logged date is not counted, so a window of N breaches on day N+2. */
function slaExample(penaltyDays) {
  const crit = penaltyDays.CRITICAL;
  const non = penaltyDays['NON CRITICAL'];
  const lead = 'The logged date is not counted, so a call logged on the 1st breaches on the ';
  if (crit === non) return `${lead}${ordinal(non + 2)}.`;
  return `${lead}${ordinal(crit + 2)} if critical and the ${ordinal(non + 2)} if not.`;
}

export default function App() {
  const narrow = useNarrow();
  const [states, setStates] = useState(null);
  const [picked, setPicked] = useState(savedProject);
  const [stateId, setStateId] = useState(() => (
    picked && picked !== MEDTRONIC.id && picked !== PM_PROJECT.id && picked !== QT_PROJECT.id && picked !== CAL_PROJECT.id ? picked : localStorage.getItem(STATE_KEY) || 'kl'
  ));
  const [ds, setDs] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [chosenFilters, setFilters] = useState(null);
  /*
   * The tab from last time, if it is still a tab.
   *
   * Checked against TABS rather than trusted: a saved id for a section
   * that has since been renamed or removed would leave the bar with
   * nothing selected and the page showing nothing, which is a worse
   * failure than starting at the dashboard.
   */
  const [tab, setTab] = useState(() => {
    if (!wasReloaded()) return 'dashboard';
    const want = savedView().tab;
    return TABS.some((t) => t.id === want) ? want : 'dashboard';
  });
  /* Which view of the open backlog is showing. Either a bucket, or the
     tracker — the same rows in the form the daily meeting works through. */
  const [wantedCallView, setCallView] = useState(() => {
    // Same reasoning as the tab above: restored on a refresh, not on the
    // way in from the portal.
    if (!wasReloaded()) return BUCKET.OPEN;
    const want = savedView().callView;
    // Whether this account may open the tracker is not known yet — see
    // `callView` below, which answers that on every render rather than
    // correcting this once and losing what was chosen.
    const known = want === TRACKER || want === CLOSED || Object.values(BUCKET).includes(want);
    return known ? want : BUCKET.OPEN;
  });
  const [drawerRow, setDrawerRow] = useState(null);
  const [metricId, setMetricId] = useState('volume');
  // Kept across a reload, like the page and the Open calls view (the user, 26 Nov).
  const [perfId, setPerfId] = useState(() => savedView().perfId ?? 'ftfr');
  const [moneyId, setMoneyId] = useState('perday');
  const [granularity, setGranularity] = useState(null); // null = follow the range
  // Bumped after a refresh; busts the HTTP cache and re-runs the loader below.
  const [dataVersion, setDataVersion] = useState('');
  const [uploads, setUploads] = useState(null); // stateId -> summary
  const [shared, setShared] = useState({}); // stateId -> row in `dataset`
  const [showUpload, setShowUpload] = useState(false);
  useEffect(() => { setShowUpload(false); }, [tab]);
  const [showAssistant, setShowAssistant] = useState(false);
  // undefined while the stored session is being restored, null when signed out.
  const [session, setSession] = useState(isConfigured() ? undefined : null);
  const [profile, setProfile] = useState(null);
  const [profileDone, setProfileDone] = useState(false);
  // What this person is in Medtronic: undefined while asking, null for nothing.
  const [mtMe, setMtMe] = useState(undefined);
  // The same for the PM checklist.
  const [pmMe, setPmMe] = useState(undefined);
  // Calibration (0103): E9999 and E6666 only for now; null for everybody else.
  const [calMe, setCalMe] = useState(undefined);
  const [qtMe, setQtMe] = useState(undefined);
  /* Which export the current filter selection was built for. See the loader. */
  const loadedSig = useRef(null);

  /*
   * The meeting is a working surface, not a report, so directors do not get the
   * tab — and a build with no Supabase has nowhere to save, so it does not
   * appear there either. Neither is the actual control: the row-level policy is,
   * and it refuses a director's write whether or not they can see this.
   */
  const showMeeting = isConfigured() && canEditMeeting(profile);

  /*
   * Uttar Pradesh is its ticket tracker and nothing else, for now — the user,
   * 23 Sep: "now we need only up ticket tracker like we have in kl". The
   * dashboard, penalty and performance sections are measured the way Kerala's
   * workbooks measure them, and nobody has held them against Uttar Pradesh's.
   *
   * By the export on screen rather than the contract picked, so the rules
   * change when the data does and never show one contract's figures under
   * another's.
   */
  const trackerOnly = ds?.meta.id === 'up';
  // Care 360 and Private BEMMP: one open calls list, no penalty, a Report tab (the user, 26 Nov).
  const care = isCare(ds);

  /*
   * Cyra, for the people it has been turned on for in SW Admin — nobody until
   * then (0011_cyra_access.sql). A build with no Supabase has no accounts to ask
   * and keeps it, as it always has; its own server decides who reaches it.
   */
  const showCyra = !isConfigured() || canUseCyra(profile);

  /*
   * The view actually shown: the one chosen, unless it is the tracker and the
   * tracker is not available.
   *
   * Derived every render rather than corrected once, and that is the point.
   * It used to be an effect that reset the state — but `profile` is null
   * while it is loading as well as when there is nobody, so on every reload
   * the effect fired before the profile arrived, moved the tracker to Open
   * calls, and the effect that remembers the view then saved Open calls over
   * it. Reloading on the tracker put you on Open calls and threw away the
   * fact that you had ever been anywhere else.
   *
   * This keeps the choice. While the profile is in flight the open bucket
   * shows, and the moment it lands the tracker comes back on its own.
   * Somebody who genuinely cannot open it sees the bucket for as long as
   * that is true, and their saved choice costs nothing.
   */
  let callView = (wantedCallView === TRACKER || wantedCallView === CLOSED) && !showMeeting
    ? BUCKET.OPEN
    : wantedCallView;
  // Uttar Pradesh: the tracker, or — for somebody who cannot open it — the
  // open calls it is made of. Never the parked bucket: its export has no
  // Ticket Remark to park a call behind.
  if (trackerOnly) callView = showMeeting ? TRACKER : BUCKET.OPEN;

  /*
   * A build with no Supabase configured is a supported state, not a broken one:
   * it is the offline and on-prem case, and the dashboard's figures come from
   * files rather than from an account. Only the meeting tab needs to be signed
   * in, and it is the thing that disappears when nobody is.
   */
  useEffect(() => {
    if (!supabase) return undefined;
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? null));
    /*
     * Keyed on *who* is signed in, not on the session object.
     *
     * GoTrue refreshes the access token when a backgrounded tab comes back, and
     * hands a brand new session object to every listener when it does. Storing
     * that unconditionally re-ran the profile load, which produced a new profile
     * object, which recomputed `available`, which re-ran the dataset loader —
     * and the loader resets the filters. So minimising the window and returning
     * to it silently cleared whatever had been selected.
     *
     * Nothing downstream reads the token off this object: `authHeader` asks
     * `supabase.auth.getSession()` for it at the moment of the request, so it is
     * always the fresh one.
     */
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession((prev) => (prev?.user?.id === (s?.user?.id ?? null) ? prev : (s ?? null)));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Role and scope decide which tabs exist, so they are loaded before the app
  // renders rather than fetched by the tab that needs them.
  useEffect(() => {
    if (!session) { setProfile(null); setProfileDone(false); return; }
    // Same reasoning as above, one level down: an identical row must not arrive
    // as a new object, or every consumer of `profile` recomputes for nothing.
    loadProfile()
      .then((p) => setProfile((prev) => (
        prev && p && prev.id === p.id && prev.role === p.role && prev.cyra === p.cyra
          && String(prev.scope) === String(p.scope) ? prev : p
      )))
      .catch(() => setProfile(null))
      .finally(() => setProfileDone(true));
  }, [session]);

  useEffect(() => {
    if (!session) { setMtMe(undefined); return; }
    loadMtMe().then((m) => setMtMe(m ?? null)).catch(() => setMtMe(null));
  }, [session]);

  useEffect(() => {
    if (!session) { setPmMe(undefined); return; }
    loadPmMe().then((m) => setPmMe(m ?? null)).catch(() => setPmMe(null));
  }, [session]);

  useEffect(() => {
    if (!session) { setCalMe(undefined); return; }
    loadCalMe().then((m) => setCalMe(m ?? null)).catch(() => setCalMe(null));
  }, [session]);

  useEffect(() => {
    if (!session) { setQtMe(undefined); return; }
    loadQtMe().then((m) => setQtMe(m ?? null)).catch(() => setQtMe(null));
  }, [session]);

  useEffect(() => {
    // A static deployment ships no artifacts at all, so a missing states.json is a
    // normal state, not an error — the user supplies the workbooks instead.
    loadStates(dataVersion).then(setStates).catch(() => setStates([]));
  }, [dataVersion]);

  useEffect(() => { listUploads().then(setUploads); }, []);

  /* What the team has already published. This is what makes one person's upload
     everyone's data — without it a deployment with no server artifact is empty
     until each person goes and finds the workbook themselves. */
  // Care 360 / Private Service asset masters (0091, the user, 26 Nov).
  const [assetRows, setAssetRows] = useState({});
  const reloadAssets = useCallback(() => { listAssetMasters().then(setAssetRows).catch(() => {}); }, []);
  useEffect(() => { if (isConfigured()) reloadAssets(); }, [reloadAssets, session]);

  const reloadShared = useCallback(() => {
    listSharedDatasets().then((next) => {
      /*
       * Replace the state only when something actually changed.
       *
       * The dataset loader depends on this object, and `listSharedDatasets`
       * hands back a fresh one every call — so setting it unconditionally would
       * make every poll re-download 27 MB and rebuild every typed array.
       * Comparing on the publish timestamps is enough: that is the only field
       * that decides whether the artifact behind them is a different one.
       */
      const sig = (m) => Object.entries(m)
        .map(([id, d]) => `${id}:${d.uploaded_at}`).sort().join('|');
      setShared((prev) => (sig(prev) === sig(next) ? prev : next));
    }).catch(() => { /* keep whatever we had; the dashboard still works */ });
  }, []);

  /*
   * The site is hosted, so an export somebody publishes in one office has to
   * reach a page already open in another. Checking on sign-in alone only covers
   * the person who reloads.
   *
   * Two triggers, both cheap — a single row per contract:
   *   focus/visibility, for the ordinary case of coming back to the tab, and
   *   a slow poll, for a screen left open all day on a wall.
   */
  useEffect(() => {
    if (!session) return undefined;
    reloadShared();

    const check = () => { if (document.visibilityState === 'visible') reloadShared(); };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 5 * 60 * 1000);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [session, reloadShared]);

  // Depend on readiness rather than the array identity: a refresh refetches
  // states.json, and keying off the new array would load the dataset a second time.
  const ready = states !== null && uploads !== null;

  /** Contracts that actually have data behind them, uploads taking precedence. */
  const available = useMemo(() => {
    if (!ready) return [];
    const byId = new Map();
    for (const s of states) byId.set(s.id, { ...s, source: 'server' });
    for (const [id, d] of Object.entries(shared)) {
      const known = STATES.find((s) => s.id === id);
      byId.set(id, {
        id, short: known?.short, name: known?.name, rows: d.rows, source: 'shared',
      });
    }
    for (const [id, up] of Object.entries(uploads)) {
      const known = STATES.find((s) => s.id === id);
      // The newer copy is the one that loads (see the loader below), so it is the one counted: a 25 Nov file kept in
      // one browser showed 7,394 on Care 360 while the shared 27 Nov export of 3,520 was what opened (the user, 27 Nov).
      const theirs = shared[id];
      if (theirs && new Date(theirs.uploaded_at) > new Date(up.uploadedAt)) continue;
      byId.set(id, {
        id, short: up.short ?? known?.short, name: up.name ?? known?.name,
        rows: up.rows, source: 'upload',
      });
    }
    const built = STATES.map((s) => byId.get(s.id)).filter(Boolean);

    /*
     * Scope is the account's contract list from the login sheet — "Only KL",
     * "Only AP", "All". Filtering here rather than in the switcher means a
     * contract outside scope is not merely unclickable: it is never loaded, so
     * its dictionaries and figures never reach the page at all.
     *
     * Only applied once a profile exists. A build with no Supabase has no
     * accounts and therefore no scope to enforce.
     */
    if (!profile) return built;
    return built.filter((s) => profile.scope?.includes(s.id));
  }, [ready, states, uploads, shared, profile]);

  /**
   * The contracts this account is entitled to, whether or not any data has
   * arrived for them. `available` is the intersection with what is loaded; this
   * is the other half, and the two answer different questions — "you have no
   * contract" versus "your contract has no export yet".
   */
  const scoped = useMemo(
    () => (profile ? STATES.filter((s) => profile.scope?.includes(s.id)) : STATES),
    [profile],
  );

  /*
   * Projects: the contracts with data, then Medtronic for those it is assigned
   * to. One project opens straight away; more open on the grid until one is
   * picked.
   */
  const hasMt = Boolean(profile) && (profile.scope?.includes(MEDTRONIC.id) || profile.role === 'admin')
    && Boolean(roleOf(mtMe));
  const hasPm = Boolean(profile) && (profile.scope?.includes(PM_PROJECT.id) || profile.role === 'admin') && Boolean(pmMe);
  const projects = useMemo(() => [
    ...available.map((s) => ({ id: s.id, short: s.short, name: s.name, rows: s.rows })),
    // Care 360's contracts show before their first upload, so the first file can be uploaded there (25 Nov).
    ...scoped.filter((s) => CARE_IDS.includes(s.id) && !available.some((a) => a.id === s.id)).map((s) => ({ id: s.id, short: s.short, name: s.name, rows: 0 })),
    ...(hasMt ? [MEDTRONIC] : []),
    ...(hasPm ? [PM_PROJECT] : []),
    ...(calMe ? [CAL_PROJECT] : []),
    // Ticked as a BEMMP module in SW Admin (KPI 0279; the user, 11 Nov), and a tracker role. A Quotation maker (0060) is
    // given in SW Admin → BEMMP → Quotation makers, which is the tick itself (the user, 16 Nov: "not showing in e1427").
    // A Quotation maker has only the quotation creator, kept to test accounts while it is rebuilt (19 Nov).
    ...(qtMe && (profile?.scope?.includes('qt') || profile?.role === 'admin' || qtMe.role === 'maker') ? [QT_PROJECT] : []),
  ], [available, scoped, hasMt, hasPm, calMe, qtMe, profile]);
  const decided = !isConfigured() || (ready && session !== undefined
    && (!session || (profileDone && mtMe !== undefined && pmMe !== undefined && calMe !== undefined && qtMe !== undefined)));
  const project = !decided ? null
    : projects.some((x) => x.id === picked) ? picked
      : projects.length === 1 ? projects[0].id : null;
  const inMt = project === MEDTRONIC.id;
  const inPm = project === PM_PROJECT.id;
  const inQt = project === QT_PROJECT.id;
  const inCal = project === CAL_PROJECT.id;
  const contractOpen = Boolean(project) && !inMt && !inPm && !inQt && !inCal;
  /** A Care contract in scope but with no file yet: opens its own upload page, never another contract. */
  const emptyCare = contractOpen && ready && CARE_IDS.includes(picked) && !available.some((a) => a.id === picked);

  const [careOpen, setCareOpen] = useState(false);
  const pickProject = useCallback((id) => {
    setPicked(id);
    try { localStorage.setItem(PROJECT_KEY, id); } catch { /* forgets on reload, nothing more */ }
    if (id !== MEDTRONIC.id && id !== PM_PROJECT.id && id !== QT_PROJECT.id && id !== CAL_PROJECT.id) setStateId(id);
  }, []);
  const toProjects = useCallback(() => {
    setPicked(null);
    try { localStorage.removeItem(PROJECT_KEY); } catch { /* as above */ }
  }, []);

  // Dictionaries are per state, so the dataset and every filter reload together.
  // Nothing loads until a contract is open: the grid and Medtronic need none of it.
  useEffect(() => {
    if (!ready || !available.length || !contractOpen || emptyCare) return undefined;
    const target = available.some((s) => s.id === stateId) ? stateId : available[0].id;
    if (target !== stateId) { setStateId(target); return undefined; }

    let cancelled = false;
    setBusy(true);
    setDrawerRow(null);

    const load = (async () => {
      /*
       * Whichever export is newer wins, not whichever is closer.
       *
       * This browser's own upload used to take precedence unconditionally, which
       * quietly broke the thing publishing exists for: somebody who uploaded on
       * Monday went on seeing Monday's figures all week while the rest of the
       * team had Thursday's. Nobody would notice — the numbers look like numbers.
       *
       * A tie goes to the local copy, because a tie means it is the same export
       * and the local one is already on the disk.
       */
      const mine = uploads[target];
      const theirs = shared[target];
      const preferShared = theirs
        && (!mine || new Date(theirs.uploaded_at) > new Date(mine.uploadedAt));

      /*
       * A shared artifact that will not load must not take the page down with
       * it. There is very often a perfectly good copy behind it — this browser's
       * own upload, or whatever the server build shipped — and a dead-end error
       * screen hides all of them. It happened: a stale `tickets.bin.gz` held in
       * one browser's HTTP cache blanked the whole deployment.
       *
       * Reported to the console rather than swallowed, because the next thing
       * shown is a *different* export and silently substituting one for another
       * is how somebody reads Monday's figures on Thursday.
       */
      /*
       * Kept so the fallback can report it.
       *
       * Falling back is right; reporting the fallback's own failure is not.
       * On the hosted build there are no local artifacts and never will be —
       * a missing path is rewritten to index.html, so the fetch succeeds,
       * the JSON parse does not, and everybody was shown "Unexpected token
       * '<'" with an instruction to run a build script they have no
       * checkout for. The thing that actually went wrong was the shared
       * export, and it was only ever written to the console.
       */
      let sharedError = null;

      const tryShared = async () => {
        try {
          const s = await fetchSharedDataset(target, theirs);
          return s ? datasetFrom(s.meta, s.buffer, 'shared') : null;
        } catch (e) {
          sharedError = e;
          console.error(`Shared ${target} export could not be read, falling back:`, e);
          return null;
        }
      };

      if (preferShared) {
        const s = await tryShared();
        if (s) return s;
      }
      if (mine) {
        const u = await getUpload(target);
        if (u) return datasetFrom(u.meta, u.buffer, 'upload');
      }
      if (theirs && !preferShared) {
        const s = await tryShared();
        if (s) return s;
      }
      try {
        return await loadDataset(target, dataVersion);
      } catch (e) {
        // The local copy is a developer's convenience. If the published one
        // is what failed, that is the sentence worth putting on screen.
        if (sharedError) throw sharedError;
        throw e;
      }
    })();

    load
      .then((data) => {
        if (cancelled) return;
        setDs(data);
        /*
         * The filters survive anything short of the export actually changing.
         *
         * This effect resets them, and it re-runs for reasons that have nothing
         * to do with the data — a token refresh on window focus was enough. The
         * signature is what a filter selection is meaningful against: another
         * contract, a different number of rows, a different date range or a
         * different source all invalidate it, and a re-run over the same export
         * does not. Belt and braces against every other cause of a re-run, found
         * or not: whatever wakes this effect, a selection is not lost by it.
         */
        const sig = `${data.meta.id}|${data.source}|${data.meta.rows}`
          + `|${data.meta.dateRange.minDay}|${data.meta.dateRange.maxDay}`;
        if (loadedSig.current !== sig) {
          loadedSig.current = sig;
          setFilters(defaultFiltersFor(data));
        }
        setBusy(false);
        localStorage.setItem(STATE_KEY, target);
      })
      .catch((e) => { if (!cancelled) { setError(e.message); setBusy(false); } });
    return () => { cancelled = true; };
  }, [ready, available, stateId, dataVersion, uploads, shared, contractOpen, emptyCare]);

  /** A freshly parsed workbook becomes the active dataset immediately. */
  const onUploaded = useCallback((id, meta, buffer) => {
    const next = datasetFrom(meta, buffer, 'upload');
    /*
     * The list of uploads first, then everything else in the same update.
     *
     * The loader checks the chosen contract against the contracts that have
     * data, and it learns about this upload from that list. Choosing the
     * contract before the list had caught up sent a contract with nothing else
     * behind it — Uttar Pradesh's first export — straight back to the first
     * contract in the switcher, with the new export loaded and not on screen.
     */
    listUploads()
      .catch(() => null)
      .then((list) => {
        if (list) setUploads(list);
        setDs(next);
        // The saved default is resolved against the dictionaries of *this* export,
        // so a district that has left the contract simply drops out of it.
        setFilters(defaultFiltersFor(next));
        setStateId(id);
        setError(null);
        setBusy(false);
        setShowUpload(false);
      });
  }, []);

  // A finished rebuild replaces the artifact on disk; pull it in without a reload.
  const onRefreshed = useCallback(() => setDataVersion(String(Date.now())), []);

  const referenceDay = ds ? ds.meta.dateRange.maxDay : 0;

  useEffect(() => {
    if (ds) document.title = `BEMMP Dashboard — ${ds.meta.name}`;
  }, [ds]);

  /*
   * The account's area scope, resolved against this export's dictionaries.
   *
   * Set before anything queries, and recomputed when either the profile or the
   * dataset changes — the names are stored per account but the ids they resolve
   * to belong to whichever export is loaded. `useMemo` rather than an effect so
   * it is in place for the very first `filterRows` below rather than one render
   * late, which would flash the whole contract's figures at somebody scoped to
   * one district.
   */
  const area = useMemo(() => {
    const limit = areaLimitFor(ds, profile);
    setAreaLimit(limit);
    return limit;
  }, [ds, profile]);

  const assetRow = care ? assetRows[ds?.meta.id] : null;
  const [assets, setAssets] = useState(null);
  useEffect(() => {
    let live = true;
    setAssets(null);
    if (assetRow) fetchAssets(assetRow.state, assetRow.version).then((m) => { if (live) setAssets(m); }).catch(() => {});
    return () => { live = false; };
  }, [assetRow?.state, assetRow?.version]);
  // What AMC / CAMC is read from: the ticket's own Contract Category once uploads carry it (the user, 27 Nov), the
  // asset master by barcode for those that do not. Null when neither is there.
  const contractAssets = useMemo(
    () => (care && ds && (assets || hasTicketContract(ds)) ? (assets ?? new Map()) : null),
    [care, ds, assets],
  );
  // Care 360's AMC / CAMC filter (the user, 26 Nov): the contract type comes from the asset master by barcode, so it
  // rides into every filterRows as a row mask rather than a column.
  const contractMask = useMemo(() => {
    const want = chosenFilters?.contract;
    if (!care || !contractAssets || !want?.size || !ds) return null;
    const m = new Uint8Array(ds.rows);
    for (let i = 0; i < ds.rows; i++) if (want.has(contractOf(ds, contractAssets, i))) m[i] = 1;
    return m;
  }, [care, contractAssets, ds, chosenFilters?.contract]);
  // Care 360's Ticket Status per row (the user, 27 Nov: a filter beside Status, and the Report's Pending split). Read
  // again when the tracker saves one, which it announces.
  const [careNotes, setCareNotes] = useState(null);
  const careState = care ? ds?.meta.id : null;
  useEffect(() => {
    if (!careState) { setCareNotes(null); return undefined; }
    let live = true;
    const read = () => loadCareStatuses(careState).then((m) => { if (live) setCareNotes(m); }).catch(() => { if (live) setCareNotes(new Map()); });
    read();
    window.addEventListener('care-status-changed', read);
    return () => { live = false; window.removeEventListener('care-status-changed', read); };
  }, [careState]);
  const ticketStatus = useMemo(() => (care && ds && careNotes ? statusByRow(ds, careNotes) : null), [care, ds, careNotes]);
  // The filter lists only the statuses some call has (the user, 27 Nov), and keeps the one already picked.
  const statusChoices = useMemo(() => {
    if (!ticketStatus) return null;
    const have = new Set(ticketStatus);
    return STATUS_CHOICES.filter((k) => have.has(k) || chosenFilters?.ticketStatus?.has(k));
  }, [ticketStatus, chosenFilters?.ticketStatus]);
  const statusMask = useMemo(() => {
    const want = chosenFilters?.ticketStatus;
    if (!ticketStatus || !want?.size) return null;
    const m = new Uint8Array(ticketStatus.length);
    for (let i = 0; i < m.length; i++) if (want.has(ticketStatus[i])) m[i] = 1;
    return m;
  }, [ticketStatus, chosenFilters?.ticketStatus]);
  // Added filters, any TM export or asset master column (the user, 28 Nov).
  const extraRowMask = useMemo(
    () => (care && ds ? extraMask(ds, assets, chosenFilters?.extra) : null),
    [care, ds, assets, chosenFilters?.extra],
  );
  const filters = useMemo(() => {
    const masks = [contractMask, statusMask, extraRowMask].filter(Boolean);
    if (!chosenFilters || !masks.length) return chosenFilters;
    let keepMask = masks[0];
    if (masks.length > 1) {
      keepMask = new Uint8Array(masks[0].length);
      for (let i = 0; i < keepMask.length; i++) keepMask[i] = masks.every((m) => m[i]) ? 1 : 0;
    }
    return { ...chosenFilters, keepMask };
  }, [chosenFilters, contractMask, statusMask, extraRowMask]);
  // The drill panels read contract type as one more column (the user, 26 Nov: "contract type also, before zone").
  const [barSlot, setBarSlot] = useState(null);
  const drillDs = useMemo(() => {
    if (!care || !contractAssets || !ds) return ds;
    const names = [];
    const ids = new Map();
    const col = new Int32Array(ds.rows);
    for (let i = 0; i < ds.rows; i++) {
      const t = contractOf(ds, contractAssets, i);
      let id = ids.get(t);
      if (id === undefined) { id = names.length; names.push(t); ids.set(t, id); }
      col[i] = id;
    }
    return { ...ds, cols: { ...ds.cols, contractType: col }, dict: { ...ds.dict, contractType: names } };
  }, [care, contractAssets, ds]);
  // The filter's choices: what the calls themselves carry, most calls first (not "Not in asset master").
  const contractTypes = useMemo(() => {
    if (!care || !contractAssets || !drillDs?.cols.contractType) return null;
    const n = new Map();
    for (const id of drillDs.cols.contractType) n.set(id, (n.get(id) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([id]) => drillDs.dict.contractType[id]).filter((k) => k && !/^not in/i.test(k));
  }, [care, contractAssets, drillDs]);

  const idx = useMemo(
    () => (ds && filters ? filterRows(ds, filters) : null),
    [ds, filters, area],
  );
  /*
   * The newest logged date whose fix verdict is final — the same cutoff the FTFR
   * chart stops at, so the tile and the line cannot disagree. Monday's last
   * settled day is Friday; Tuesday's is Sunday.
   */
  const ftfrThrough = useMemo(
    () => (ds ? ftfrSettledThrough(referenceDay, maxResolvedDay(ds)) : 0),
    [ds, referenceDay],
  );

  const summary = useMemo(
    () => (idx ? summarize(ds, idx, referenceDay, { ftfrThrough }) : null),
    [ds, idx, referenceDay, ftfrThrough],
  );
  const repeats = useMemo(() => (idx ? analyzeRepeats(ds, idx) : null), [ds, idx]);
  // Response over the calls whose Job Start Date is in the range (27 Nov); resolution over those whose Job End Date is (26 Nov).
  // Closed in range, whenever raised: what Resolution TAT is measured over.
  const careEnded = useMemo(
    () => (idx && care ? endedIn(ds, allDates(ds, filters), filters.dayFrom, filters.dayTo) : []),
    [ds, idx, care, filters],
  );
  // Started in range, whenever raised: what Response TAT is measured over (the user, 27 Nov).
  const careStarted = useMemo(
    () => (idx && care ? startedIn(ds, allDates(ds, filters), filters.dayFrom, filters.dayTo) : []),
    [ds, idx, care, filters],
  );
  const careTat = useMemo(
    () => {
      if (!idx || !care) return null;
      const ended = careEnded;
      // Each measure again on Breakdown and on PMS jobs alone, shown small on the tile (the user, 26 Nov).
      const raisedBy = byJob(ds, idx); const endedBy = byJob(ds, ended); const startedBy = byJob(ds, careStarted);
      const part = (key) => {
        const t = averageTat(ds, startedBy[key], endedBy[key]);
        const s = summarize(ds, raisedBy[key], referenceDay, { ftfrThrough });
        return { repeats: analyzeRepeats(ds, raisedBy[key]).followUps, ftfrPct: s.ftfrPct, ...t };
      };
      // FTFR is Breakdown calls only (the user, 26 Nov: "ftfr pms not needed"), by AMC / CAMC once assets are in.
      const settled = Array.from(idx).filter((i) => ds.cols.loggedDay[i] <= ftfrThrough);
      const byType = (t) => ftfrOf(ds, settled.filter((i) => contractOf(ds, contractAssets, i) === t)).pct;
      return {
        ...averageTat(ds, careStarted, ended), notStarted: notStarted(ds, idx), split: jobSplit(ds, idx),
        breakdown: part('breakdown'), pms: part('pms'),
        ftfr: ftfrOf(ds, settled),
        ftfrByType: contractAssets ? { AMC: byType('AMC'), CAMC: byType('CAMC') } : null,
        contracts: contractAssets ? contractTable(ds, contractAssets, { raised: Array.from(idx), started: careStarted, ended, ftfrRows: settled }) : null,
      };
    },
    [ds, idx, care, careEnded, careStarted, referenceDay, ftfrThrough, contractAssets],
  );

  // Uptime % over the dashboard's From – To, every asset master barcode (the user, 27 Nov).
  const uptime = useMemo(() => (care ? careUptime(ds, filters, assets) : null), [care, ds, filters, assets]);
  const uptimeTile = useMemo(() => {
    if (!uptime) return null;
    const by = new Map(uptimeBy(uptime.list, 'contract').map((g) => [g.name, g.uptime]));
    return { value: uptime.uptime, amc: by.get('AMC') ?? null, camc: by.get('CAMC') ?? null };
  }, [uptime]);

  // Until the user picks one, granularity follows the width of the selected range.
  const autoGranularity = filters
    ? defaultGranularity(filters.dayFrom, filters.dayTo)
    : 'month';
  const activeGranularity = granularity ?? autoGranularity;

  const series = useMemo(
    () => (idx ? buildSeries(ds, idx, activeGranularity, referenceDay) : []),
    [ds, idx, activeGranularity, referenceDay],
  );
  // Care 360 has no penalty, so no penalty chart (the user, 26 Nov).
  // Uptime % joins Care 360's chart (the user, 28 Nov), drawn from the Uptime tab's own per-period figures.
  const metrics = care
    ? [...METRICS.filter((m) => m.id !== 'penalty'), {
      id: 'uptime', tab: 'Uptime %', label: 'Uptime %', color: 'var(--status-good)', value: (d) => d.pct, percent: true, floor90: true, noun: 'assets',
      caption: 'Breakdown downtime against every asset in the master, AMC and CAMC',
    }]
    : METRICS;
  const metric = metrics.find((m) => m.id === metricId) ?? metrics[0];
  // Breakdown and PMS each on their own, for Care 360's split chart.
  const splitSeries = useMemo(() => {
    if (!care || !idx || metric.id === 'uptime') return null;
    const parts = byJob(ds, idx);
    const by = (rows) => new Map(buildSeries(ds, rows, activeGranularity, referenceDay).map((p) => [p.key, p]));
    // FTFR: Breakdown calls as one line per contract type, AMC and CAMC (the user, 26 Nov); Breakdown alone until
    // the asset master is in.
    if (metric.percent) {
      const lines = contractAssets
        ? [['AMC', 'var(--series-1)'], ['CAMC', 'var(--series-2)']].map(([t, color]) => ({
          key: t, label: t, color, map: by(Array.from(parts.breakdown).filter((i) => contractOf(ds, contractAssets, i) === t)),
        }))
        : [{ key: 'bd', label: 'Breakdown', color: SPLIT_COLORS.breakdown, map: by(parts.breakdown) }];
      // A contract type with no calls here (the AMC / CAMC filter) leaves the chart and its legend.
      return { lines: lines.filter((l) => [...l.map.values()].some((p) => p.volume)) };
    }
    // Repeat calls: Breakdown only, as a line (the user, 28 Nov: "repeated we dont need pms").
    if (metric.id === 'repeats') {
      return { lines: [{ key: 'bd', label: 'Breakdown', color: 'var(--series-5)', map: by(parts.breakdown) }] };
    }
    return { bd: by(parts.breakdown), pm: by(parts.pms) };
  }, [care, ds, idx, activeGranularity, referenceDay, metric.percent, metric.id, contractAssets]);

  /**
   * Two of the four metrics cannot be judged right up to the reference date, and
   * plotting the part that cannot reads as a collapse rather than as a gap.
   *
   * Dropped by period, not by day: a period survives if it *starts* on or before
   * the cutoff, so a partly-settled week or month still plots. Only the daily
   * view, where period and day are the same thing, trims to the exact date.
   */
  const plotted = useMemo(() => {
    if (!metric.through || !series.length) return series;
    const cutoff = metric.through(ds, referenceDay);
    return series.filter((p) => p.key <= cutoff);
  }, [series, metric, ds, referenceDay]);

  const bucketRows = useMemo(
    () => (idx && callView !== TRACKER && callView !== CLOSED
      ? (care ? [...rowsInBucket(ds, idx, BUCKET.OPEN), ...rowsInBucket(ds, idx, BUCKET.PARKED)] : rowsInBucket(ds, idx, callView))
      : []),
    [ds, idx, callView, care],
  );
  const penalties = useMemo(
    () => (idx ? penaltyRows(ds, idx, referenceDay) : []),
    [ds, idx, referenceDay],
  );
  const resolved = useMemo(() => (idx ? resolvedRows(ds, idx) : []), [ds, idx]);

  /**
   * What the FTFR drill measures over: every call logged, up to the last day
   * whose verdict is final — not just the calls that happen to be closed.
   *
   * The drill used to take `resolved` like the resolution measure does, so it
   * asked "of the ones we closed, how many were quick" while the tile above it
   * asked "of the ones we took, how many were quick". Two different questions
   * with the same name on them, and the drill's answer was always the kinder
   * one: it read 58.9% for South zone against a tile showing 49%.
   *
   * The cutoff is the same `ftfrThrough` the tile and the chart stop at, so a
   * call logged yesterday is not counted as a miss for a window still open.
   */
  const ftfrRows = useMemo(
    () => (idx ? idx.filter((i) => ds.cols.loggedDay[i] <= ftfrThrough) : []),
    [ds, idx, ftfrThrough],
  );

  const carePerfRows = useMemo(() => {
    if (!care || !idx) return null;
    const bd = byJob(ds, ftfrRows).breakdown;
    const ok = (key) => (i) => Number.isFinite(tatOf(ds, i)[key]);
    const inRange = new Set(idx);
    return {
      ftfr: Array.from(bd),
      response: careStarted.filter(ok('response')),
      resolution: careEnded.filter(ok('resolution')),
      same: careEnded.filter((i) => inRange.has(i) && ok('resolution')(i)),
    };
  }, [care, ds, idx, ftfrRows, careEnded, careStarted]);

  // Each FTFR-area sub-tab's own trend (the user, 28 Nov): FTFR % as the dashboard draws it, the TATs per period,
  // Breakdown and PMS as two lines.
  const perfChart = useMemo(() => {
    if (!care || !idx || !carePerfRows || (tab !== 'performance' && tab !== 'repeats')) return null;
    const g = activeGranularity;
    // Repeat calls tab: the dashboard's Repeat calls chart, Breakdown only.
    if (tab === 'repeats') {
      const m = METRICS.find((x) => x.id === 'repeats');
      const map = new Map(buildSeries(ds, byJob(ds, idx).breakdown, g, referenceDay).map((p) => [p.key, p]));
      return { metric: m, series, split: { lines: [{ key: 'bd', label: 'Breakdown', color: 'var(--series-5)', map }] } };
    }
    if (perfId === 'ftfr') {
      const m = METRICS.find((x) => x.id === 'ftfr');
      const bd = byJob(ds, idx).breakdown;
      const by = (rows) => new Map(buildSeries(ds, rows, g, referenceDay).map((p) => [p.key, p]));
      const lines = contractAssets
        ? [['AMC', 'var(--series-1)'], ['CAMC', 'var(--series-2)']].map(([t, color]) => ({
          key: t, label: t, color, map: by(Array.from(bd).filter((i) => contractOf(ds, contractAssets, i) === t)),
        }))
        : [{ key: 'bd', label: 'Breakdown', color: SPLIT_COLORS.breakdown, map: by(bd) }];
      const cutoff = m.through(ds, referenceDay);
      return {
        metric: m,
        series: series.filter((p) => p.key <= cutoff),
        split: { lines: lines.filter((l) => [...l.map.values()].some((p) => p.volume)) },
      };
    }
    const m = CARE_PERF.find((x) => x.id === perfId);
    if (!m) return null;
    const rows = carePerfRows[perfId];
    const key = perfId === 'response' ? 'response' : 'resolution';
    const field = perfId === 'response' ? 'attendedAt' : 'completedAt';
    const parts = byJob(ds, rows);
    const same = perfId === 'same';
    const map = (r) => new Map(tatSeries(ds, r, key, field, g, same).map((p) => [p.key, p]));
    return {
      metric: { label: m.label, color: m.color, value: (d) => d.tat, digits: 2, unit: ' d' },
      series: tatSeries(ds, rows, key, field, g, same),
      split: {
        lines: [
          { key: 'bd', label: 'Breakdown', color: SPLIT_COLORS.breakdown, map: map(parts.breakdown) },
          { key: 'pm', label: 'PMS', color: SPLIT_COLORS.pms, map: map(parts.pms) },
        ].filter((l) => l.map.size),
      },
    };
  }, [care, idx, carePerfRows, tab, activeGranularity, perfId, ds, referenceDay, contractAssets, series]);

  /*
   * Uptime % per period, AMC and CAMC as two lines (the user, 28 Nov: "can we have uptime graph also?"). Monthly or
   * weekly only: a day each is hundreds of passes over the calls for a line nobody reads.
   */
  const uptimeGranularity = activeGranularity === 'day' ? 'week' : activeGranularity;
  const uptimeChart = useMemo(() => {
    if (!care || !(tab === 'uptime' || (tab === 'dashboard' && metric.id === 'uptime')) || !ds || !filters || !assets?.size) return null;
    const last = Math.min(filters.dayTo, ds.meta.dateRange?.maxDay ?? filters.dayTo);
    const periods = [];
    for (let d = filters.dayFrom; d <= last;) {
      const start = periodStart(d, uptimeGranularity);
      let end = d;
      while (end + 1 <= last && periodStart(end + 1, uptimeGranularity) === start) end++;
      periods.push({ key: start, label: d > start && uptimeGranularity === 'week' ? periodLabel(d, 'day') : periodLabel(start, uptimeGranularity), from: d, to: end });
      d = end + 1;
    }
    const types = [['AMC', 'var(--series-1)'], ['CAMC', 'var(--series-2)']];
    const maps = Object.fromEntries(types.map(([t]) => [t, new Map()]));
    const series = periods.map((p) => {
      const u = careUptime(ds, { ...filters, dayFrom: p.from, dayTo: p.to }, assets);
      for (const [t] of types) {
        const sm = summaryOf((u?.list ?? []).filter((b) => b.contract === t));
        if (sm.assets && sm.uptime != null) maps[t].set(p.key, { key: p.key, volume: sm.assets, pct: sm.uptime * 100 });
      }
      return { key: p.key, label: p.label };
    });
    return {
      metric: { label: 'Uptime %', color: 'var(--status-good)', value: (d) => d.pct, percent: true, floor90: true, noun: 'assets' },
      series,
      split: { lines: types.map(([t, color]) => ({ key: t, label: t, color, map: maps[t] })).filter((l) => l.map.size) },
    };
  }, [care, tab, metric.id, ds, filters, assets, uptimeGranularity]);
  const upOnDash = metric.id === 'uptime';
  const dashSeries = upOnDash ? (uptimeChart?.series ?? []) : plotted;
  const dashSplit = upOnDash ? (uptimeChart?.split ?? { lines: [] }) : splitSeries;

  const money = MONEY.find((m) => m.id === moneyId) ?? MONEY[0];

  // Closure penalty is scoped by Resolved Date; every other view is scoped by
  // Logged Date. The dimension filters apply either way.
  const closedIdx = useMemo(
    () => (ds && filters ? filterRows(ds, filters, { dateField: 'resolvedDay' }) : []),
    [ds, filters, area],
  );

  // Accrual ignores the logged-date window on purpose: a call logged in May is
  // still running up penalty in July, which is what the workbook's AN clamp does.
  const undatedIdx = useMemo(
    () => (ds && filters ? filterRows(ds, filters, { dateField: null }) : []),
    [ds, filters, area],
  );

  /*
   * Every row still without a resolved date — open and parked both.
   *
   * The tracker's grid stays open-only, but its Summary counts both, because the
   * meeting's own workbook does: the sheet's "Total Open Calls" column is really
   * "everything unresolved", and its penalty columns then narrow to the open
   * ones. Kerala has roughly ten parked calls for every open one, so which of
   * the two a column means is the difference between 8,516 and 986.
   */
  const unresolvedRows = useMemo(
    () => (ds && undatedIdx.length
      ? Array.from(undatedIdx).filter((r) => ds.cols.bucket[r] !== BUCKET.RESOLVED)
      : []),
    [ds, undatedIdx],
  );
  // Care 360's tracker: Breakdown calls only, no PMS (the user, 28 Nov).
  const trackerRows = useMemo(() => {
    if (!care || !ds) return unresolvedRows;
    const bd = (ds.dict.lifecycle ?? []).map((t) => /breakdown/i.test(t ?? ''));
    return unresolvedRows.filter((r) => bd[ds.cols.lifecycle[r]]);
  }, [care, ds, unresolvedRows]);

  const accruing = useMemo(
    () => (idx ? accruingRows(ds, undatedIdx, filters.dayFrom, filters.dayTo) : []),
    [ds, idx, undatedIdx, filters, area],
  );

  // Both money figures feed the KPI tiles, so they are computed whichever tab is
  // showing rather than only inside the money view.
  const moneySummary = useMemo(() => {
    if (!ds) return { hasRateCard: false, perDay: 0, closure: 0, accruingCount: 0, closedCount: 0 };
    return {
      hasRateCard: Boolean(ds.meta.penaltyRates),
      perDay: accruing.reduce((sum, i) => sum + ds.cols.dayRate[i], 0),
      closure: closedIdx.reduce((sum, i) => sum + closurePenalty(ds, i), 0),
      accruingCount: accruing.length,
      closedCount: closedIdx.length,
    };
  }, [ds, accruing, closedIdx]);

  const moneyRows = money.id === 'closure' ? closedIdx : accruing;

  const moneyMeasure = useMemo(() => ({
    ...money,
    value: money.id === 'closure'
      ? (i) => closurePenalty(ds, i)
      : (i) => ds.cols.dayRate[i],
  }), [ds, money]);

  const moneyTotal = useMemo(
    () => moneyRows.reduce((sum, i) => sum + moneyMeasure.value(i), 0),
    [moneyRows, moneyMeasure],
  );

  const perfList = care ? CARE_PERF : PERFORMANCE;
  const perfMeasure = useMemo(() => {
    const base = perfList.find((m) => m.id === perfId) ?? perfList[0];
    const { cols } = ds ?? {};
    if (care && base.id !== 'ftfr') {
      const key = base.id === 'response' ? 'response' : 'resolution';
      return { ...base, value: (i) => tatOf(ds, i)[key] };
    }
    return {
      ...base,
      // `isFirstTimeFix` rather than a bare subtraction, so a Saturday call is
      // not marked a failure for the Sunday nobody works — the same rule the
      // tile and the chart use.
      value: base.id === 'ftfr'
        ? (i) => (fixedFirstTime(ds, i) ? 1 : 0)
        : (i) => cols.resolvedDay[i] - cols.loggedDay[i],
    };
  }, [ds, perfId, care, perfList]);

  const breakdowns = useMemo(() => {
    if (!idx) return null;
    const { dict } = ds;
    return {
      // Full rankings; BarList shows TOP_N of each and expands on demand.
      // Empty for a contract whose export has no zone column, which is what the
      // panel checks before rendering rather than drawing an empty heading.
      zone: topN(countBy(ds, idx, 'zone'), dict.zone, Infinity),
      district: topN(countBy(ds, idx, 'district'), dict.district, Infinity),
      facility: topN(countBy(ds, idx, 'facilityName'), dict.facilityName, Infinity),
      equipment: topN(countBy(ds, idx, 'equipment'), dict.equipment, Infinity),
      manufacturer: topN(countBy(ds, idx, 'manufacturer'), dict.manufacturer, Infinity),
      facilityType: topN(countBy(ds, idx, 'facilityType'), dict.facilityType, Infinity),
      parkedReason: topN(countBy(ds, idx, 'parkedReason'), dict.parkedReason, Infinity)
        .filter((r) => r.id >= 0),
    };
  }, [ds, idx]);

  const openBucket = useCallback((bucket) => {
    setCallView(bucket);
    setTab('calls');
  }, []);

  /*
   * Accounts is the one section that is not about the contract, so it sits at
   * the end of the rail rather than among the measures — and only for an admin.
   * As always the rail is a courtesy: `/api/users` re-checks the role against
   * the database on every request, and the profile policy is what actually
   * refuses anyone else.
   */
  const visibleTabs = useMemo(() => {
    // Uttar Pradesh has the one section, named for what it holds.
    const base = trackerOnly
      ? [showMeeting
        ? { id: 'calls', label: 'Ticket tracker', short: 'Tracker' }
        : TABS.find((t) => t.id === 'calls')]
      : TABS.filter((t) => (care ? t.id !== 'money' : t.id !== 'report' && t.id !== 'uptime'));
    return isAdmin(profile)
      ? [...base, { id: 'accounts', label: 'Accounts', short: 'Accounts' }]
      : base;
  }, [profile, trackerOnly, showMeeting, care]);

  /*
   * The section on screen: the one chosen, unless this contract does not have
   * it. Derived rather than written back, like `callView` above, so going from
   * Uttar Pradesh back to Kerala returns to wherever Kerala was.
   */
  const activeTab = trackerOnly && tab !== 'accounts' ? 'calls'
    : (care && tab === 'money') || (!care && (tab === 'report' || tab === 'uptime')) ? 'dashboard' : tab;

  /*
   * Remember the view.
   *
   * What was chosen, not what is on screen: the two differ while the profile
   * is loading, and saving the screen would write the open bucket over the
   * tracker every time somebody reloaded on it.
   */
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ tab, callView: wantedCallView, perfId }));
    } catch { /* site data blocked; the app works, it just forgets */ }
  }, [tab, wantedCallView, perfId]);

  // Restoring a stored session takes a tick. Rendering the login form in that
  // tick would flash it at somebody who is already signed in.
  if (session === undefined) {
    return (
      <div className="status-msg">
        <div className="loader" aria-hidden="true" />
      </div>
    );
  }

  /*
   * Signing in belongs to the portal at app.cyrix.in, which shares this
   * database — so a session made there is already a session here and there
   * is nothing left for a login form of our own to do. Sending people back
   * to it beats a second password for the same account.
   *
   * A location assignment, not a router push: the portal sits above this
   * app's /bemmp base and is a different application entirely.
   */
  if (isConfigured() && !session) return import.meta.env.DEV ? <DevSignIn /> : <ToPortal />;

  if (!decided) {
    return (
      <div className="status-msg">
        <div className="loader" aria-hidden="true" />
      </div>
    );
  }

  if (!project && projects.length > 1) {
    // Care 360 is one module holding its two contracts, Care 360 and Private BEMMP (the user, 25 Nov).
    const care = projects.filter((x) => CARE_IDS.includes(x.id));
    const tiles = care.length ? [...projects.filter((x) => !CARE_IDS.includes(x.id)), { id: 'care360', short: 'C360', name: 'Care 360', rows: care.reduce((t, x) => t + (x.rows ?? 0), 0) }] : projects;
    if (care.length && (careOpen || tiles.length === 1)) {
      return <ProjectHome projects={care} title="Care 360" onBack={tiles.length > 1 ? () => setCareOpen(false) : undefined} onPick={pickProject} profile={profile} narrow={narrow} onSignOut={signOutToPortal} />;
    }
    return <ProjectHome projects={tiles} onPick={(id) => (id === 'care360' ? setCareOpen(true) : pickProject(id))} profile={profile} narrow={narrow} onSignOut={signOutToPortal} />;
  }

  if (inMt) {
    return (
      <MedtronicApp
        me={mtMe}
        profile={profile}
        narrow={narrow}
        onSignOut={signOutToPortal}
        switcher={(
          <ProjectSwitcher
            projects={projects}
            active={MEDTRONIC.id}
            onChange={pickProject}
            onHome={projects.length > 1 ? toProjects : undefined}
          />
        )}
      />
    );
  }

  if (inQt) {
    return (
      <QuotationApp
        me={qtMe}
        profile={profile}
        narrow={narrow}
        onSignOut={signOutToPortal}
        switcher={(
          <ProjectSwitcher
            projects={projects}
            active={QT_PROJECT.id}
            onChange={pickProject}
            onHome={projects.length > 1 ? toProjects : undefined}
          />
        )}
      />
    );
  }

  if (inCal) {
    return (
      <CalibrationApp
        me={calMe}
        profile={profile}
        narrow={narrow}
        onSignOut={signOutToPortal}
        switcher={(
          <ProjectSwitcher
            projects={projects}
            active={CAL_PROJECT.id}
            onChange={pickProject}
            onHome={projects.length > 1 ? toProjects : undefined}
          />
        )}
      />
    );
  }

  if (inPm) {
    return (
      <PmApp
        me={pmMe}
        profile={profile}
        narrow={narrow}
        onSignOut={signOutToPortal}
        switcher={(
          <ProjectSwitcher
            projects={projects}
            active={PM_PROJECT.id}
            onChange={pickProject}
            onHome={projects.length > 1 ? toProjects : undefined}
          />
        )}
      />
    );
  }

  if (error) {
    return (
      <div className="status-msg">
        <p>The dashboard could not load this contract's export.</p>
        <p className="status-detail">{error}</p>
        {/* Only a checkout has a build script to run. Everybody else needs
            to know who to tell, not what command to type. */}
        {isConfigured()
          ? <p>Try reloading. If it keeps happening, tell whoever published the export.</p>
          : <p>Run <code>npm run build:data</code>, then reload.</p>}
      </div>
    );
  }

  /*
   * Signed in with no contract at all. Only a genuinely empty scope reaches this
   * — the test used to be "nothing is loaded", which on the hosted build is the
   * normal state before anyone has uploaded, so an account with Kerala assigned
   * was told Kerala was not assigned to it and given a sign-out button as its
   * only way forward.
   */
  if (ready && profile && !scoped.length) {
    return (
      <div className="status-msg">
        <p>No BEMMP project is assigned to <strong>{profile.code}</strong>.</p>
        <p>Ask your project head to add one, then sign in again.</p>
        <button type="button" className="sign-out" onClick={signOutToPortal} title="Sign out"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 17l5-5-5-5" /><path d="M20 12H9" /><path d="M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6" /></svg><span>Sign out</span></button>
      </div>
    );
  }

  // Nothing built and nothing uploaded — the static-hosting case. Ask for a file
  // rather than showing an empty dashboard.
  if ((ready && !available.length) || emptyCare) {
    return (
      <>
        <div className="app">
          <header className="masthead">
            <div className="brand">
              {/* Plain anchor, not a router link: the portal sits above
                  this app's /bemmp base. */}
              {emptyCare && <button type="button" className="project-home-back" onClick={toProjects} aria-label="Back to projects">‹</button>}
              <a className="brand-home" href="/" aria-label="All Cyrix modules" title="All Cyrix modules">
                <Logo height={36} />
              </a>
              <div className="brand-divider" aria-hidden="true" />
              <div className="brand-text">
                <h1>BEMMP Service Dashboard</h1>
                <Tagline />
              </div>
            </div>
            {/* This screen has no rail to put them in — there is no dataset
                yet, so there are no sections to navigate. The controls stay
                in the masthead here and move into the rail on the screen
                that has one. */}
            <div className="masthead-right">
              {profile && (
                <span className="who" title={`Signed in as ${profile.code}`}>
                  <span className="who-name">{firstName(profile)}</span>
                  <Avatar name={profile.full_name} src={profile.avatar} />
                </span>
              )}
              <div className="toggle-group">
                <ThemeToggle />
              </div>
              {profile && (
                <button type="button" className="sign-out" onClick={signOutToPortal} title="Sign out"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 17l5-5-5-5" /><path d="M20 12H9" /><path d="M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6" /></svg><span>Sign out</span></button>
              )}
            </div>
          </header>
          {/* Only this account's contracts: offering a Kerala coordinator the
              Andhra slot invites an upload that scope would then hide. */}
          <UploadPanel
            contracts={emptyCare ? scoped.filter((x) => x.id === picked) : scoped}
            serverStates={states}
            shared={shared}
            onLoaded={onUploaded}
            onPublished={reloadShared}
            landing
          />
        </div>
      </>
    );
  }

  if (!ds || !filters || !idx) {
    return (
      <>
        <div className="status-msg">
          <div className="loader" aria-hidden="true" />
          <p>Loading ticket data…</p>
        </div>
      </>
    );
  }

  const { meta, dict } = ds;

  return (
    <>
      <div className={`app${busy ? ' is-busy' : ''}${showCyra ? ' has-cyra' : ''}`}>
        <header className="masthead">
          <div className="brand">
            <a className="brand-home" href="/" aria-label="All Cyrix modules" title="All Cyrix modules">
              <Logo height={36} />
            </a>
            <div className="brand-divider" aria-hidden="true" />
            <div className="brand-text">
              <h1>BEMMP Service Dashboard</h1>
              <Tagline />
              <div className="sub">
                <span className="live-dot" aria-hidden="true" />
                {meta.name} · {meta.rows.toLocaleString()} tickets ·{' '}
                {formatDay(meta.dateRange.minDay)} to {formatDay(referenceDay)}
              </div>
            </div>
          </div>
          <div className="masthead-right">
            {!narrow && (
              <ProjectSwitcher
                projects={projects}
                active={stateId}
                onChange={pickProject}
                onHome={projects.length > 1 ? toProjects : undefined}
                busy={busy}
              />
            )}
            <div className="toggle-group">
              <RefreshButton onRefreshed={onRefreshed} />
              {/* On a desktop, loading data, the theme and signing out live
                  in the rail. What stays here belongs to the figures on
                  screen — which contract, and how fresh — not the session. */}
            </div>
            {/* On a phone the rail is a strip along the bottom carrying the
                sections, so the account controls come back up here — which
                is where Spare keeps them at this width too. Icons only:
                their labels are hidden below 860px, and four labelled pills
                would be wider than the phone.

                The face and the name belong to this group rather than
                sitting above it. On a desktop the rail already carries
                both, pinned to its foot, so a second copy in the masthead
                was the same person shown twice on one screen — and the
                two are far enough apart that it reads as two accounts
                before it reads as one. Below 861px .sidenav-foot is
                display:none and this is the only copy, which is exactly
                the condition `narrow` already describes. */}
            {narrow && (
              <>
                {profile && (
                  <span className="who" title={`Signed in as ${profile.code}`}>
                    <span className="who-name">{firstName(profile)}</span>
                    <Avatar name={profile.full_name} src={profile.avatar} />
                  </span>
                )}
                <ThemeToggle />
                <button
                  type="button"
                  className="icon-toggle"
                  onClick={() => setShowUpload(true)}
                  title="Load a TM export from this device"
                  aria-label="Load a TM export from this device"
                >
                  <DataIcon />
                </button>
                {profile && (
                  <button
                    type="button"
                    className="icon-toggle"
                    onClick={signOutToPortal}
                    title={`Signed in as ${profile.code} — sign out`}
                    aria-label="Sign out"
                  >
                    <SignOutIcon />
                  </button>
                )}
              </>
            )}
          </div>
        </header>

        {/* On a phone the masthead is the mark and four icons; the project gets the row below it. */}
        {narrow && (
          <div className="project-row">
            <ProjectSwitcher
              projects={projects}
              active={stateId}
              onChange={pickProject}
              onHome={projects.length > 1 ? toProjects : undefined}
              busy={busy}
            />
          </div>
        )}

        <div className="shell">
        <SideNav
          tabs={visibleTabs}
          active={activeTab}
          onSelect={setTab}
          onUpload={() => setShowUpload(true)}
          onSignOut={signOutToPortal}
          signedIn={Boolean(profile)}
          profile={profile}
          showAccountControls={!narrow}
        />
        <div className="work">

        {showUpload && (
          <UploadPanel
            contracts={scoped.filter((x) => (care ? x.id === stateId : !CARE_IDS.includes(x.id)))}
            serverStates={states}
            shared={shared}
            onLoaded={onUploaded}
            onPublished={reloadShared}
            onClose={() => setShowUpload(false)}
            assetRows={assetRows}
            onAssetsPublished={reloadAssets}
          />
        )}

        {/* Not over Uttar Pradesh's tracker: its dates would narrow nothing
            there, and every column in the grid filters itself. */}
        {!trackerOnly && (
          <Filters
            ds={ds}
            assets={care ? assets : null}
            filters={chosenFilters}
            setFilters={setFilters}
            contractTypes={contractTypes}
            ticketStatuses={care ? statusChoices : null}
            slotRef={care ? setBarSlot : null}
            slotTall={activeTab === 'performance' || (activeTab === 'calls' && callView !== TRACKER && callView !== CLOSED)}
          />
        )}

        <div className="tabview" key={activeTab}>

        {activeTab === 'dashboard' && (
          <div className="grid" style={{ gap: 16 }}>
            <KpiTiles
              summary={summary}
              repeats={repeats}
              penaltyDays={meta.penaltyDays}
              money={moneySummary}
              careTat={careTat}
              uptime={uptimeTile}
              onOpenUptime={() => setTab('uptime')}
              onOpenReport={() => setTab('report')}
              onOpenBucket={openBucket}
              onOpenPenalty={() => { setMoneyId('calls'); setTab('money'); }}
              onOpenRepeats={() => setTab('repeats')}
              onOpenPerformance={(id) => { setPerfId(id); setTab('performance'); }}
              onOpenMoney={(id) => { setMoneyId(id); setTab('money'); }}
            />
            {care && (
              <ContractPanel
                table={careTat?.contracts}
                hasAssets={Boolean(assetRow)}
                onUpload={() => setShowUpload(true)}
              />
            )}
            <div className="panel chart-panel" style={{ '--i': 0 }}>
              <div className="chart-head">
                <div className="chart-tabs" role="tablist" aria-label="Metric">
                  {metrics.map((m) => (
                    <button
                      key={m.id} type="button" role="tab"
                      aria-selected={m.id === metric.id}
                      className="chart-tab"
                      style={{ '--tab-accent': m.color }}
                      onClick={() => setMetricId(m.id)}
                    >
                      {m.tab}
                    </button>
                  ))}
                </div>
                <div className="segmented" role="tablist" aria-label="Granularity">
                  {GRANULARITIES.filter((g) => !upOnDash || g.id !== 'day').map((g) => (
                    <button
                      key={g.id} type="button" role="tab"
                      aria-selected={g.id === (upOnDash ? uptimeGranularity : activeGranularity)}
                      onClick={() => setGranularity(g.id)}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
              <h2>{metric.label}</h2>
              <p className="caption">
                {metric.caption} · {dashSeries.length.toLocaleString()}{' '}
                {(upOnDash ? uptimeGranularity : activeGranularity) === 'month' ? 'months' : ((upOnDash ? uptimeGranularity : activeGranularity) === 'week' ? 'weeks' : 'days')}
                {granularity === null && ' · granularity follows the date range'}
                {/* Say why the line stops short, or the missing tail looks like
                    missing data. */}
                {metric.note && plotted.length < series.length
                  && ` · ${metric.note(ds, referenceDay)}`}
              </p>
              {dashSplit && (
                <div className="split-legend">
                  {dashSplit.lines
                    ? dashSplit.lines.map((l) => <span key={l.key}><i className="split-key" style={{ background: l.color }} />{l.label}</span>)
                    : (
                      <>
                        <span><i className="split-key" style={{ background: SPLIT_COLORS.breakdown }} />Breakdown</span>
                        <span><i className="split-key" style={{ background: SPLIT_COLORS.pms }} />PMS</span>
                      </>
                    )}
                </div>
              )}
              <MetricChart series={dashSeries} metric={metric} split={dashSplit} />
            </div>

            <div className="grid grid-2">
              {/* Only Kerala's export carries a zone, so this panel is present or
                  absent by contract rather than showing a single empty bar. */}
              {breakdowns.zone.length > 0 && (
                <div className="panel" style={{ '--i': 1 }}>
                  <h2>Zones</h2>
                  <p className="caption">Calls by zone · each zone drills to its districts</p>
                  <BarList
                    items={breakdowns.zone} total={summary.total} color="var(--series-4)"
                  />
                </div>
              )}
              <div className="panel" style={{ '--i': 1 }}>
                <h2>Districts</h2>
                <p className="caption">
                  Calls by district
                  {breakdowns.district.length > TOP_N
                    ? ` · ${breakdowns.district.length} in this selection, scroll for the rest`
                    : ''}
                </p>
                {/* No expander: the district list is short enough to render whole. */}
                <BarList items={breakdowns.district} total={summary.total} />
              </div>
              <div className="panel" style={{ '--i': 2 }}>
                <h2>Facilities</h2>
                <p className="caption">Calls by facility{inScope(breakdowns.facility)}</p>
                <BarList items={breakdowns.facility} total={summary.total} initial={TOP_N} />
              </div>
              <div className="panel" style={{ '--i': 3 }}>
                <h2>Equipment</h2>
                <p className="caption">
                  Calls by asset description{inScope(breakdowns.equipment)}
                </p>
                <BarList
                  items={breakdowns.equipment} total={summary.total}
                  color="var(--series-2)" initial={TOP_N}
                />
              </div>
              <div className="panel" style={{ '--i': 4 }}>
                <h2>Manufacturers</h2>
                <p className="caption">
                  Calls by manufacturer{inScope(breakdowns.manufacturer)}
                </p>
                <BarList
                  items={breakdowns.manufacturer} total={summary.total}
                  color="var(--series-3)" initial={TOP_N}
                />
              </div>
              <div className="panel" style={{ '--i': 5 }}>
                <h2>Facility types</h2>
                <p className="caption">Share of total calls{inScope(breakdowns.facilityType)}</p>
                <BarList
                  items={breakdowns.facilityType} total={summary.total}
                  color="var(--series-2)" initial={TOP_N}
                />
              </div>
              <div className="panel" style={{ '--i': 6 }}>
                <h2>Why calls are unresolved</h2>
                <p className="caption">
                  Ticket Remark on unresolved calls — these sit outside the open backlog
                </p>
                <BarList
                  items={breakdowns.parkedReason}
                  total={summary.parked}
                  color="var(--status-warning)"
                  initial={TOP_N}
                  emptyText="No unresolved calls in range"
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'calls' && (
          <>
            {/* Uttar Pradesh has one view of its calls, so nothing to switch. */}
            {!trackerOnly && !(care && !showMeeting) && (
            <div className="segmented-row">
              <div className="segmented" role="tablist" aria-label="Backlog view">
                {(care ? [BUCKET.OPEN] : [BUCKET.OPEN, BUCKET.PARKED]).map((b) => (
                  <button
                    key={b} type="button" role="tab"
                    aria-selected={callView === b}
                    onClick={() => setCallView(b)}
                  >
                    {BUCKET_LABEL[b]}
                  </button>
                ))}
                {/* The tracker is the same open backlog, in the form the meeting
                    works through it — so it belongs beside the buckets rather
                    than in a tab of its own. */}
                {showMeeting && (
                  <button
                    type="button" role="tab"
                    aria-selected={callView === TRACKER}
                    onClick={() => setCallView(TRACKER)}
                  >
                    Ticket tracker
                  </button>
                )}
                {showMeeting && (
                  <button
                    type="button" role="tab"
                    aria-selected={callView === CLOSED}
                    onClick={() => setCallView(CLOSED)}
                  >
                    Closed
                  </button>
                )}
              </div>
            </div>
            )}

            {callView === CLOSED ? (
              <Boundary name="Closed calls" resetKey={`${stateId}-closed`}>
                <ClosedCalls key={`closed-${stateId}`} state={stateId} ds={ds} onSelectRow={setDrawerRow} />
              </Boundary>
            ) : callView === TRACKER ? (
              /*
               * The whole open backlog, not the selected month.
               *
               * `undatedIdx` rather than `idx`: a call logged in October with no
               * resolved date is still open in July and still on the meeting's
               * agenda, but a logged-date window drops it — and the ones it drops
               * are the oldest, which is to say the most overdue and the most
               * expensive. On the Kerala export the month view showed 724 of 807.
               * The dimension filters still apply; only the date window is lifted,
               * exactly as it is for penalty accrual.
               *
               * Everything without a resolved date, not the open bucket. This was
               * open-only, on the argument that parked calls carry a Ticket
               * Remark putting them outside service scope and there are ten of
               * them for every open one. The meeting asked for the other nine:
               * a call parked behind a remark is still a machine that is down,
               * and not seeing it is how it stays parked. The remark is a
               * column now, so the distinction is on screen and filterable
               * rather than applied before anybody sees it.
               */
              <Boundary name="The ticket tracker" resetKey={`${stateId}-${callView}`}>
              <MeetingTab
                key={`tracker-${stateId}`}
                ds={ds}
                rows={trackerRows}
                unresolvedRows={trackerRows}
                referenceDay={referenceDay}
                canEdit={canEditMeeting(profile)}
                onSelectRow={setDrawerRow}
              />
              </Boundary>
            ) : (
              <DrillExplorer
                key={`calls-${stateId}-${callView}`}
                ds={drillDs}
                showAverages={care}
                statsLabel="Open calls"
                statsSlot={care ? barSlot : null}
                rows={bucketRows}
                referenceDay={referenceDay}
                onSelectRow={setDrawerRow}
                showAgeing
                // Only the parked bucket has remarks to explain; on the open
                // bucket the panel would be empty by definition.
                showParkedReasons={!care && callView === BUCKET.PARKED}
                intro={(n) => (care ? `${n.toLocaleString()} open calls.` : callView === BUCKET.OPEN
                  ? `${n.toLocaleString()} open calls — Resolved Date blank and no Ticket Remark. This is the live, actionable backlog.`
                  : `${n.toLocaleString()} unresolved calls — no Resolved Date, but out of service scope, with the reason held in Ticket Remark.`)}
              />
            )}
          </>
        )}

        {activeTab === 'performance' && (
          <>
            <div className="segmented-row perf-row">
              <div className="segmented" role="tablist" aria-label="Performance measure">
                {perfList.map((m) => (
                  <button
                    key={m.id} type="button" role="tab"
                    aria-selected={perfMeasure.id === m.id}
                    onClick={() => setPerfId(m.id)}
                  >
                    {m.tab}
                  </button>
                ))}
              </div>
            </div>
            {perfChart && (
              <div className="panel chart-panel" style={{ '--i': 0, marginBottom: 16 }}>
                <div className="chart-head">
                  <h2>{perfChart.metric.label}</h2>
                  <div className="segmented" role="tablist" aria-label="Granularity">
                    {GRANULARITIES.map((g) => (
                      <button key={g.id} type="button" role="tab" aria-selected={g.id === activeGranularity} onClick={() => setGranularity(g.id)}>
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="split-legend">
                  {perfChart.split.lines.map((l) => <span key={l.key}><i className="split-key" style={{ background: l.color }} />{l.label}</span>)}
                </div>
                <MetricChart series={perfChart.series} metric={perfChart.metric} split={perfChart.split} />
              </div>
            )}
            <DrillExplorer
              key={`perf-${stateId}-${perfId}`}
              ds={drillDs}
              showAverages={care}
              statsSlot={care ? barSlot : null}
              rows={carePerfRows ? carePerfRows[perfMeasure.id] : (perfId === 'ftfr' ? ftfrRows : resolved)}
              referenceDay={referenceDay}
              onSelectRow={setDrawerRow}
              measure={perfMeasure}
              /* Only for resolution. Over the FTFR row set most rows are still
                 open, so a "days to fix" column would be mostly blank and the
                 slowest-first sort would rank on a number half of them lack. */
              showResolutionColumn={!care && perfId === 'resolution'}
              intro={(n) => (care ? `${perfMeasure.caption} · ${n.toLocaleString()} calls.` : perfId === 'ftfr'
                ? `${perfMeasure.caption}. Measured over the ${n.toLocaleString()} calls `
                  + `logged in range whose window has closed — a call still open is a call `
                  + `that was not fixed in time, so it counts against the rate rather than `
                  + `being left out. Groups with fewer than ${perfMeasure.minSamples} logged `
                  + `calls are left out of the ranking.`
                : `${perfMeasure.caption}. Measured over the ${n.toLocaleString()} resolved `
                  + `calls in range — an open call has no resolution time. Groups with fewer `
                  + `than ${perfMeasure.minSamples} resolved calls are left out of the ranking.`
              )}
            />
          </>
        )}

        {activeTab === 'uptime' && care && (
          <Boundary name="Uptime" resetKey={stateId}>
            {uptimeChart?.split.lines.length > 0 && (
              <div className="panel chart-panel" style={{ '--i': 0, marginBottom: 16 }}>
                <div className="chart-head">
                  <h2>Uptime %</h2>
                  <div className="segmented" role="tablist" aria-label="Granularity">
                    {GRANULARITIES.filter((g) => g.id !== 'day').map((g) => (
                      <button key={g.id} type="button" role="tab" aria-selected={g.id === uptimeGranularity} onClick={() => setGranularity(g.id)}>
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="split-legend">
                  {uptimeChart.split.lines.map((l) => <span key={l.key}><i className="split-key" style={{ background: l.color }} />{l.label}</span>)}
                </div>
                <MetricChart series={uptimeChart.series} metric={uptimeChart.metric} split={uptimeChart.split} />
              </div>
            )}
            <CareUptime key={stateId} uptime={uptime} />
          </Boundary>
        )}

        {activeTab === 'report' && care && (
          <Boundary name="The report" resetKey={stateId}>
            <CareReport key={stateId} ds={ds} filters={filters} assets={contractAssets} uptimeAssets={assets} ticketStatus={ticketStatus} />
          </Boundary>
        )}

        {activeTab === 'money' && (
          <>
            <div className="segmented-row">
              <div className="segmented" role="tablist" aria-label="Penalty measure">
                {MONEY.map((m) => (
                  <button
                    key={m.id} type="button" role="tab"
                    aria-selected={moneyId === m.id}
                    onClick={() => setMoneyId(m.id)}
                  >
                    {m.tab}
                  </button>
                ))}
              </div>
            </div>
            {money.money === false ? (
              <DrillExplorer
                key={`penalty-${stateId}`}
                ds={drillDs}
                rows={penalties}
                referenceDay={referenceDay}
                onSelectRow={setDrawerRow}
                showAgeing
                showPenaltyColumn
                intro={(n) => (
                  `${n.toLocaleString()} penalty calls — open ${describeSla(meta.penaltyDays)}, `
                  + `measured as of ${formatDay(referenceDay)}. ${slaExample(meta.penaltyDays)}`
                )}
              />
            ) : !meta.penaltyRates ? (
              <div className="panel">
                <h2>No rate card for {meta.name}</h2>
                <p className="caption">
                  The penalty rate bands come from the state config. Kerala's are taken
                  from <code>KL Penalty Logic.xlsx</code>; no equivalent has been supplied
                  for {meta.name}, so money figures are not calculated here. Its export
                  does carry its own Penalty Down Days and Penalty Amount columns, which
                  are preserved in the artifact and can be surfaced once the rate card is
                  confirmed.
                </p>
              </div>
            ) : (
              <DrillExplorer
                key={`money-${stateId}-${moneyId}`}
                ds={drillDs}
                rows={moneyRows}
                referenceDay={referenceDay}
                onSelectRow={setDrawerRow}
                measure={moneyMeasure}
                showResolutionColumn={money.id === 'closure'}
                intro={(n) => (
                  `${money.id === 'closure' ? inr(moneyTotal) : `${inr(moneyTotal)} per day`}`
                  + ` across ${n.toLocaleString()} tickets. ${money.caption}. `
                  + (money.id === 'closure'
                    ? 'Scoped by Resolved Date, so a ticket logged months earlier counts '
                      + 'in the period it was closed. Tickets closed inside the grace '
                      + 'window contribute nothing.'
                    : 'Tickets exempted by an RBER date, a ticket remark or a standby '
                      + 'request are excluded, matching column AL.')
                )}
              />
            )}
          </>
        )}

        {activeTab === 'repeats' && (
          <>
            {perfChart && (
              <div className="panel chart-panel" style={{ '--i': 0, marginBottom: 16 }}>
                <div className="chart-head">
                  <h2>{perfChart.metric.label}</h2>
                  <div className="segmented" role="tablist" aria-label="Granularity">
                    {GRANULARITIES.map((g) => (
                      <button key={g.id} type="button" role="tab" aria-selected={g.id === activeGranularity} onClick={() => setGranularity(g.id)}>
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="split-legend">
                  {perfChart.split.lines.map((l) => <span key={l.key}><i className="split-key" style={{ background: l.color }} />{l.label}</span>)}
                </div>
                <MetricChart series={perfChart.series} metric={perfChart.metric} split={perfChart.split} />
              </div>
            )}
          <DrillExplorer
            key={`repeats-${stateId}`}
            ds={drillDs}
            showAverages={care}
            statsLabel="Repeat calls"
                statsSlot={care ? barSlot : null}
            rows={idx}
            mode="repeats"
            referenceDay={referenceDay}
            onSelectRow={setDrawerRow}
            intro={(n, rep) => (
              `${rep.followUps.toLocaleString()} repeat calls — the 2nd and later call on `
              + `${rep.repeatAssets.toLocaleString()} assets, out of ${n.toLocaleString()} calls `
              + `those assets logged in total. Repeat status is re-derived at every level below.`
            )}
          />
          </>
        )}

        {activeTab === 'accounts' && isAdmin(profile) && <AdminTab
                profile={profile}
                areaOptions={{
                  zones: ds?.dict.zone ?? [],
                  districts: [...(ds?.dict.district ?? [])].sort((x, y) => x.localeCompare(y)),
                }}
              />}
        </div>
        </div>
        </div>
      </div>

      <TicketDrawer
        ds={ds}
        row={drawerRow}
        latestDay={referenceDay}
        onClose={() => setDrawerRow(null)}
        state={stateId}
      />

      {showCyra && (
      <button
        type="button"
        className="assistant-fab"
        onClick={() => setShowAssistant(true)}
        aria-label="Ask Cyra"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
             strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.3-.6L3 21l1.8-5a8.3 8.3 0 0 1-.8-3.6 8.4 8.4 0 0 1 8.5-8.4 8.4 8.4 0 0 1 8.5 8.4Z" />
        </svg>
        <span>Ask Cyra</span>
      </button>
      )}

      {showCyra && showAssistant && (
        <AssistantPanel
          ds={ds}
          referenceDay={referenceDay}
          profile={profile}
          onClose={() => setShowAssistant(false)}
        />
      )}
    </>
  );
}
