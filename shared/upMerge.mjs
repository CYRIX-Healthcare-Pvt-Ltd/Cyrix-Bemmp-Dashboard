/**
 * Uttar Pradesh's two TM exports, side by side (the user, 10 Dec 2026: "in old s/w pending tickets are there so they
 * may upload both tm from old n new s/w"; "both they can upload both").
 *
 * The old software's tickets are bare numbers (MptId 123456); the new software's carry letters (MPT ID MHUP_036095).
 * An upload of either replaces only its own software's tickets. The other software's are taken from the tickets
 * already there, and both are built into one artifact again, so the tracker shows them together.
 *
 * Nothing here may import from `node:` or touch the DOM: the upload panel runs it.
 */

import { Builder, CATEGORICAL_FIELDS, Dict, FOLD_CASE, STATE_BY_ID } from './schema.mjs';

/** The software a ticket came from: the old one's are bare numbers. */
export const upSoftwareOf = (ticket) => (/^\d+$/.test(String(ticket ?? '').trim()) ? 'old' : 'new');

/** Numbers a row can carry besides its days, which Uttar Pradesh's derive works out again from the dates. */
const NUMBERS = ['downDays', 'srcPenaltyDays', 'srcPenaltyAmount', 'assetValue', 'installedDay'];

/** Each row of a built artifact as the fields it was built from. */
export function* rowsOf({ meta, buffer }) {
  const n = meta.rows;
  const ab = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const col = (name) => {
    const i = meta.columns.indexOf(name);
    return i < 0 ? null : new Int32Array(ab, i * n * 4, n);
  };
  const dict = meta.dictionaries ?? {};
  const words = CATEGORICAL_FIELDS.filter((f) => f !== 'ticketPrefix').map((f) => [f, col(f), dict[f] ?? []]);
  const numbers = NUMBERS.map((f) => [f, col(f)]);
  const prefix = col('ticketPrefix');
  const number = col('ticketNo');
  for (let i = 0; i < n; i++) {
    const p = prefix && prefix[i] >= 0 ? dict.ticketPrefix?.[prefix[i]] ?? '' : '';
    const field = { ticket: `${p}${number && number[i] >= 0 ? number[i] : ''}` };
    for (const [f, c, d] of words) if (c && c[i] >= 0) field[f] = d[c[i]];
    for (const [f, c] of numbers) if (c && c[i] > 0) field[f] = c[i];
    yield field;
  }
}

/**
 * `fresh` — one software's export, just read ({ meta, buffer, filename }) — with the other software's tickets from
 * `current`, what is there now ({ meta, buffer, filename }, or null). Returns the artifact to keep and share, and the
 * name to show for it: both files' names, old first.
 */
export function mergeUp(fresh, current) {
  const mine = fresh.meta.layout === 'new' ? 'new' : 'old';
  const other = mine === 'new' ? 'old' : 'new';
  const parts = { old: { filename: null, rows: 0 }, new: { filename: null, rows: 0 } };
  const builder = new Builder(STATE_BY_ID.up);
  // Each software's tickets keep their own file's spelling: folding "Hospital" and "hospital" together across the two
  // files would change how old tickets read (each file was folded on its own when it was read).
  for (const f of FOLD_CASE) builder.dicts[f] = new Dict(false);
  for (const field of rowsOf(fresh)) { builder.addRow(field); parts[mine].rows++; }
  parts[mine].filename = fresh.filename ?? null;
  if (current) {
    for (const field of rowsOf(current)) {
      if (upSoftwareOf(field.ticket) !== other) continue;
      builder.addRow(field);
      parts[other].rows++;
    }
    if (parts[other].rows) parts[other].filename = current.meta.parts?.[other]?.filename ?? current.filename ?? null;
  }
  const out = builder.finish();
  out.meta.parts = parts;
  const filename = [parts.old, parts.new].filter((p) => p.filename).map((p) => p.filename).join(' + ');
  return { buffer: out.buffer, meta: out.meta, filename };
}
