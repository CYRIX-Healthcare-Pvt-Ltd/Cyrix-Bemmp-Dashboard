/*
  KL PM report (KL PM.xlsx) for KPI automation (the user, 15 Dec): uploaded daily by the KL project team, like TM-KL.
  Column O "Upload Date" decides the month a PM counts in; S "Assigned" carries the engineer's CYR ID; B "Schedule Id"
  is the row's own number, so the same row uploaded again is updated, never counted twice.
*/
import { readGrid } from './readSheet.js';
import { supabase } from './supabase.js';

const loose = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');
/** "15-12-2026 10:15:58" or an Excel serial → "2026-12-15"; "Not Yet Completed" → null. */
const dayOf = (v) => {
  const s = String(v ?? '').trim();
  const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date((Math.floor(Number(s)) - 25569) * 86400000).toISOString().slice(0, 10);
  return null;
};

export async function uploadKlPm(file, onProgress) {
  const grid = await readGrid(file);
  const head = grid[0] ?? [];
  const want = { 1: 'Schedule Id', 2: 'Barcode', 14: 'Upload Date', 16: 'Status', 18: 'Assigned' };
  for (const [i, name] of Object.entries(want)) {
    if (loose(head[i]) !== loose(name)) {
      throw new Error(`This is not the KL PM report: column ${String.fromCharCode(65 + Number(i))} should be "${name}".`);
    }
  }
  const rows = [];
  for (const r of grid.slice(1)) {
    const s = String(r[1] ?? '').trim();
    if (!s) continue;
    rows.push({ s, b: String(r[2] ?? '').trim(), st: String(r[16] ?? '').trim(), u: dayOf(r[14]),
      c: ((/^\s*(CYR\d+)/i.exec(String(r[18] ?? '')) ?? [])[1] ?? '').toUpperCase() });
  }
  if (!rows.length) throw new Error('No PM rows found in this file.');
  for (let i = 0; i < rows.length; i += 5000) {
    const { error } = await supabase.rpc('ka_pm_put', { p_rows: rows.slice(i, i + 5000), p_first: i === 0 });
    if (error) throw new Error(error.message);
    onProgress?.(Math.min(rows.length, i + 5000), rows.length);
  }
  return rows.length;
}

/** Rows held and the last uploads, for the line under Kerala. */
export async function klPmStatus() {
  const { data, error } = await supabase.rpc('ka_status');
  return error ? null : data;
}
