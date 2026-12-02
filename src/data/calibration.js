/**
 * Calibration — a sub-module of BEMMP (supabase/migrations/0103_calibration.sql), brought in from the Google
 * "Cyrix Workload Tracker" (the user, 2 Dec 2026). Engineers log each facility visit's Calibration, QA and
 * Validation counts; coordinators log the day's office counts; leads, managers and observers read their team.
 * Shown to E9999 and E6666 only for now (cal_open on the server).
 */
import { supabase } from './supabase.js';
import { writeBook, saveBlob } from './xlsx.js';

export const CAL_PROJECT = { id: 'cal', short: 'CAL', name: 'Calibration' };

async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

export const loadCalMe = () => (supabase ? rpc('cal_me') : Promise.resolve(null));
export const loadCalList = (from, to) => rpc('cal_list', { p_from: from || null, p_to: to || null });
export const loadCoordList = (from, to) => rpc('cal_coord_list', { p_from: from || null, p_to: to || null });
export const loadCalFacilities = () => rpc('cal_facility_list');
export const submitVisit = (p) => rpc('cal_submit', { p });
export const submitCoord = (p) => rpc('cal_coord_submit', { p });
export const deleteEntry = (id, coord) => rpc('cal_delete', { p_id: id, p_coord: coord });
export const setReport = (id, path) => rpc('cal_set_report', { p_id: id, p_path: path });

/* The three tasks and their exceptions, in the sheet's order. */
export const EXCEPTIONS = [['nw', 'Not working'], ['nf', 'Not found'], ['na', 'N/A'], ['ber', 'BER'], ['oth', 'Others']];
export const TASKS = [
  { key: 'c', name: 'Calibration', exceptions: true },
  { key: 'q', name: 'QA', exceptions: true },
  { key: 'v', name: 'Validation', exceptions: false },
];
/* Coordinators' counts: Govt has creation, renaming, uploading; PVT has NABH … couriering; both have signing. */
export const COORD_FIELDS = [
  { key: 'creation', label: 'Report creation', for: ['Govt'] },
  { key: 'renaming', label: 'Renaming', for: ['Govt'] },
  { key: 'uploading', label: 'Uploading', for: ['Govt'] },
  { key: 'nabh', label: 'NABH', for: ['PVT'] },
  { key: 'nabl', label: 'NABL', for: ['PVT'] },
  { key: 'validation', label: 'Validation', for: ['PVT'] },
  { key: 'inhouse', label: 'In-house calibration', for: ['PVT'] },
  { key: 'couriering', label: 'Couriering', for: ['PVT'] },
  { key: 'signing', label: 'Printing, signing, sorting, filing', for: ['Govt', 'PVT'] },
];

const num = (x) => Number(x) || 0;
/** Done and exceptions of one entry: { c: [done, nw, nf, na, ber, oth], q: […], v }. */
export const doneOf = (e) => ({ c: num(e.c?.[0]), q: num(e.q?.[0]), v: num(e.v) });
export const excOf = (e) => (e.c ?? []).slice(1).reduce((t, x) => t + num(x), 0) + (e.q ?? []).slice(1).reduce((t, x) => t + num(x), 0);

export const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
export const dayIst = (at) => new Date(Date.parse(at) + 5.5 * 3600000).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayText = (d) => { if (!d) return '—'; const [y, m, dd] = d.slice(0, 10).split('-').map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };
export function whenText(at) {
  if (!at) return '—';
  const t = new Date(Date.parse(at) + 5.5 * 3600000).toISOString();
  const h = Number(t.slice(11, 13));
  return `${dayText(t.slice(0, 10))}, ${h % 12 || 12}:${t.slice(14, 16)} ${h < 12 ? 'am' : 'pm'}`;
}

/** From and To of a period: This month, All time or Custom. */
export function periodRange(p) {
  if (p.id === 'all') return [null, null];
  if (p.id === 'month') { const m = todayIst().slice(0, 7); return [`${m}-01`, null]; }
  return [p.from || null, p.to || null];
}

/** A photo made smaller before it goes up (long side 1600 px, JPEG): a phone's 4 MB shot becomes ~300 KB. */
export async function shrink(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read the photo'))), 'image/jpeg', 0.82));
}
export async function uploadReport(employeeId, file) {
  const blob = await shrink(file);
  const path = `${employeeId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from('cal-reports').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error(error.message);
  return path;
}
export async function reportLink(e) {
  // Old sheet rows keep their Google Drive link in report_url, but it is not opened (the user, 2 Dec: "dont link report to google drive").
  if (!e.report_path) return null;
  const { data, error } = await supabase.storage.from('cal-reports').createSignedUrl(e.report_path, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

/* Excel of the entries shown: one sheet for visits, one for coordinators' counts. */
export async function exportExcel(visits, coords, label) {
  const sheets = [];
  if (visits.length) {
    const cols = [
      { header: 'Name', key: 'name' }, { header: 'E-code', key: 'ecode' }, { header: 'BEMMP', key: 'bemmp' },
      { header: 'State', key: 'state' }, { header: 'District', key: 'district' }, { header: 'Facility', key: 'facility' },
    ];
    for (const t of TASKS) {
      cols.push({ header: `${t.name} done`, key: `${t.key}0`, numeric: true });
      if (t.exceptions) EXCEPTIONS.forEach(([k, w], i) => cols.push({ header: `${t.name} ${w}`, key: `${t.key}${i + 1}`, numeric: true }));
    }
    cols.push({ header: 'Remark', key: 'remark' }, { header: 'Submitted on', key: 'when' });
    sheets.push({
      name: 'Visits', columns: cols, rows: visits.map((e) => {
        const r = { ...e, when: whenText(e.at), v0: e.v ?? '' };
        for (const t of ['c', 'q']) (e[t] ?? []).forEach((x, i) => { r[`${t}${i}`] = x ?? ''; });
        return r;
      }),
    });
  }
  if (coords.length) {
    sheets.push({
      name: 'Coordinators',
      columns: [{ header: 'Name', key: 'name' }, { header: 'E-code', key: 'ecode' }, { header: 'BEMMP', key: 'bemmp' },
        ...COORD_FIELDS.map((f) => ({ header: f.label, key: f.key, numeric: true })),
        { header: 'Remark', key: 'remark' }, { header: 'Submitted on', key: 'when' }],
      rows: coords.map((e) => ({ ...e, when: whenText(e.at) })),
    });
  }
  if (!sheets.length) throw new Error('Nothing to download in this period.');
  saveBlob(await writeBook(sheets), `Calibration-${label}.xlsx`);
}
