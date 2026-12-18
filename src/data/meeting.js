/**
 * The daily penalty meeting: the editable half of the open-call list.
 *
 * The split matters. Ticket facts — district, facility, equipment, down days,
 * penalty — come from the TM export and are rebuilt every time a new one lands,
 * so they are never written here. What Supabase holds is only what someone typed
 * in the meeting, keyed by ticket, and it survives the export being replaced.
 *
 * Which is the whole point of the reconcile: tomorrow's export decides which
 * tickets are still open, and yesterday's notes follow them across.
 */

import { supabase } from './supabase.js';
import { MONTHS } from './store.js';

/**
 * Columns S..AO, in sheet order, with how each is entered.
 *
 * A width is a ceiling in pixels, and only where the kind is not a good
 * enough guess: a PI number and a current-status sentence are both text
 * and want very different room, so sizing by kind alone spends the
 * screen on the short one to be kind to the long one. Dates and numbers
 * have no entry because their kind already says everything.
 */
export const MEETING_FIELDS = [
  { key: 'penalty_type', label: 'Penalty type', kind: 'select', primary: true },
  { key: 'current_status', label: 'Current status as on date', kind: 'text', primary: true , width: 320 },
  /* The Revive Lab request against the call, found from its ticket in the Revive Lab (0102) or typed; the one of
     these three anyone edits. Given and its status come from that request; Returned to engineer gave way to the
     status (the user, 1 Dec: "revive lab status, remove returned to eng"). The status is not stored: virtual. */
  // Found from the ticket only, never typed here (the user, 1 Dec); Care 360's own is typed ("care360 are typing it").
  { key: 'rl_code', label: 'Revive Lab request no', kind: 'rl', width: 150, locked: true },
  { key: 'trc_given_date', label: 'Revive Lab given', kind: 'date' },
  { key: 'rl_status', label: 'Revive Lab status', kind: 'text', virtual: true, width: 170 },
  { key: 'standby_given_date', label: 'Standby given', kind: 'date' },
  { key: 'standby_days', label: 'Standby days', kind: 'number' },
  { key: 'pi_no', label: 'PI no', kind: 'proc', width: 130 },
  { key: 'pi_date', label: 'PI date', kind: 'date' },
  { key: 'pi_tat', label: 'PI TAT', kind: 'number' },
  { key: 'pr_no', label: 'PR no', kind: 'proc', width: 130 },
  { key: 'pr_date', label: 'PR date', kind: 'date' },
  { key: 'pr_conversion_days', label: 'PR conversion days', kind: 'number' },
  { key: 'pr_remark', label: 'PR purchase remark', kind: 'text', width: 260 },
  /* Fixed choices, carried on the field rather than read from a table the
     way penalty types are: three words that only change when the process
     does, and the database checks the same list. Blank is the "—" every
     select already offers, stored as null. Each choice also carries a
     tone -- red for Cancelled, amber for Hold, blue for Clarification --
     so the column reads at a glance down a filtered grid. */
  { key: 'pr_status', label: 'PR status', kind: 'select', options: ['Cancelled', 'Clarification', 'Hold'],
    tones: { Cancelled: 'bad', Clarification: 'info', Hold: 'warn' } },
  { key: 'po_no', label: 'PO no', kind: 'proc', width: 130 },
  { key: 'po_date', label: 'PO date', kind: 'date' },
  { key: 'purchase_delay_days', label: 'Purchase delay days', kind: 'number' },
  { key: 'vendor_name', label: 'Vendor', kind: 'text', width: 200 },
  { key: 'po_status', label: 'PO status', kind: 'select', options: ['Cancelled'],
    tones: { Cancelled: 'bad' } },
  { key: 'payment_request_date', label: 'Payment requested', kind: 'date' },
  { key: 'payment_date', label: 'Payment date', kind: 'date' },
  { key: 'spare_edd', label: 'Spare EDD', kind: 'date' },
  { key: 'po_remark', label: 'PO purchase remark', kind: 'text', width: 260 },
  { key: 'payment_issue', label: 'Pending on payment?', kind: 'text', width: 190 },
  { key: 'not_in_scope_reason', label: 'Reason if out of scope', kind: 'text', width: 300 },
];

/**
 * The two fields that carry the meeting. In the source workbook penalty type is
 * filled on 99% of rows and current status on 27%; nothing else clears 3%. So
 * those two are columns in the grid and the remaining twenty-one live behind a
 * per-row expander rather than in a wall of empty cells.
 */
export const PRIMARY_FIELDS = MEETING_FIELDS.filter((f) => f.primary);
export const DETAIL_FIELDS = MEETING_FIELDS.filter((f) => !f.primary);

const PR_STATUS = MEETING_FIELDS.find((f) => f.key === 'pr_status');
const PO_STATUS = MEETING_FIELDS.find((f) => f.key === 'po_status');

/**
 * What Uttar Pradesh's meeting enters: the Open Call Tracker's columns from
 * Q, in its order (the user, 23 Sep).
 *
 * Where a column means what one of Kerala's already means it is that field —
 * current status, payment pending, PI, PR and PO — so it is stored, logged
 * and filtered the same way, under Uttar Pradesh's own name. One PO number,
 * the one with PO date and status; the template's second, in T, was the same
 * thing twice. PR and PO status choose from Kerala's lists. The rest are
 * Uttar Pradesh's own (0010_uttar_pradesh.sql).
 */
export const UP_FIELDS = [
  { key: 'current_status', label: 'Current Complaint Status', kind: 'text', primary: true, width: 300 },
  { key: 'coordinator_remark', label: 'Coordinator Remark', kind: 'text', width: 260 },
  { key: 'dm_remark', label: 'DM Remark', kind: 'text', width: 260 },
  { key: 'payment_issue', label: 'Payment Pending', kind: 'text', width: 180 },
  { key: 'edc', label: 'EDC', kind: 'date' },
  { key: 'pi_no', label: 'PI Number', kind: 'text', width: 130 },
  { key: 'pi_date', label: 'PI Date', kind: 'date' },
  { key: 'item', label: 'Item', kind: 'text', width: 200 },
  { key: 'pr_no', label: 'PR Number', kind: 'text', width: 130 },
  { key: 'pr_date', label: 'PR Date', kind: 'date' },
  { key: 'pr_remark', label: 'PR Remarks', kind: 'text', width: 260 },
  { ...PR_STATUS, label: 'PR Status' },
  { key: 'po_no', label: 'PO Number', kind: 'text', width: 130 },
  { key: 'po_date', label: 'PO Date', kind: 'date' },
  { key: 'po_remark', label: 'PO Remarks', kind: 'text', width: 260 },
  { ...PO_STATUS, label: 'PO Status' },
  { key: 'dm_name', label: 'DM Name', kind: 'text', width: 170 },
];

/** Care 360's and Private Service's one column (the user, 27 Nov), as in their Ticket Master (0094). */
export const CARE_STATUSES = ['Completed', 'Customer', 'Cyrix', 'Purchase', 'Revive Lab', 'Under Observation',
  // From the team's Pending Call - Master "Pending From" (the user, 28 Nov).
  'RBER', 'OEM', 'Warranty', 'In Transit', 'Local Purchase / Service', 'Software'];
export const CARE_TONES = {
  Completed: 'good', Customer: 'warn', Cyrix: 'bad', Purchase: 'violet', 'Revive Lab': 'magenta', 'Under Observation': 'info',
  RBER: 'orange', OEM: 'blue', Warranty: 'teal', 'In Transit': 'gold', 'Local Purchase / Service': 'slate', Software: 'pink',
};
export const CARE_STATUS_HEADING = 'Ticket Status - Pending/Completed';
export const CARE_FIELDS = [
  // Their Resolution_Summary (column U), typed by the team, not FieldPro's (the user, 28 Nov); kept in current_status.
  { key: 'current_status', label: 'Resolution Summary - Updated', kind: 'text', width: 300 },
  { key: 'ticket_status', label: CARE_STATUS_HEADING, kind: 'select', primary: true, width: 200, options: CARE_STATUSES,
    // One colour each (the user, 27 Nov: "make unique status colors").
    tones: CARE_TONES },
  // The Revive Lab ticket against the call; a press shows its summary and history (the user, 1 Dec; 0100).
  { key: 'rl_code', label: 'Revive Lab ticket', kind: 'rl', width: 150 },
  // The Pending Call - Master's columns after Pending From (the user, 28 Nov), with the two dates asked for.
  { key: 'edc', label: 'Expected call closing date', kind: 'date' },
  { key: 'pr_no', label: 'PR No', kind: 'text', width: 130 },
  { key: 'pr_date', label: 'PR Date', kind: 'date' },
  { key: 'po_no', label: 'PO No', kind: 'text', width: 130 },
  { key: 'po_date', label: 'PO Date', kind: 'date' },
  { key: 'spare_edd', label: 'Expected delivery date', kind: 'date' },
  { key: 'coordinator_remark', label: 'Remarks', kind: 'text', width: 260 },
];
const CARE = ['c360', 'pvt'];

/** A contract's meeting fields: Care 360's, Uttar Pradesh's, or Kerala's (which Andhra shares). */
export function fieldsFor(state) {
  if (CARE.includes(state)) return CARE_FIELDS;
  return state === 'up' ? UP_FIELDS : MEETING_FIELDS;
}

/** Every field anybody enters, for what a key means wherever it turns up. */
export const ALL_FIELDS = [...MEETING_FIELDS, ...UP_FIELDS.filter((u) => !MEETING_FIELDS.some((m) => m.key === u.key)), ...CARE_FIELDS];

/** What is read for a contract: its own fields, and the row's bookkeeping. */
const selectFor = (state) => ['state', 'ticket', 'closed_on', 'updated_at', 'legacy_values']
  .concat(fieldsFor(state).filter((f) => !f.virtual).map((f) => f.key))
  .join(',');

/**
 * Rows per request.
 *
 * PostgREST's own ceiling on a returned page, and a comfortable size for a
 * batch going the other way. It replaces a 400-ticket chunk that existed to
 * keep a `ticket=in.(...)` URL under the length limit — there is no such
 * list any more, so the limit that mattered is the row count.
 */
const PAGE = 1000;

/**
 * Notes for the tickets currently on screen, keyed by ticket.
 *
 * Fetched as the state's own pages, in parallel, and matched against the
 * tickets afterwards.
 *
 * It used to name the tickets: four hundred at a time in a `ticket=in.(...)`
 * list, because a longer URL is rejected. That was three round trips when the
 * tracker held the nine hundred open calls. The tracker holds every
 * unresolved call now — eight thousand three hundred — which made it
 * twenty-one round trips taken one after another, measured at 5.9 seconds
 * before a single row could be drawn.
 *
 * Asking for the state instead is fewer requests, because a page holds a
 * thousand rows rather than four hundred, and they can all be in flight at
 * once because none of them depends on the one before. Measured at 0.99
 * seconds for the same result.
 *
 * It does fetch notes for tickets the tracker is not showing — calls resolved
 * since the workbook was written. That is 681 rows in 8,976, and paying 8%
 * more data to spend a fifth of the time is not a close decision.
 *
 * `onStep` reports each completed request so the caller can show real
 * progress rather than a spinner that means nothing.
 */
export async function loadNotes(state, tickets, onStep) {
  if (!supabase || !tickets.length) return new Map();

  // The page count has to be known before the pages can be asked for
  // together, and `head` makes that a count and no rows.
  const { count, error: countError } = await supabase
    .from('meeting_note')
    .select('ticket', { count: 'exact', head: true })
    .eq('state', state);
  if (countError) throw countError;

  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE));
  let done = 0;
  onStep?.(0, pages);

  const fetched = await Promise.all(Array.from({ length: pages }, async (_, i) => {
    const { data, error } = await supabase
      .from('meeting_note')
      .select(selectFor(state))
      .eq('state', state)
      // Ordered because a range without one is not a stable window: two
      // pages could return the same row and never return another.
      .order('ticket')
      .range(i * PAGE, i * PAGE + PAGE - 1);
    if (error) throw error;
    done += 1;
    onStep?.(done, pages);
    return data;
  }));

  const wanted = new Set(tickets);
  const out = new Map();
  for (const rows of fetched) {
    for (const row of rows) if (wanted.has(row.ticket)) out.set(row.ticket, row);
  }
  return out;
}

/** The calls closed since the tracker began, with what was entered on them (the user, 3 Dec). View only. */
export async function loadClosed(state) {
  if (!supabase) return [];
  const out = [];
  for (let i = 0; ; i += 1) {
    const { data, error } = await supabase.from('meeting_note').select(selectFor(state))
      .eq('state', state).not('closed_on', 'is', null)
      .order('closed_on', { ascending: false }).order('ticket')
      .range(i * PAGE, i * PAGE + PAGE - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

/**
 * Writes one field of one ticket.
 *
 * A field at a time rather than a whole row: several people edit this grid at
 * once during the meeting, and sending the whole row would have each save
 * overwrite whatever a colleague changed in a different column since the page
 * loaded. The audit trigger records the before and after either way.
 */
export async function saveField(state, ticket, key, value) {
  if (!supabase) throw new Error('Not connected.');
  const { data, error } = await supabase
    .from('meeting_note')
    .update({ [key]: value === '' ? null : value })
    .eq('state', state)
    .eq('ticket', ticket)
    .select(selectFor(state));
  if (error) throw error;
  // Row-level security answers a refused write with success and no rows, so an
  // empty result is the signal that this account may not edit — not an error.
  if (!data.length) throw new Error('You do not have permission to edit this row.');
  return data[0];
}

/**
 * Creates note rows for tickets that have none, so a first edit has somewhere to
 * land. Runs under the signed-in user, so it is subject to the same policies.
 *
 * Together rather than one after another, for the same reason as loadNotes:
 * twenty-one sequential upserts of four hundred rows measured 5.3 seconds
 * against 0.56 for nine of a thousand run at once. The batches hold disjoint
 * tickets and conflicts are ignored rather than updated, so no two of them
 * are ever contending for the same row.
 */
export async function ensureRows(state, tickets, onStep) {
  if (!supabase || !tickets.length) return;
  const batches = [];
  for (let i = 0; i < tickets.length; i += PAGE) {
    batches.push(tickets.slice(i, i + PAGE).map((ticket) => ({ state, ticket })));
  }
  let done = 0;
  onStep?.(0, batches.length);
  await Promise.all(batches.map(async (rows) => {
    const { error } = await supabase
      .from('meeting_note')
      .upsert(rows, { onConflict: 'state,ticket', ignoreDuplicates: true });
    if (error) throw error;
    done += 1;
    onStep?.(done, batches.length);
  }));
}

/**
 * Every recorded change to one ticket, newest first.
 *
 * Goes through an RPC because `changed_by` is a uuid and `profile` is readable
 * only for your own row, so the browser cannot resolve a colleague's id to a
 * name. The function does that and hands back nothing else.
 *
 * Loaded when the log is opened rather than with the grid: the tracker carries
 * the whole open backlog, and nine hundred tickets' history is not something to
 * fetch in order to draw a column of buttons.
 */
export async function loadLog(state, ticket) {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('meeting_log', {
    p_state: state,
    p_ticket: ticket,
  });
  if (error) throw error;
  return data ?? [];
}

/**
 * Reconciles yesterday against today.
 *
 * Anything still open keeps its notes and has `last_seen` moved forward.
 * Anything that has dropped off the open list is stamped `closed_on` rather than
 * deleted — a call that reopens should not come back blank, and the meeting
 * wants a record of what was said about it. A hard purge is a separate decision.
 */
export async function reconcileOpen(state, openTickets) {
  if (!supabase) return { reopened: 0, closed: 0 };
  const { data, error } = await supabase.rpc('reconcile_open_calls', {
    p_state: state,
    p_tickets: openTickets,
  });
  if (error) throw error;
  return data?.[0] ?? { reopened: 0, closed: 0 };
}

/* ------------------------------------------------------------------ *
 * The four columns the workbook worked out rather than collected.
 * ------------------------------------------------------------------ */

/**
 * Days between two dates, or null if either is missing or unreadable.
 *
 * Whole days on the calendar, not elapsed time: both sides are pinned to
 * midnight before subtracting, so a PO raised at 18:00 and a PR at 09:00
 * the next morning is one day rather than nought.
 */
function daysBetween(later, earlier) {
  const a = dayStart(later);
  const b = dayStart(earlier);
  if (a === null || b === null) return null;
  return Math.round((a - b) / 86400000);
}

/**
 * A stored date, pinned to midnight — or null.
 *
 * Deliberately strict. This fell back to `new Date(value)` for anything
 * that was not obviously ISO, and that constructor will take almost any
 * string and return some date: "PI-4471" came back as a day in the fifth
 * century and turned a purchase delay into -892,770 days. A PO number in
 * a date column is the kind of thing that is already in the source
 * sheet, so it has to read as "nothing here" rather than as a number
 * somebody might act on.
 *
 * Everything real arrives from Postgres as YYYY-MM-DD, with or without a
 * time after it, so nothing legitimate needs the leniency.
 */
function dayStart(value) {
  if (value == null || value === '') return null;
  // An epoch, which is how `now` arrives and how a caller would pass a
  // fixed reference day. Numbers are unambiguous; strings are not, which
  // is the whole point of the rest of this function.
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const d = new Date(value);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/.exec(String(value).trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // 2026-13-40 parses as a shape and is not a day.
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

/** Today, as a date rather than a moment. */
const today = () => {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};

/**
 * What each calculated column comes to, given everything else on the row.
 *
 * These were four formulas in the workbook and four columns people
 * retyped into it. Three of them count from today, so a stored answer is
 * wrong by the next morning — they are worked out when they are shown
 * and never written down, which is also why they cannot be edited.
 *
 * PI TAT is a number of days, like the other three. The workbook's
 * formula reads as though it gives a verdict instead, and across eight
 * and a half thousand rows it never once did: the dates there are text,
 * so the subtraction always errored and the fallback always won. The
 * column people actually read has therefore always been a day count,
 * and that is what it stays — once there is a PR it is how long the PI
 * took, and until then it is how long it has been waiting.
 */
export const COMPUTED = {
  // From the call's Revive Lab request (0102); a date typed before it stays where there is none (the user, 1 Dec).
  trc_given_date: (n) => n.rl_given ?? n.trc_given_date ?? null,
  rl_status: (n) => n.rl_status_label ?? null,

  standby_days: (n, now) => daysBetween(now, n.standby_given_date),

  pi_tat: (n, now) => {
    const taken = daysBetween(n.pr_date, n.pi_date);
    return taken !== null ? taken : daysBetween(now, n.pi_date);
  },

  pr_conversion_days: (n) => daysBetween(n.po_date, n.pr_date),

  purchase_delay_days: (n, now) => daysBetween(now, n.po_date),
};

/** Each call's Revive Lab requests (0102), by the code typed against it or else by its ticket: codes and dates. */
// The BEMMP state whose Revive Lab requests a tracker looks up by ticket (the user, 1 Dec: "first check bemmp kl").
const RL_STATE = { kl: 'Kerala', up: 'Uttar Pradesh' };

export async function loadRlLinks(state) {
  if (!supabase) return { byCode: new Map(), byTicket: new Map() };
  const { data, error } = await supabase.rpc('rl_links');
  if (error) throw error;
  const byCode = new Map(); const byTicket = new Map();
  for (const x of data ?? []) {
    byCode.set(x.code, x);
    if (x.t && x.bemmp && x.s === RL_STATE[state]) byTicket.set(x.t, [...(byTicket.get(x.t) ?? []), x]);
  }
  return { byCode, byTicket };
}

/*
 * Procurement's PI / PR / PO against each ticket (0106; the user, 3 Dec). `procFill` gives a call's blanks; the
 * numbers it knows are kept here so a press on one opens its popup.
 */
const PROC = new Map();
export const PROC_KEYS = ['pi_no', 'pi_date', 'pr_no', 'pr_date', 'po_no', 'po_date', 'vendor_name'];
export const procEntry = (no) => PROC.get(String(no ?? '').trim().toUpperCase()) ?? null;
export async function loadProcLinks(state) {
  if (!supabase) return new Map();
  const { data, error } = await supabase.rpc('tracker_proc_links', { p_state: state });
  if (error) throw error;
  const byTicket = new Map();
  for (const x of data ?? []) {
    // A rejected PI is not linked (the user, 18 Dec).
    if (/^rejected$/i.test(x.status ?? '') || x.dm?.status === 'rejected') continue;
    byTicket.set(x.t, [...(byTicket.get(x.t) ?? []), x]);
    if (x.pi) PROC.set(x.pi.toUpperCase(), x);
    if (x.pr?.no) PROC.set(String(x.pr.no), x);
    if (x.po?.no) PROC.set(String(x.po.no), x);
  }
  return byTicket;
}
const day10 = (v) => (v ? String(v).slice(0, 10) : null);
const join = (xs) => [...new Set(xs.filter(Boolean).map(String))].join(', ') || null;
const first = (xs) => xs.filter(Boolean).sort()[0] ?? null;
/** The values Procurement has for one call, for the fields left blank. */
export function procFill(links, ticket, note) {
  const found = links.get(String(ticket ?? '').trim().toUpperCase());
  if (!found?.length) return null;
  const got = {
    pi_no: join(found.map((x) => x.pi)), pi_date: first(found.map((x) => x.pi_date)),
    pr_no: join(found.map((x) => x.pr?.no)), pr_date: first(found.map((x) => day10(x.pr?.at))),
    po_no: join(found.map((x) => x.po?.no)), po_date: first(found.map((x) => day10(x.po?.at))),
    vendor_name: join(found.map((x) => x.po?.vendor)),
  };
  const out = {};
  for (const k of PROC_KEYS) if ((note?.[k] == null || note[k] === '') && got[k]) out[k] = got[k];
  return out;
}

/** One call's Revive Lab fields: the codes (typed, else found), the first given and, once all are back, the last return. */
export function rlFor(links, ticket, typed) {
  const codes = typed ? String(typed).split(/\s*,\s*/).filter(Boolean) : [];
  const found = codes.length ? codes.map((c) => links.byCode.get(c)).filter(Boolean) : links.byTicket.get(String(ticket ?? '').trim().toUpperCase()) ?? [];
  if (!found.length) return null;
  const given = found.map((x) => x.given).filter(Boolean).sort()[0] ?? null;
  const back = found.every((x) => x.back) ? found.map((x) => x.back).sort().at(-1) : null;
  return { codes: codes.length ? codes : found.map((x) => x.code), given, back, found };
}

/** True for the columns nobody types into. */
export const isComputed = (key) => Object.hasOwn(COMPUTED, key);

/**
 * One calculated column for one row. Null where the dates it needs are
 * not there yet, which is most of them for most of the year.
 */
export function computeField(key, note, now = today()) {
  const fn = COMPUTED[key];
  if (!fn) return null;
  return fn(note ?? {}, now);
}

/* ------------------------------------------------------------------ *
 * Column filters.
 * ------------------------------------------------------------------ */

/**
 * What "(blank)" is, and how it stays apart from a real value.
 *
 * Filtering on nothing is half the reason to filter these columns —
 * "every call with no PI raised" is the agenda. It needs a token no cell
 * could produce, so a vendor literally named "(blank)" still filters as
 * itself. A NUL is the one character a spreadsheet cannot carry.
 */
export const BLANK = ' blank';
export const BLANK_LABEL = '(blank)';

/** A cell as the filter sees it: a string, or the blank token. */
export const asChoice = (v) => (v == null || v === '' ? BLANK : String(v));

/**
 * Each column's list of values, narrowed by the OTHER columns' filters.
 *
 * Filtering to a district and then opening Facility should offer the
 * facilities in that district rather than all four hundred in the state,
 * or the second filter is mostly options that return nothing.
 *
 * Every filter except the column's own, and that exception is the part
 * that is easy to get wrong: narrowing a list by its own filter leaves
 * it showing only what is already ticked, so there is no way to add a
 * second district or to see what you have excluded.
 */
export function buildChoices(rows, columns, activeFilters) {
  const out = {};
  for (const c of columns) {
    // What the column filters on: its own value, or — for a date and time —
    // the day it falls on (`filterBy`). The active filters arrive keyed the
    // same way; see `filterField`.
    const field = filterField(c);
    const others = activeFilters.filter(([key]) => key !== field);
    const base = others.length
      ? rows.filter((r) => others.every(([key, vals]) => vals.includes(asChoice(r[key]))))
      : rows;

    const counts = new Map();
    for (const r of base) {
      const v = asChoice(r[field]);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    const numeric = c.type === 'num';
    out[c.key] = [...counts].sort((a, b) => {
      // Blank last. It is the absence of a value rather than the smallest
      // one, and sorting it among the numbers reads as a nought that is
      // not there.
      if (a[0] === BLANK) return 1;
      if (b[0] === BLANK) return -1;
      return numeric ? Number(a[0]) - Number(b[0]) : a[0].localeCompare(b[0]);
    });
  }
  return out;
}

/**
 * The row value a column's filter reads: the column's own, unless it names
 * another. A date and time filters on its day — Excel's tree is years,
 * months and days, and a list of every second of the year is not a filter.
 */
export const filterField = (c) => c.filterBy ?? c.key;

/** The rows that pass every active filter. */
export const applyFilters = (rows, activeFilters) => (
  activeFilters.length
    ? rows.filter((r) => activeFilters.every(
      ([key, vals]) => vals.includes(asChoice(r[key])),
    ))
    : rows
);

/**
 * The rows a view is holding, in the order it chose them, with today's
 * values.
 *
 * Filtering PO no to blanks and then typing a PO number made that row
 * vanish the moment it saved — before anybody could reach PO date in
 * the same row. The filter was right that the row no longer matched; it
 * was wrong to act on it mid-entry. People took the vanishing row for a
 * failed save and typed the same PO into the next row, and the next: one
 * PO number landed on three tickets inside a minute that way.
 *
 * So the view decides membership and order when it is applied, and this
 * reads that decision back against the current rows. Edited values show;
 * the row stays put. A key whose row has gone entirely — a call that
 * closed on reload — is simply dropped.
 *
 * Deliberately handed every row rather than the searched ones: a row
 * found by searching for its PO number must not vanish because the PO
 * number was the thing being corrected.
 */
export function holdRows(keys, rows, keyOf = (r) => r.ticket) {
  const byKey = new Map(rows.map((r) => [keyOf(r), r]));
  const out = [];
  for (const k of keys) {
    const r = byKey.get(k);
    if (r) out.push(r);
  }
  return out;
}

/* ===================================================================== *
 * The tracker's columns.
 *
 * Here rather than in MeetingTab because they are data, and because a
 * test that cannot import them is a test that cannot check them: Node
 * reads .js and not .jsx, and the one bug this arrangement is meant to
 * prevent — a heading with no cell under it — shipped while these lived
 * next to the markup that was supposed to match them.
 * ===================================================================== */

/** Column definitions for the read-only half, so the header and the body cannot
 *  drift apart when one of them is conditional. */
/**
 * The meeting's own fields, as columns.
 *
 * Reversed from the note below: two of these used to be live inputs in
 * the grid and were pulled out because a dropdown and a text box on nine
 * hundred rows is a lot to scroll past, and because they pushed the
 * columns that identify a row off the side. The people who fill these in
 * asked for all twenty-three back, and the two objections are answered
 * rather than ignored — the ticket column is pinned so the row is always
 * identified, full screen gives the width, filters cut what you scroll
 * past, and a cell is text until you click it, so nine hundred rows are
 * nine hundred spans rather than twenty thousand live inputs.
 *
 * The low fill rate was probably the cause and not the reason: nothing
 * below the first two clears 3%, and reaching them cost a click per row.
 */
const KIND_WIDTH = { date: 128, number: 108, select: 168, text: 190 };

/** Default width per entry column, by key — the same value its heading uses. */
export const ENTRY_WIDTH = {};

/**
 * Uttar Pradesh's "22/09/2026 02:20:26 PM", three ways:
 *   shown  as the rest of the page writes a moment — "22 Sep 2026, 02:20 pm"
 *   day    the day alone, which its filter groups by — "22 Sep 2026"
 *   at     the moment, for sorting; as text 01/10 sorts before 22/09
 * A blank cell is blank all three ways. Anything that does not read as a
 * date is shown as it came, and sorts to the end.
 */
export function whenOf(text) {
  const raw = String(text ?? '').trim();
  const m = /^([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]([0-9]{4})(?:\s+([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?\s*([AaPp][Mm])?)?$/.exec(raw);
  if (!m) return { shown: raw, day: raw, at: null };
  let h = Number(m[4] ?? 0);
  if (m[7]) h = (h % 12) + (m[7].toUpperCase() === 'PM' ? 12 : 0);
  const at = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), h, Number(m[5] ?? 0), Number(m[6] ?? 0));
  const d = new Date(at);
  const day = `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (m[4] === undefined) return { shown: day, day, at };
  // The same shape as a log entry's stamp: "22 Sep 2026, 02:20 pm".
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return { shown: `${day}, ${time}`, day, at };
}

/** A contract's meeting fields as columns of the grid. */
export const entryColumnsOf = (fields) => fields.map((f) => ({
  key: f.key,
  label: f.label,
  type: f.kind === 'number' ? 'num' : 'text',
  align: f.kind === 'number' ? 'num' : undefined,
  w: f.width ?? KIND_WIDTH[f.kind] ?? 190,
  /** Present on exactly the columns that are editable. */
  entry: f,
  group: 'entry',
}));

const ENTRY_COLUMNS = entryColumnsOf(MEETING_FIELDS);

for (const c of [...ENTRY_COLUMNS, ...entryColumnsOf(UP_FIELDS), ...entryColumnsOf(CARE_FIELDS)]) ENTRY_WIDTH[c.key] ??= c.w;

const loose = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Care 360's tracker (the user, 27 Nov): every column of their FieldPro export, under its own name and in its own
 * order — the Columns button chooses which to see — then Ticket Status. No penalty. `raw` is meta.raw (keepRaw);
 * the export's own Ticket Status column is the fallback for the entry, so it is not offered twice.
 */
export function careColumns(raw) {
  const heads = raw?.headings ?? [];
  const cols = [{ key: 'ticket', label: 'Ticket', type: 'text', w: 128, group: 'tm' }];
  heads.forEach((h, i) => {
    const k = loose(h);
    if (k === 'pmptid' || (k === 'mptid' && !heads.some((x) => loose(x) === 'pmptid'))) return;
    if (k === loose(CARE_STATUS_HEADING)) return;
    if (!CARE_KEEP.has(k)) return;
    const date = /date/i.test(h);
    const key = `x_${k}`;
    if (cols.some((c) => c.key === key)) return;
    cols.push({
      key, label: h, type: 'text', group: 'tm', rawAt: i,
      w: date ? 168 : /name|summary|note|reason|project/i.test(h) ? 220 : 130,
      ...(date ? { sortBy: `${key}At`, filterBy: `${key}Day`, date: true } : {}),
    });
  });
  // Delay Days: raised date to the day the data runs to, as their Delay_Days (the user, 28 Nov).
  cols.push({ key: 'age', label: 'Delay Days', type: 'num', align: 'num', w: 96, group: 'tm' });
  return [...cols, ...entryColumnsOf(CARE_FIELDS)];
}

/**
 * Their Ticket Master's columns, PMPT ID to WIP - Reason (the user, 27 Nov: "till wip reason only"). Down Days, day,
 * ftf and Type are their own working columns and are not shown even when a file has them.
 */
export const CARE_EXPORT_HEADINGS = ['PMPT ID', 'MPT ID', 'Product Group', 'Device Group', 'State', 'District', 'Status',
  'Sub Status', 'BME', 'Project Name', 'Facility Name', 'Facility Class', 'Contract Category', 'Device Make', 'Device Model', 'Equipment Name',
  'Barcode', 'Note', 'Job Type', 'Raised Channel', 'Raised Mobile No', 'Resolution Summary', 'Raised Date',
  'Assigned Date', 'Accepted Date', 'Job Start Date', 'Job End Date', 'Job Closed Date', 'Total Working Hours', 'TaT',
  'TaT Days', 'WIP - Reason'];

/** Shown until somebody chooses otherwise; the rest are a press away under Columns. */
const CARE_KEEP = new Set(CARE_EXPORT_HEADINGS.map(loose));

export const CARE_DEFAULT_SHOWN = ['state', 'district', 'facilityname', 'equipmentname', 'barcode', 'status', 'raiseddate', 'jobstartdate', 'wipreason']
  .map((k) => `x_${k}`);

/** The index of the export's own Ticket Status column in meta.raw, or -1. */
export const careStatusAt = (raw) => (raw?.headings ?? []).findIndex((h) => loose(h) === loose(CARE_STATUS_HEADING));

/**
 * Uttar Pradesh's tracker (the user, 23 Sep): the TM export's columns in its
 * own order and under its own names, then the penalty the "UP Penalty - Auto
 * dashboard.xlsx" works out — columns Z to AK, less the two it hides — then
 * what the meeting enters.
 *
 * The date-and-time columns are dates (the user, 23 Sep: "make it in date
 * format, like filter like in excel"): shown as the page writes a moment,
 * sorted by it (`sortBy`), and filtered by the day it falls on
 * (`filterBy`) in the year / month / day tree every date column has.
 */
export function upColumns() {
  const tm = (key, label, w, extra = {}) => ({ key, label, type: 'text', w, group: 'tm', ...extra });
  const pen = (key, label, w, extra = {}) => ({ key, label, type: 'num', align: 'num', w, group: 'penalty', ...extra });
  return [
    tm('ticket', 'MptId', 104),
    tm('district', 'District', 130),
    tm('division', 'Division', 120),
    tm('zone', 'Zone', 80),
    tm('facilityType', 'Hospital Type', 100),
    tm('facility', 'Hospital', 230),
    tm('barcode', 'Asset No', 150),
    tm('equipment', 'Product', 180),
    tm('manufacturer', 'Manufacture', 140),
    tm('model', 'Model No', 130),
    tm('serialNo', 'Serial No', 120),
    tm('department', 'Department', 140),
    tm('contactNo', 'Contact No', 130),
    tm('receivedAt', 'Call Received Date & Time', 178, { sortBy: 'receivedOrder', filterBy: 'receivedDay', date: true }),
    tm('respondedAt', 'Call Respond Date & Time', 178, { sortBy: 'respondedOrder', filterBy: 'respondedDay', date: true }),
    tm('attendedAt', 'Call Attend Date & Time', 178, { sortBy: 'attendedOrder', filterBy: 'attendedDay', date: true }),
    tm('completedAt', 'Call Completed Date & Time', 178, { sortBy: 'completedOrder', filterBy: 'completedDay', date: true }),
    tm('status', 'Status', 140),
    // "B" off both (the user, 23 Sep): the start and the days are the whole
    // call's, not B penalty's alone. B Penalty itself keeps its name.
    pen('bStart', 'Penalty Start Date', 118, { type: 'text', align: undefined, sortBy: 'bStartDay', date: true }),
    pen('bDownDays', 'Penalty Down Days', 96),
    pen('aPenalty', 'A Penalty', 110, { money: true }),
    pen('bPenalty', 'B Penalty', 110, { money: true }),
    pen('totalPenalty', 'Total Penalty', 118, { money: true }),
    pen('perDayPenalty', 'Per Day Penalty', 110, { money: true }),
    pen('penaltyRange', 'Penalty Range', 116, { type: 'text', align: undefined, sortBy: 'perDayCost' }),
    pen('perDayCost', 'Per Day Cost', 100, { money: true }),
    pen('prio', 'Prio', 64, { type: 'text', align: undefined }),
    pen('prioRange', 'Prio Range', 80),
    ...entryColumnsOf(UP_FIELDS),
  ];
}

export function exportColumns(hasZone) {
  return [
    { key: 'ticket', label: 'Ticket', type: 'text', w: 118 },
    ...(hasZone ? [{ key: 'zone', label: 'Zone', type: 'text', w: 96 }] : []),
    { key: 'district', label: 'District', type: 'text', w: 120 },
    { key: 'facility', label: 'Facility', type: 'text', w: 190 },
    { key: 'equipment', label: 'Equipment', type: 'text', w: 180 },
    /* The rest of what the TM export knows about the machine and who has
       it. Asked for by the meeting, which reads these off the workbook
       today and had to keep both open side by side to do it. */
    { key: 'barcode', label: 'Barcode', type: 'text', w: 120 },
    { key: 'manufacturer', label: 'Manufacturer', type: 'text', w: 150 },
    { key: 'model', label: 'Model', type: 'text', w: 140 },
    { key: 'logged', label: 'Logged', type: 'text', w: 118 },
    /* When the machine went in. Blank for anything installed before the
       contract, and blank for Andhra, whose export lays its columns out
       differently and was not to hand to map against. */
    { key: 'installed', label: 'Installed', type: 'text', w: 118 },
    { key: 'status', label: 'Status', type: 'text', w: 140 },
    { key: 'assigned', label: 'Assigned', type: 'text', w: 190 },
    /* Why a call is parked. The reason the backlog is what it is, and
       until now the reason it was hidden. */
    { key: 'remark', label: 'Ticket remark', type: 'text', w: 170 },
    /* "Down days", which is what the business calls it. On this tab it is
       exact: the tracker is open calls only, so days since logging is days
       the equipment has been down. Counted here rather than read off the
       export — see the note in MeetingTab.

       After the remark and before the money, which is how the meeting reads
       a row: why it is stuck, how long it has been stuck, what that costs. */
    { key: 'age', label: 'Down Days', type: 'num', align: 'num', w: 76 },
    /*
     * Two money columns, because they answer the two questions the meeting
     * actually asks. The rate is what this ticket costs per day it stays open;
     * `accrued` is what it has cost so far. A ₹50/d ticket open since October
     * has run up more than a ₹1,000/d one logged on Tuesday, and ranking on the
     * rate alone hides exactly that — which is the reason the column is here.
     */
    /* The heading carries the unit, so the cells do not repeat it. A column of
       "₹50/d" spends its width saying "per day" on every row. */
    { key: 'rate', label: 'Per day penalty', type: 'num', align: 'num', w: 110 },
    { key: 'accrued', label: 'Penalty', type: 'num', align: 'num', w: 110 },
    ...ENTRY_COLUMNS,
  ];
}
