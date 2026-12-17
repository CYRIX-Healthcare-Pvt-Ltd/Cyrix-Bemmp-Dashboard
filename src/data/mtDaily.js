/**
 * Medtronic Daily tracker (BEMMP 0108; the user, 8 Dec 2026): the Google Apps Script "Metronics" call log,
 * brought in as Medtronic's second sub-module. The form's rules are the old page's own functions
 * (mtDailyLegacy.js, generated), run against the small page stand-in below; the old server's saving
 * rules (code_Metro.html) are ported here as they were. Rows keep the old sheet's headings as keys.
 * Shown to E9999, E8888 and E6666 only for now (mt_log_open on the server).
 */
import JSZip from 'jszip';
import { supabase } from './supabase.js';
import { makeLegacy } from './mtDailyLegacy.js';
import { writeBook, saveBlob } from './xlsx.js';

async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

export const loadDailyOpen = () => (supabase ? rpc('mt_log_open').catch(() => false) : Promise.resolve(false));
export const loadMyDaily = () => rpc('mt_log_mine');

/* ── The page stand-in ─────────────────────────────────────────────────────────────────────── */

const OPT_SELECT = '<option value="">— Select —</option>';
const YES_NO = '<option>Yes</option><option>No</option>';
const DASH_SELECT = '<option value="">-- Select --</option>';
const SAP_OPTIONAL = 'SAP No <span style="color:var(--muted);font-size:10px">(Optional — 9 digits)</span>';
const REQ = ' <span style="color:var(--red)">*</span>';

/** The old page's fields: wrapper id, input id, kind, label (as its HTML), select options, cond-field. */
export const FIELDS = [
  { wrap: 'visitDate1Field', id: 'mefVisitDate1', kind: 'date', label: `Visit Date${REQ}`, change: 'onVisitDate1Change()' },
  { wrap: 'stateField', id: 'mefState', kind: 'select', label: `State${REQ}`, change: 'onStateChange()',
    html: '<option value="">— Select State —</option><option value="KL">Kerala (KL)</option><option value="TN">Tamil Nadu (TN)</option>' },
  { wrap: 'districtField', id: 'mefDistrict', kind: 'select', label: `District${REQ}`, html: '<option value="">— Select District —</option>' },
  { wrap: 'hospitalField', id: 'mefHospital', kind: 'text', label: `Hospital Name${REQ}`, placeholder: 'Enter hospital name', wide: true },
  { wrap: 'callField', id: 'mefTypeOfCall', kind: 'select', label: `Type of Call${REQ}`, change: 'onCallTypeChange()',
    html: `${OPT_SELECT}<option>Registered Call</option><option>Not Registered Call</option><option>Paid Call</option><option>Others</option>` },
  { wrap: 'workField', id: 'mefTypeOfWork', kind: 'select', label: `Type of Work${REQ}`, change: 'onWorkTypeChange(); toggleBulkSectionByWork();',
    html: '<option value="">— Select call type first —</option>' },
  { wrap: 'bulkSection', kind: 'bulk', cond: true },
  { wrap: 'sapField', id: 'mefSap', kind: 'text', labelId: 'sapLabel', label: SAP_OPTIONAL, cond: true, placeholder: '9-digit SAP number', max: 9, numeric: true },
  { wrap: 'srField', id: 'mefSr', kind: 'text', labelId: 'srLabel', label: `Sr No${REQ}`, cond: true, placeholder: 'Serial number' },
  { wrap: 'spareField', id: 'mefSpare', kind: 'check', label: 'Spare Used', text: 'Spare parts were used in this service', cond: true, change: 'onSpareChange()' },
  { wrap: 'ziStatusField', id: 'mefZiStatus', kind: 'select', label: `ZI Send Or Not${REQ}`, cond: true, change: 'onZiStatusChange()', html: OPT_SELECT + YES_NO },
  { wrap: 'ziDateField', id: 'mefZiDate', kind: 'date', label: `ZI Date${REQ}`, cond: true, change: 'validateDateAgainstVisit1(this)' },
  { wrap: 'callLoggedSwField', id: 'mefCallLoggedSw', kind: 'select', label: `Call Logged In Software${REQ}`, cond: true, change: 'onCallLoggedSwChange()', html: OPT_SELECT + YES_NO },
  { wrap: 'contractCatField', id: 'mefContractCat', kind: 'select', label: `Contract Category${REQ}`, cond: true, change: 'onContractCatChange()',
    html: `${DASH_SELECT}<option>AMC</option><option>Non Contract</option>` },
  { wrap: 'paidSapField', id: 'mefPaidSap', kind: 'text', labelId: 'paidSapLabel', label: SAP_OPTIONAL, cond: true, placeholder: '9-digit SAP number', max: 9, numeric: true },
  { wrap: 'quotationField', id: 'mefQuotation', kind: 'select', label: `Quotation Send Or Not${REQ}`, cond: true, change: 'onQuotationChange()', html: DASH_SELECT + YES_NO },
  { wrap: 'workorderField', id: 'mefWorkorder', kind: 'select', label: `Workorder Received${REQ}`, cond: true, html: DASH_SELECT + YES_NO },
  { wrap: 'paidSpareField', id: 'mefPaidSpare', kind: 'check', label: 'Spare Used', text: 'Spare parts were used in this service', cond: true, change: '_updateLoanerVisibility()' },
  { wrap: 'loanerRequestField', id: 'mefLoanerRequest', kind: 'select', label: `SAP No Update For Loaner Mail${REQ}`, cond: true, html: DASH_SELECT + YES_NO },
  { wrap: 'fieldStatusField', id: 'mefStatusField', kind: 'select', label: `Work Status in Field${REQ}`, change: 'onFieldStatusChange()',
    html: `${OPT_SELECT}<option>Pending</option><option>Completed</option>` },
  { wrap: 'jobDateField', id: 'mefJobDate', kind: 'date', label: `Job Completion Date (Field)${REQ}`, cond: true, change: 'validateDateAgainstVisit1(this)' },
  { wrap: 'swStatusField', id: 'mefStatusSw', kind: 'select', label: `Work Status in Software${REQ}`, cond: true, change: 'onSwStatusChange()', html: OPT_SELECT },
  { wrap: 'swCompletionDateField', id: 'mefSwCompDate', kind: 'date', label: `Job Completion Date (Software)${REQ}`, cond: true, change: 'validateDateAgainstVisit1(this)' },
  { wrap: 'csatNameField', id: 'mefCsatName', kind: 'text', label: `CSAT Name${REQ}`, cond: true, placeholder: 'Customer contact name' },
  { wrap: 'csatMailField', id: 'mefCsatMail', kind: 'text', type: 'email', label: `CSAT Mail ID${REQ}`, cond: true, placeholder: 'customer@email.com' },
  { wrap: 'csatMobileField', id: 'mefCsatMobile', kind: 'text', label: `CSAT Mobile Number${REQ}`, cond: true, placeholder: '10-digit mobile number', max: 10, numeric: true },
  { wrap: 'remarksField', id: 'mefRemarks', kind: 'area', label: `Remarks${REQ}`, placeholder: 'Enter remarks...', wide: true },
];
/** The Add Visit panel's two fields. */
export const VISIT_FIELDS = [
  { wrap: 'visitDateField', id: 'mefVisitDate', kind: 'date', label: `Visit Date${REQ}`, change: 'validateDateAgainstVisit1(this)' },
  { wrap: 'visitRemarksField', id: 'mefVisitRemarks', kind: 'area', label: `Visit Remarks${REQ}`, placeholder: 'Describe what was done on this visit…', wide: true },
];

const strip = (html) => String(html ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

function parseOptions(html) {
  const out = [];
  const re = /<option([^>]*)>([\s\S]*?)<\/option>/g;
  let m;
  while ((m = re.exec(html))) {
    const v = m[1].match(/value="([^"]*)"/);
    const text = strip(m[2]);
    out.push({ value: v ? v[1] : text, textContent: text, selected: /\bselected\b/.test(m[1]) });
  }
  return out;
}

class ClassList {
  constructor(el, init) { this.el = el; this.set = new Set(init); }
  add(c) { this.set.add(c); }
  remove(c) { this.set.delete(c); }
  contains(c) { return this.set.has(c); }
  toggle(c, force) { const on = force === undefined ? !this.set.has(c) : Boolean(force); if (on) this.set.add(c); else this.set.delete(c); return on; }
}

class El {
  constructor(id, { tag = 'div', cls = [], html = '' } = {}) {
    this.id = id;
    this.tagName = tag.toUpperCase();
    this.classList = new ClassList(this, cls);
    this.style = {};
    this.checked = false;
    this.disabled = false;
    this.min = '';
    this.max = '';
    this._title = '';
    this._text = '';
    this.wrap = null;
    this.label = null;
    this._v = '';
    this._opts = [];
    this._sel = -1;
    this.innerHTML = html;
  }
  get innerHTML() { return this._html; }
  set innerHTML(h) {
    this._html = String(h);
    if (this.tagName === 'SELECT') {
      this._opts = parseOptions(this._html);
      const s = this._opts.findIndex((o) => o.selected);
      this._sel = s >= 0 ? s : (this._opts.length ? 0 : -1);
    } else {
      this.textContent = strip(this._html);
    }
  }
  get textContent() { return this._text; }
  set textContent(t) { this._text = String(t ?? ''); }
  get title() { return this._title; }
  set title(t) { this._title = String(t ?? ''); }
  get options() { return this._opts; }
  get value() { return this.tagName === 'SELECT' ? (this._opts[this._sel]?.value ?? '') : this._v; }
  set value(v) {
    if (this.tagName === 'SELECT') this._sel = this._opts.findIndex((o) => o.value === String(v ?? ''));
    else this._v = String(v ?? '');
  }
  appendChild(o) {
    this._opts.push(o);
    this._html += `<option value="${o.value}">${o.textContent}</option>`;
    if (o.selected) this._sel = this._opts.length - 1;
  }
  closest(sel) { return sel === '.form-field' ? this.wrap : null; }
  querySelector(sel) { return sel === '.form-label' ? this.label : null; }
}

/** Builds the page the old functions expect, the old functions on it, and the server port behind it. */
export function makeDailyForm({ session, onChange, onTab, onToast, onBusy, capture }) {
  const els = new Map();
  const add = (id, opts) => { const e = new El(id, opts); els.set(id, e); return e; };

  for (const f of [...FIELDS, ...VISIT_FIELDS]) {
    const w = add(f.wrap, { cls: ['form-field', ...(f.cond ? ['cond-field'] : [])] });
    w.label = add(f.labelId ?? `${f.wrap}__label`, { tag: 'label', html: f.label });
    if (f.id) {
      const e = add(f.id, { tag: f.kind === 'select' ? 'select' : 'input', html: f.html ?? '' });
      e.wrap = w;
    }
  }
  for (const id of ['visitBarField', 'newVisitPanel']) add(id, { cls: id === 'visitBarField' ? ['cond-field'] : [] });
  for (const id of ['addVisitBtn', 'metroSubmitBtn', 'metroCancelEdit', 'bulkErrorContainer', 'previewContainer', 'removeBulkFileBtn',
    'bulkFile', 'mefVisitDate1Hint', 'metroEntryErrorMsg', 'metroFormTitle', 'metroFormPageTitle', 'newVisitNumLabel',
    'visitCountDisplay', 'visitHistoryPill', 'metro-exec-entry', 'metro-exec-my-summary']) add(id);
  els.get('metroSubmitBtn').innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Entry';
  els.get('metroCancelEdit').style.display = 'none';
  // The old page's own starting text.
  els.get('newVisitNumLabel').textContent = '2';
  els.get('visitCountDisplay').textContent = '1';
  els.get('visitHistoryPill').textContent = 'Last visit on record';
  els.get('metroEntryErrorMsg').textContent = 'Error.';
  els.get('addVisitBtn').innerHTML = '<i class="fa-solid fa-plus"></i>&nbsp;Add Visit';

  const doc = {
    getElementById: (id) => els.get(id) ?? null,
    querySelectorAll: () => [],
    createElement: (tag) => (tag === 'option' ? { tagName: 'OPTION', value: '', textContent: '', selected: false } : document.createElement(tag)),
    body: document.body,
  };

  let rows = [];
  let legacy;
  const refresh = () => onChange?.();

  // google.script.run, answered by the port of the old server below.
  const run = () => {
    let ok = () => {};
    let bad = () => {};
    const api = {
      withSuccessHandler(f) { ok = f; return api; },
      withFailureHandler(f) { bad = f; return api; },
      // capture: the parity test takes what the form would send, instead of saving it.
      submitMetronicsEntry(p) { if (capture) { capture('submitMetronicsEntry', p); return; } submitMetronicsEntry(p, rows).then((r) => { ok(r); refresh(); }, (e) => { bad(e); refresh(); }); },
      bulkSubmitProcess(p) { if (capture) { capture('bulkSubmitProcess', p); return; } bulkSubmitProcess(p).then((r) => { ok(r); refresh(); }, (e) => { bad(e); refresh(); }); },
    };
    return api;
  };

  // A chosen .xlsx is read as its first sheet's two columns, so the old CSV reader takes it too.
  class SheetReader {
    readAsText(file) {
      const done = (text) => { this.onload?.({ target: { result: text } }); refresh(); };
      if (/\.xlsx$/i.test(file.name)) xlsxAsText(file).then(done, () => done('')); else file.text().then(done);
    }
  }

  legacy = makeLegacy({
    document: doc,
    window: { scrollTo: (...a) => window.scrollTo(...a) },
    google: { script: { get run() { return run(); } } },
    SESSION: session,
    showToast: (id) => onToast?.(id === 'metroEntrySuccess' ? { ok: true } : { ok: false, text: els.get('metroEntryErrorMsg').textContent }),
    showLoad: (msg) => onBusy?.(msg),
    hideLoad: () => onBusy?.(null),
    fetchMetronicsExecData: (cb) => loadMyDaily().then((d) => { rows = d ?? []; legacy.setRows(rows); cb?.(); refresh(); }, () => { onBusy?.(null); }),
    switchMetroExecTab: (tab) => onTab?.(tab === 'my-summary' ? 'mine' : 'new'),
    FileReader: SheetReader,
    Blob,
    URL,
    alert: (m) => onToast?.({ ok: false, text: m }),
  });

  // As loadMetronicsExecDashboard set the form up.
  els.get('mefState').value = session.state || '';
  legacy.fn.populateDistrictDropdown(session.state, '');
  legacy.fn.resetMetroForm();

  return {
    el: (id) => els.get(id),
    fn: legacy.fn,
    state: legacy.state,
    setRows: (r) => { rows = r ?? []; legacy.setRows(rows); },
    rows: () => rows,
    /** The page's onchange for this field, as the old HTML wrote it. */
    changed(f) {
      if (!f.change) return;
      const el = els.get(f.id);
      for (const call of f.change.split(';').map((s) => s.trim()).filter(Boolean)) {
        const name = call.slice(0, call.indexOf('('));
        legacy.fn[name](call.includes('(this)') ? el : undefined);
      }
    },
  };
}

async function xlsxAsText(file) {
  const z = await JSZip.loadAsync(file);
  const shared = [];
  const sst = await z.file('xl/sharedStrings.xml')?.async('string');
  const parse = (xml) => new DOMParser().parseFromString(xml, 'application/xml');
  if (sst) for (const si of parse(sst).getElementsByTagName('si')) shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
  const name = Object.keys(z.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  if (!name) return '';
  const lines = [];
  for (const r of parse(await z.file(name).async('string')).getElementsByTagName('row')) {
    const cells = [];
    for (const c of r.getElementsByTagName('c')) {
      const col = (c.getAttribute('r') || '').replace(/\d+/g, '');
      const idx = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const v = c.getElementsByTagName('v')[0]?.textContent ?? c.getElementsByTagName('t')[0]?.textContent ?? '';
      cells[idx] = c.getAttribute('t') === 's' ? shared[Number(v)] ?? '' : v;
    }
    lines.push([cells[0] ?? '', cells[1] ?? ''].join(','));
  }
  return lines.join('\n');
}

/* ── The old server (code_Metro.html), on row objects ───────────────────────────────────────── */

function parseDateStr(s) {
  if (!s || typeof s !== 'string' || !s.trim()) return '';
  s = s.trim();
  const m1 = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})/);
  if (m1) return new Date(+m1[3], +m1[2] - 1, +m1[1], 12, 0, 0);
  const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m2) return new Date(+m2[1], +m2[2] - 1, +m2[3], 12, 0, 0);
  return '';
}
/** The sheet kept dates as dates; here they are kept as dd-mm-yyyy text. */
function dateCell(s) {
  const d = parseDateStr(String(s ?? ''));
  return d ? `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}` : '';
}

export function computeTicketStatus(p) {
  const call = String(p.typeOfCall || '').trim();
  const work = String(p.typeOfWork || '').trim();
  const cat = String(p.contractCategory || '').trim();
  const fieldSt = String(p.workStatusField || '').trim();
  const fieldDate = String(p.jobCompletionDate || '').trim();
  const swSt = String(p.workStatusSoftware || '').trim();
  const swDate = String(p.softwareCompletionDate || '').trim();
  const spare = !!p.spareUsed;
  const loaner = String(p.loanerRequest || '').trim();
  const sapNo = String(p.sapNo || '').trim();
  const ziSt = String(p.ziStatus || '').trim();
  const ziDate = String(p.ziDate || '').trim();
  const logged = String(p.callLoggedSoftware || '').trim();
  const quotation = String(p.quotation || '').trim();
  const wo = String(p.workorderReceived || '').trim();
  const csatName = String(p.csatName || '').trim();
  const csatMailId = String(p.csatMailId || '').trim();
  const csatMobileNumber = String(p.csatMobileNumber || '').trim();

  const isService = ['Breakdown', 'PMS', 'Installation', 'PDI'].includes(work) && call !== 'Others';
  const pending = [];

  function checkCsat() {
    if (work !== 'PDI' && swSt === 'Completed' && sapNo) {
      if (!csatName) pending.push('CSAT Name Missing');
      if (!csatMailId) pending.push('CSAT Mail ID Missing');
      if (!csatMobileNumber) pending.push('CSAT Mobile Number Missing');
    }
  }

  if (fieldSt !== 'Completed') pending.push('Work in Field Pending');
  else if (!fieldDate) pending.push('Field Completion Date Missing');

  if (call === 'Others') {
    // Only Field Status matters for Others
  } else if (call === 'Paid Call') {
    if (cat === 'AMC') {
      if (logged !== 'Yes') pending.push('Call Not Logged in Software');
      if (quotation !== 'Yes') pending.push('Quotation Pending');
      if (wo !== 'Yes') pending.push('WO Not Received');
      if (logged === 'Yes') {
        if (!sapNo) pending.push('SAP No Missing');
        if (swSt !== 'Completed') pending.push('Work in Software Pending');
        else if (!swDate) pending.push('Software Completion Date Missing');
        checkCsat();
      }
    } else if (cat === 'Non Contract') {
      if (quotation !== 'Yes') pending.push('Quotation Pending');
      if (wo !== 'Yes') pending.push('WO Not Received');
    }
  } else if (call === 'Not Registered Call') {
    if (logged !== 'Yes') {
      pending.push('Call Not Logged in Software');
    } else {
      if (isService) {
        if (!sapNo) pending.push('SAP No Missing');
        if (swSt !== 'Completed') pending.push('Work in Software Pending');
        else if (!swDate) pending.push('Software Completion Date Missing');
        checkCsat();
      }
      if (spare) {
        if (!ziSt) pending.push('ZI Status Missing');
        else if (ziSt !== 'Yes') pending.push('ZI Not Sent');
        else if (!ziDate) pending.push('ZI Date Missing');
        if (loaner !== 'Yes') pending.push('Loaner Mail Not Sent');
        else if (!sapNo) pending.push('SAP No Missing for Loaner');
      }
    }
  } else if (call === 'Registered Call') {
    if (isService) {
      if (!sapNo) pending.push('SAP No Missing');
      if (swSt !== 'Completed') pending.push('Work in Software Pending');
      else if (!swDate) pending.push('Software Completion Date Missing');
      checkCsat();
    }
    if (spare) {
      if (!ziSt) pending.push('ZI Status Missing');
      else if (ziSt !== 'Yes') pending.push('ZI Not Sent');
      else if (!ziDate) pending.push('ZI Date Missing');
      if (loaner !== 'Yes') pending.push('Loaner Mail Not Sent');
      else if (!sapNo) pending.push('SAP No Missing for Loaner');
    }
  }

  return { status: pending.length === 0 ? 'Completed' : 'Pending', remarks: pending.length === 0 ? '' : pending.join(' | ') };
}

/** Days from visit 1 to the field completion; a pending ticket's TAT is counted to today when shown. */
function calcTat(vDate, cDate, status) {
  if (!vDate) return '';
  const v = parseDateStr(vDate);
  if (!v) return '';
  if (status !== 'Completed') return '';
  if (!cDate) return '';
  const c = parseDateStr(cDate);
  if (!c) return '';
  c.setHours(0, 0, 0, 0);
  v.setHours(0, 0, 0, 0);
  return Math.max(0, Math.ceil((c - v) / 86400000));
}

export function tatOf(r, today = new Date()) {
  if (r.TAT !== '' && r.TAT != null && String(r['Ticket Status']) === 'Completed') return Math.round(Number(r.TAT));
  const v1 = String(r['Visit Dates'] || '').split('\n')[0].replace(/Visit\s*1:/i, '').trim();
  const v = parseDateStr(v1);
  if (!v) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  return Math.max(0, Math.round((t - v) / 86400000));
}

const save = (id, row) => rpc('mt_log_save', { p_id: id ?? null, p_data: row });

async function submitMetronicsEntry(payload, rows) {
  try {
    const existingData = payload.rowIndex ? (rows.find((r) => r._rowIndex === Number(payload.rowIndex)) ?? {}) : {};
    if (payload.rowIndex && !rows.some((r) => r._rowIndex === Number(payload.rowIndex))) return { success: false, error: 'Invalid row index' };
    const getVal = (key, extKey) => {
      if (payload[key] !== undefined && payload[key] !== null) return String(payload[key]).trim();
      return String(existingData[extKey] || '').trim();
    };

    const typeOfCall = getVal('typeOfCall', 'Type of Call');
    const typeOfWork = getVal('typeOfWork', 'Type of Work');
    const fieldSt = getVal('workStatusField', 'Work Status in Field');
    const fieldDate = getVal('jobCompletionDate', 'Field Completion Date');
    const swSt = getVal('workStatusSoftware', 'Work Status in Software');
    const swDate = getVal('softwareCompletionDate', 'Software Completion Date');
    const ziSt = getVal('ziStatus', 'ZI Status');
    const ziDate = getVal('ziDate', 'ZI Date');

    let spare = false;
    if (Object.prototype.hasOwnProperty.call(payload, 'spareUsed') && payload.spareUsed !== null && String(payload.spareUsed).trim() !== '') {
      spare = String(payload.spareUsed) === 'true' || payload.spareUsed === true || String(payload.spareUsed).toLowerCase() === 'yes';
    } else {
      spare = String(existingData['Spare Used'] || '') === 'Yes';
    }

    const callLoggedSw = getVal('callLoggedSoftware', 'Call Logged In Software');
    const requiresZiValidation = (typeOfCall === 'Registered Call') || (typeOfCall === 'Not Registered Call' && callLoggedSw === 'Yes');
    if (requiresZiValidation) {
      if (spare && !ziSt) return { success: false, error: 'Validation Error: ZI Status is mandatory because a Spare was selected.' };
      if (ziSt === 'Yes' && !ziDate) return { success: false, error: 'Validation Error: ZI Date is mandatory because ZI Status is Yes.' };
    }
    if (fieldSt === 'Completed' && !fieldDate) return { success: false, error: 'Validation Error: Field Completion Date is mandatory because Work Status in Field is Completed.' };
    if (swSt === 'Completed' && !swDate) return { success: false, error: 'Validation Error: Software Completion Date is mandatory because Work Status in Software is Completed.' };

    const sapNoForCsat = getVal('sapNo', 'SAP No');
    const csatName = getVal('csatName', 'CSAT Name');
    const csatMailId = getVal('csatMailId', 'CSAT Mail ID');
    const csatMobileNumber = getVal('csatMobileNumber', 'CSAT Mobile Number');
    if (typeOfWork !== 'PDI' && swSt === 'Completed' && sapNoForCsat) {
      if (!csatName) return { success: false, error: 'Validation Error: CSAT Name is mandatory because SAP No is mandatory and Work Status in Software is Completed.' };
      if (!csatMailId) return { success: false, error: 'Validation Error: CSAT Mail ID is mandatory because SAP No is mandatory and Work Status in Software is Completed.' };
      if (!csatMobileNumber) return { success: false, error: 'Validation Error: CSAT Mobile Number is mandatory because SAP No is mandatory and Work Status in Software is Completed.' };
    }

    // ── ADD NEW VISIT ──
    if (payload.rowIndex && payload.isNewVisit) {
      const row = { ...existingData };
      const currentCount = Number(row['Visit Count']) || 1;
      const newCount = currentCount + 1;
      const visitDate = payload.visitDate || dateCell(new Date().toISOString().slice(0, 10));
      row['Visit Count'] = newCount;

      const curDates = String(row['Visit Dates'] || '').trim();
      if (curDates) row['Visit Dates'] = `${curDates}\nVisit ${newCount}: ${visitDate}`;
      else {
        const sub = parseDateStr(String(row['Submission Date'] || ''));
        const subDateStr = sub ? `${sub.getFullYear()}-${String(sub.getMonth() + 1).padStart(2, '0')}-${String(sub.getDate()).padStart(2, '0')}` : 'original';
        row['Visit Dates'] = `Visit 1: ${subDateStr}\nVisit ${newCount}: ${visitDate}`;
      }

      const curRemarks = String(row.Remarks || '').trim();
      if (curRemarks) {
        const prefixed = curRemarks.startsWith('Visit 1:') ? curRemarks : `Visit 1: ${curRemarks}`;
        row.Remarks = `${prefixed}\nVisit ${newCount}: ${payload.visitRemarks || ''}`;
      } else {
        row.Remarks = `Visit ${newCount}: ${payload.visitRemarks || ''}`;
      }

      row['Work Status in Field'] = payload.workStatusField || '';
      row['Work Status in Software'] = payload.workStatusSoftware || '';
      row['Field Completion Date'] = payload.jobCompletionDate ? dateCell(payload.jobCompletionDate) : '';
      row['Software Completion Date'] = payload.softwareCompletionDate ? dateCell(payload.softwareCompletionDate) : '';
      if (payload.csatName !== undefined) row['CSAT Name'] = payload.csatName || '';
      if (payload.csatMailId !== undefined) row['CSAT Mail ID'] = payload.csatMailId || '';
      if (payload.csatMobileNumber !== undefined) row['CSAT Mobile Number'] = payload.csatMobileNumber || '';

      const g = (h) => row[h] ?? '';
      const ts1 = computeTicketStatus({
        typeOfCall: String(g('Type of Call')),
        contractCategory: String(g('Contract Type')),
        quotation: String(g('Quotation')),
        workorderReceived: String(g('WO Received')),
        callLoggedSoftware: String(g('Call Logged In Software')),
        spareUsed: String(g('Spare Used')) === 'Yes',
        loanerRequest: String(g('Loaner Request')),
        sapNo: String(g('SAP No')),
        ziStatus: String(g('ZI Status')),
        workStatusField: payload.workStatusField || String(g('Work Status in Field')),
        jobCompletionDate: payload.jobCompletionDate || g('Field Completion Date'),
        workStatusSoftware: payload.workStatusSoftware || String(g('Work Status in Software')),
        softwareCompletionDate: payload.softwareCompletionDate || g('Software Completion Date'),
        csatName: (payload.csatName !== undefined ? payload.csatName : g('CSAT Name')) || '',
        csatMailId: (payload.csatMailId !== undefined ? payload.csatMailId : g('CSAT Mail ID')) || '',
        csatMobileNumber: (payload.csatMobileNumber !== undefined ? payload.csatMobileNumber : g('CSAT Mobile Number')) || '',
        ziDate: payload.ziDate || g('ZI Date'),
      });
      row['Ticket Status'] = ts1.status;
      row['Ticket Remarks'] = ts1.remarks;
      const v1 = String(row['Visit Dates']).split('\n')[0].replace('Visit 1:', '').trim();
      row.TAT = calcTat(v1, row['Field Completion Date'], ts1.status);
      await save(payload.rowIndex, row);
      return { success: true, newVisitCount: newCount };
    }

    // ── NEW ENTRY ──
    if (!payload.rowIndex) {
      const ts2 = computeTicketStatus(payload);
      const valueMap = {
        State: payload.state || '',
        District: payload.district || '',
        'Hospital Name': payload.hospitalName || '',
        'Type of Call': payload.typeOfCall || '',
        'Type of Work': payload.typeOfWork || '',
        'SAP No': payload.sapNo || '',
        'Sr No': payload.srNo || '',
        'Spare Used': (payload.typeOfWork === 'Breakdown') ? (payload.spareUsed ? 'Yes' : 'No') : '',
        'ZI Status': payload.ziStatus || '',
        'ZI Date': payload.ziDate ? dateCell(payload.ziDate) : '',
        'Call Logged In Software': payload.callLoggedSoftware || '',
        'Contract Type': payload.contractCategory || '',
        Quotation: payload.quotation || '',
        'WO Received': payload.workorderReceived || '',
        'Loaner Request': payload.loanerRequest || '',
        'Work Status in Field': payload.workStatusField || '',
        'Work Status in Software': payload.workStatusSoftware || '',
        'Field Completion Date': payload.jobCompletionDate ? dateCell(payload.jobCompletionDate) : '',
        'Software Completion Date': payload.softwareCompletionDate ? dateCell(payload.softwareCompletionDate) : '',
        'CSAT Name': payload.csatName || '',
        'CSAT Mail ID': payload.csatMailId || '',
        'CSAT Mobile Number': payload.csatMobileNumber || '',
        Remarks: `Visit 1: ${payload.remarks || ''}`,
        'Visit Count': 1,
        'Visit Dates': `Visit 1: ${payload.visitDate1 || dateCell(new Date().toISOString().slice(0, 10))}`,
        'Ticket Status': ts2.status,
        'Ticket Remarks': ts2.remarks,
        TAT: calcTat(payload.visitDate1, payload.jobCompletionDate, ts2.status),
      };
      const r = await save(null, valueMap);
      return { success: true, ticketNumber: r?.ticketNumber };
    }

    // ── REGULAR EDIT ──
    const mergedData = {
      hospitalName: getVal('hospitalName', 'Hospital Name'),
      state: getVal('state', 'State'),
      district: getVal('district', 'District'),
      typeOfCall: getVal('typeOfCall', 'Type of Call'),
      typeOfWork: getVal('typeOfWork', 'Type of Work'),
      sapNo: getVal('sapNo', 'SAP No'),
      srNo: getVal('srNo', 'Sr No'),
      spareUsed: spare,
      ziStatus: getVal('ziStatus', 'ZI Status'),
      ziDate: getVal('ziDate', 'ZI Date'),
      callLoggedSoftware: getVal('callLoggedSoftware', 'Call Logged In Software'),
      contractCategory: getVal('contractCategory', 'Contract Type'),
      quotation: getVal('quotation', 'Quotation'),
      workorderReceived: getVal('workorderReceived', 'WO Received'),
      loanerRequest: getVal('loanerRequest', 'Loaner Request'),
      workStatusField: getVal('workStatusField', 'Work Status in Field'),
      workStatusSoftware: getVal('workStatusSoftware', 'Work Status in Software'),
      jobCompletionDate: getVal('jobCompletionDate', 'Field Completion Date'),
      softwareCompletionDate: getVal('softwareCompletionDate', 'Software Completion Date'),
      csatName: getVal('csatName', 'CSAT Name'),
      csatMailId: getVal('csatMailId', 'CSAT Mail ID'),
      csatMobileNumber: getVal('csatMobileNumber', 'CSAT Mobile Number'),
      remarks: getVal('remarks', 'Remarks'),
    };
    const ts3 = computeTicketStatus(mergedData);
    const row = {
      ...existingData,
      'Hospital Name': mergedData.hospitalName,
      State: mergedData.state,
      District: mergedData.district,
      'Type of Call': mergedData.typeOfCall,
      'Type of Work': mergedData.typeOfWork,
      'SAP No': mergedData.sapNo,
      'Sr No': mergedData.srNo,
      'Spare Used': (mergedData.typeOfWork === 'Breakdown') ? (mergedData.spareUsed ? 'Yes' : 'No') : '',
      'ZI Status': mergedData.ziStatus,
      'ZI Date': mergedData.ziDate ? dateCell(mergedData.ziDate) : '',
      'Call Logged In Software': mergedData.callLoggedSoftware,
      'Contract Type': mergedData.contractCategory,
      Quotation: mergedData.quotation,
      'WO Received': mergedData.workorderReceived,
      'Loaner Request': mergedData.loanerRequest,
      'Work Status in Field': mergedData.workStatusField,
      'Work Status in Software': mergedData.workStatusSoftware,
      'Field Completion Date': mergedData.jobCompletionDate ? dateCell(mergedData.jobCompletionDate) : '',
      'Software Completion Date': mergedData.softwareCompletionDate ? dateCell(mergedData.softwareCompletionDate) : '',
      'CSAT Name': mergedData.csatName,
      'CSAT Mail ID': mergedData.csatMailId,
      'CSAT Mobile Number': mergedData.csatMobileNumber,
      Remarks: mergedData.remarks,
      'Ticket Status': ts3.status,
      'Ticket Remarks': ts3.remarks,
    };
    const updatedV1 = payload.visitDate1 || String(existingData['Visit Dates'] || '').split('\n')[0].replace('Visit 1:', '').trim();
    row.TAT = calcTat(updatedV1, mergedData.jobCompletionDate, ts3.status);
    await save(payload.rowIndex, row);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function bulkSubmitProcess(bulkPayload) {
  const inserts = [];
  const saps = [];
  for (const row of bulkPayload) {
    if (row.syncMode === 'UPDATE') saps.push({ idKey: row.idKey, sap: row.sap });
    else {
      inserts.push({
        State: row.state || '',
        District: row.district || '',
        'Hospital Name': row.hospitalName || '',
        'Type of Call': row.typeOfCall || '',
        'Type of Work': row.typeOfWork || '',
        'SAP No': row.sap || '',
        'Sr No': row.idKey || '',
        'Work Status in Field': row.workStatusField || '',
        'Field Completion Date': dateCell(row.jobCompletionDate) || '',
        Remarks: `Visit 1: ${row.remarks || ''}`,
        'Visit Count': 1,
        'Visit Dates': `Visit 1: ${row.visitDate1 || ''}`,
        'Call Logged In Software': row.callLoggedSoftware || '',
        'Ticket Status': (row.workStatusField === 'Completed' && row.jobCompletionDate) ? 'Completed' : 'Pending',
      });
    }
  }
  await rpc('mt_log_bulk', { p_insert: inserts, p_sap: saps });
  return { success: true };
}

/* ── The team side (0109): Overview and All records ─────────────────────────────────────────── */

export const loadDailyMe = () => rpc('mt_log_me');
export const loadTeam = (from, to) => rpc('mt_log_team', { p_from: from || null, p_to: to || null });
/** Every engineer the viewer sees, with entries or not (0111). */
export const loadPeople = () => rpc('mt_log_people');

/** The old sheet's columns, in its order, for All records and the Excel. */
export const COLUMNS = ['Internal Ticket Number', 'Ticket Status', 'Visit Count', 'Engineer Name', 'ECODE', 'State', 'District', 'Hospital Name',
  'Type of Call', 'SAP No', 'Sr No', 'Type of Work', 'Contract Type', 'Spare Used', 'Quotation', 'WO Received', 'Loaner Request',
  'Call Logged In Software', 'ZI Status', 'ZI Date', 'Work Status in Field', 'Field Completion Date', 'Work Status in Software',
  'Software Completion Date', 'CSAT Name', 'CSAT Mail ID', 'CSAT Mobile Number', 'Submission Date', 'Last Edit Date', 'Remarks',
  'Visit Dates', 'Ticket Remarks', 'TAT'];
export const SHORT = { 'Internal Ticket Number': 'Ticket No', 'Ticket Remarks': 'Pending reasons', 'Work Status in Field': 'Field status',
  'Work Status in Software': 'Software status', 'Field Completion Date': 'Field done', 'Software Completion Date': 'Software done',
  'Call Logged In Software': 'Call logged in software', 'Visit Count': 'Visits', 'ZI Status': 'ZI sent', 'TAT': 'TAT (days)' };

/** "Visit 1: 05-12-2026" → 2026-12-05. */
export function visitOne(r) {
  const d = mt_v1(String(r['Visit Dates'] || ''));
  return d;
}
function mt_v1(s) {
  const t = s.split('\n')[0].replace(/Visit\s*1:/i, '').trim();
  let m = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : '';
}

export async function exportDaily(rows, label) {
  const columns = COLUMNS.map((k) => ({ header: SHORT[k] ?? k, key: k, numeric: k === 'Visit Count' || k === 'TAT' }));
  const out = rows.map((r) => ({ ...r, TAT: tatOf(r) ?? '' }));
  saveBlob(await writeBook([{ name: 'Daily tracker', columns, rows: out }]), `Medtronic-Daily-tracker-${label}.xlsx`);
}
