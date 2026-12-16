/**
 * OTS (One Time Service) — a BEMMP sub-module for the service-sales team (supabase/migrations/0112_ots_one_time_service.sql;
 * the user, 10 Dec 2026). A Sales engineer (or a Sales coordinator, 0113) raises it; the Service coordinator sends it to a Team Lead, who assigns one of
 * their engineers; the engineer's service report sends it to the Sales coordinator, who marks it billed. Inspection ends with
 * the engineer's Excel; Asset scoping is the Sales engineer's Excel and the Service coordinator's Excel back. Every step
 * waits for an Accept. Test logins only for now (ots_open on the server); each may act as any OTS role.
 */
import { supabase } from './supabase.js';

export const OTS_PROJECT = { id: 'ots', short: 'OTS', name: 'One time service' };
/** Who has OTS for now: Henry - Test alone, playing every role with Test as (the user, 10 Dec: "on push only for e9999, need like
 *  this for testing and demo"). The other test logins and SW Admin stay out until it opens; widen it here. */
export const otsOpenTo = (m) => /^E9999$/i.test(m?.code ?? '');

async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

export const loadOtsMe = () => (supabase ? rpc('ots_me') : Promise.resolve(null));
export const setTestRole = (role) => rpc('ots_set_test_role', { p_role: role });
export const loadList = (from, to) => rpc('ots_list', { p_from: from || null, p_to: to || null });
export const loadOne = (id) => rpc('ots_one', { p_id: id });
export const raise = (p) => rpc('ots_raise', { p });
export const accept = (id) => rpc('ots_accept', { p_id: id });
export const pickList = (id) => rpc('ots_pick_list', { p_id: id });
export const toTl = (id, tl) => rpc('ots_to_tl', { p_id: id, p_tl: tl });
export const toEng = (id, eng) => rpc('ots_to_eng', { p_id: id, p_eng: eng });
export const scopeBack = (id, p) => rpc('ots_scope_back', { p_id: id, p });
export const cancel = (id, note) => rpc('ots_cancel', { p_id: id, p_note: note });
export const work = (id, p) => rpc('ots_work', { p_id: id, p });
export const complete = (id, p) => rpc('ots_complete', { p_id: id, p });
export const bill = (id, p) => rpc('ots_bill', { p_id: id, p });
export const sendBack = (id, note) => rpc('ots_send_back', { p_id: id, p_note: note });
export const resend = (id, p) => rpc('ots_resend', { p_id: id, p });

/* ------------------------------------------------------------ words -- */

export const KINDS = [['service', 'Service'], ['installation', 'Installation'], ['inspection', 'Inspection'], ['scoping', 'Asset scoping']];
export const kindName = (k) => KINDS.find(([id]) => id === k)?.[1] ?? k;

export const ROLES = [['sales_engineer', 'Sales engineer'], ['coordinator', 'Service coordinator'], ['team_lead', 'Team Lead'],
  ['engineer', 'Engineer'], ['sales_coordinator', 'Sales coordinator'],
  // A spare's own tracker steps (0115): Henry - Test plays these too.
  ['purchase', 'Purchase'], ['pv', 'PV']];
export const ROLE_NAME = { ...Object.fromEntries(ROLES), viewer: 'Viewer' };

/** Each step: who has it, and the role whose colour it wears. */
export const STEPS = {
  coord: { who: 'Service coordinator', role: 'coordinator' },
  back: { who: 'Sales engineer', role: 'sales_engineer' },   // sent back to whoever raised it (0120)
  tl: { who: 'Team Lead', role: 'team_lead' },
  eng: { who: 'Engineer', role: 'engineer' },
  bill: { who: 'Sales coordinator', role: 'sales_coordinator' },
  billed: { who: null, role: null },
  done: { who: null, role: null },
  cancelled: { who: null, role: null },
};
export const roleOfStep = (s) => STEPS[s]?.role ?? null;

/** An OTS spare's tracker step: from PR onwards it is the Sales coordinator's, not the Service coordinator's (0120). */
export const SALES_SPARE_STEPS = new Set(['coord_pr', 'coord_decide', 'on_hold']);

export const SUBS = [['po_pending', 'PO pending'], ['wip', 'WIP'], ['customer_approval', 'Customer approval pending'], ['spare_required', 'Spare required']];
export const subName = (s) => SUBS.find(([id]) => id === s)?.[1] ?? '';

/** What a request says it is at, in a word or three. */
export function statusOf(r) {
  if (r.step === 'cancelled') return 'Cancelled';
  if (r.step === 'billed') return `Billed · ${money(r.bill_value)}`;
  if (r.step === 'done') return r.kind === 'scoping' ? 'Excel sent back' : r.kind === 'inspection' ? 'Inspection done' : 'Closed';
  if (r.step === 'eng') {
    if (r.work_status === 'hold') return 'On hold';
    if (r.work_status === 'pending') return r.work_sub ? `Pending · ${subName(r.work_sub)}` : 'Pending';
    return 'With Engineer';
  }
  if (r.step === 'back') return 'Sent back';
  if (r.step === 'bill') return r.billed === false ? 'Not billed' : 'To bill';
  return `With ${STEPS[r.step]?.who ?? r.step}`;
}
/** The badge's colour: the step's role colour while open, green done, red cancelled, amber on hold or not billed. */
export const toneOf = (r) => (r.step === 'cancelled' ? 'red' : r.done ? 'green' : r.work_status === 'hold' || r.billed === false || r.step === 'back' ? 'amber'
  : { coord: 'violet', tl: 'yellow', eng: 'orange', bill: 'blue' }[r.step] ?? 'grey');

/** What each event says in the timeline. */
export const ACTIONS = {
  raise: 'Raised', accept: 'Accepted', to_tl: 'Sent to Team Lead', to_eng: 'Assigned to engineer', status: 'Updated',
  complete: 'Completed', scope_back: 'Excel sent back', bill: 'Billed', not_billed: 'Not billed', cancel: 'Cancelled',
  send_back: 'Sent back', resend: 'Sent again',
};
export const FILE_KIND = { scope: 'Asset scoping Excel', scope_back: 'Excel sent back', inspection: 'Inspection Excel', report: 'Service report', photo: 'Photo', order: 'Order copy' };

/* ------------------------------------------------------------- time -- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ist = (iso) => new Date(new Date(iso).getTime() + 5.5 * 3600000);
export const dayText = (iso) => {
  if (!iso) return '';
  const t = ist(iso); return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
};
export const whenText = (iso) => {
  if (!iso) return '';
  const t = ist(iso); const h = t.getUTCHours(); const m = String(t.getUTCMinutes()).padStart(2, '0');
  return `${dayText(iso)}, ${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
};
export const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/** "2 d 4 h", "3 h 10 m", "12 m". */
export function spanText(secs) {
  if (secs == null) return '';
  const m = Math.floor(secs / 60); const h = Math.floor(m / 60); const d = Math.floor(h / 24);
  if (d >= 1) return `${d} d ${h % 24} h`;
  if (h >= 1) return `${h} h ${m % 60} m`;
  return `${Math.max(0, m)} m`;
}

export function periodRange(p) {
  if (p.id === 'all') return [null, null];
  if (p.id === 'month') { const m = todayIst().slice(0, 7); return [`${m}-01`, null]; }
  return [p.from || null, p.to || null];
}

export const money = (n) => (n == null || n === '' ? '' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
export const person = (name, code) => (name ? (code ? `${name} (${code})` : name) : '');

/* ------------------------------------------------------------ files -- */

const MAX = 10 * 1024 * 1024;
const isHeic = (name, type) => /\.(heic|heif)$/i.test(name ?? '') || /heic|heif/i.test(type ?? '');

/**
 * Into the OTS's own folder in ots-files (a new OTS names its folder before it is raised). An iPhone photo of a report
 * comes as HEIC, which only Safari shows: it goes up as JPEG.
 */
export async function uploadFile(folder, file) {
  if (isHeic(file.name, file.type)) {
    try {
      const { default: heic2any } = await import('heic2any');
      const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.85 });
      file = new File([Array.isArray(out) ? out[0] : out], file.name.replace(/\.(heic|heif)$/i, '') + '.jpg', { type: 'image/jpeg' });
    } catch { /* kept as it is */ }
  }
  if (file.size > MAX) throw new Error(`${file.name} is over 10 MB.`);
  const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await supabase.storage.from('ots-files').upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw new Error(error.message);
  return { path, name: file.name, size: file.size };
}

/** A link that downloads the file under its own name; signed for an hour. */
export async function fileUrl(path, name) {
  const { data, error } = await supabase.storage.from('ots-files').createSignedUrl(path, 3600, name ? { download: name } : undefined);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}
