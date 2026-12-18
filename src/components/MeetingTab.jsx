import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDay, label, ticketLabel, MONTHS } from '../data/store.js';
import { writeSheet, saveBlob } from '../data/xlsx.js';
import { supabase } from '../data/supabase.js';
import { trackerSummary } from '../data/summary.js';
import TrackerSummary from './TrackerSummary.jsx';
import RevivePopup, { normRl, rlStatusLook } from './RevivePopup.jsx';
import ProcPopup from './ProcPopup.jsx';
import {
  ALL_FIELDS, BLANK, BLANK_LABEL, MEETING_FIELDS, applyFilters, asChoice, holdRows,
  buildChoices, computeField, ensureRows, exportColumns, fieldsFor, filterField, isComputed,
  loadLog, loadNotes, loadProcLinks, loadRlLinks, procFill, PROC_KEYS, reconcileOpen, rlFor, saveField, upColumns, whenOf,
  CARE_DEFAULT_SHOWN, CARE_EXPORT_HEADINGS, CARE_FIELDS, CARE_STATUSES, CARE_TONES, careColumns, careStatusAt,
} from '../data/meeting.js';
import { readGrid } from '../data/readSheet.js';
import { careTicketId } from '../data/careReport.js';

const CARE_IDS = ['c360', 'pvt'];
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
/** A FieldPro date cell — an Excel serial or "24-01-2026 10:12:58" — the way whenOf reads a date. */
function careWhen(v) {
  const s = String(v ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return whenOf(s);
  const d = new Date(EXCEL_EPOCH + Math.round(Number(s) * 86400) * 1000);
  const two = (n) => String(n).padStart(2, '0');
  return whenOf(`${two(d.getUTCDate())}-${two(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`);
}
/** One of the six, whatever its case; '' otherwise. */
const careStatusOf = (v) => CARE_STATUSES.find((o) => o.toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? '';
const CARE_LABEL = Object.fromEntries(CARE_FIELDS.map((f) => [f.key, f.label]));
/** "PMPT_013502", "pmpt 13502" or "PMPT13502" → the tracker's own "PMPT13502". */
function careTicketKey(v) {
  const m = /^([A-Z]*)0*(\d+)$/.exec(String(v ?? '').toUpperCase().replace(/[_\s-]/g, ''));
  return m ? `${m[1]}${Number(m[2])}` : '';
}
import { upPenalty } from '../../shared/upPenalty.mjs';
import { STATES } from '../../shared/schema.mjs';

/** Every field that is a date, whichever contract enters it. */
const DATE_FIELDS = new Set(ALL_FIELDS.filter((f) => f.kind === 'date').map((f) => f.key));

/**
 * `13 Aug 2026`.
 *
 * The database hands dates back as `2026-08-13`, which is unambiguous to a
 * machine and to nobody else — read aloud in a meeting it invites the question
 * of which number is the month. A named month cannot be misread.
 *
 * The same shape `formatDay` gives the export's own dates, deliberately. The
 * two used to differ by the separator alone, which put `08 Jul 2026` in the
 * Logged column and `13-Aug-2026` four columns along in PI Date — close
 * enough to look like a mistake in the data rather than in the app.
 */
function asDate(value) {
  // Date columns arrive as `YYYY-MM-DD`; anything else is passed through rather
  // than run through a parser that would turn a PO number into a date.
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return value;
  return `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** Today as an Excel serial, the way the dataset counts days. */
function todaySerial() {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000 + 25569;
}

/** Rupees to the paisa, as the penalty workbook shows them. */
const paise = (n) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Kerala's first four columns show blank as blank, as they always have; everything else as a dash. */
const BARE = new Set(['zone', 'district', 'facility', 'equipment']);

/**
 * Which columns to see (the user, 23 Sep: "user should have option to select
 * which columns they wish to see"): every column, grouped as the grid is, with
 * the ticket always on — a row nobody can name is a row nobody can use.
 */
function ColumnPicker({ columns, hidden, onChange, onClose, reordered, onResetOrder }) {
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose]);
  const GROUPS = [['tm', 'From the TM export'], ['penalty', 'Penalty'], ['entry', 'What the meeting enters']];
  const grouped = GROUPS
    .map(([id, title]) => [title, columns.filter((c) => c.key !== 'ticket' && (c.group ?? (c.entry ? 'entry' : 'tm')) === id)])
    .filter(([, list]) => list.length);
  const toggle = (key) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange(next);
  };
  const setAll = (list, on) => {
    const next = new Set(hidden);
    for (const c of list) { if (on) next.delete(c.key); else next.add(c.key); }
    onChange(next);
  };
  const shownCount = columns.filter((c) => !hidden.has(c.key)).length;
  return (
    <div className="column-picker" ref={ref} role="dialog" aria-label="Columns to show">
      <div className="column-picker-head">
        <strong>Columns</strong>
        <span className="caption">{shownCount} of {columns.length} shown</span>
        {hidden.size > 0 && (
          <button type="button" className="linkish" onClick={() => onChange(new Set())}>Show all</button>
        )}
        {reordered && <button type="button" className="linkish" onClick={onResetOrder}>Reset order</button>}
      </div>
      {grouped.map(([title, list]) => (
        <fieldset key={title} className="column-picker-group">
          <legend>
            {title}
            <button type="button" className="linkish" onClick={() => setAll(list, true)}>all</button>
            <button type="button" className="linkish" onClick={() => setAll(list, false)}>none</button>
          </legend>
          {list.map((c) => (
            <label key={c.key}>
              <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => toggle(c.key)} />
              {c.label}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}

/** A value as it should read in the log: dates named, everything else verbatim. */
const shownValue = (column, value) => (DATE_FIELDS.has(column) ? asDate(value) : value);

/** When a change was made. Date in the same shape, plus the time. */
function stamp(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${time}`;
}


/**
 * How many distinct values a list will draw before it asks you to narrow.
 *
 * Ticket has nine hundred of them and current status is a sentence per
 * row. The search box inside the list is the way through those; drawing
 * every one first would spend a second building a list nobody reads to
 * the end of.
 */
const CHOICE_LIMIT = 200;

/** Where the filter panel's dragged size is kept, for every column. */
const SIZE_KEY = 'bemmp.tracker.filter-size';

/**
 * Whether a column holds dates.
 *
 * The meeting's own date fields say so on the field definition. The
 * export's two — Logged and Installed — do not: they are plain text
 * columns carrying an already-formatted date, because that is what the
 * cell shows. Named here so the filter and the sort cannot disagree
 * about which columns those are.
 */
export const isDateColumn = (c) => c.entry?.kind === 'date' || c.date === true
  || c.key === 'logged' || c.key === 'installed';

/**
 * A date column's value as a number to sort on. Blanks last, always.
 *
 * Sorting these as text put "01 Apr 2024" above "01 Aug 2022" and every
 * first of the month above every second — ascending did not give the
 * oldest first, it gave the alphabet.
 */
const dateOrder = (v) => {
  const d = parseChoiceDate(String(v ?? ''));
  return d ? d.y * 10000 + d.m * 100 + d.d : null;
};

/**
 * A filter value read as a date, or null if it is not one.
 *
 * Two shapes reach here. The meeting's own date columns come off the
 * database as `2026-08-13`; the export's own — Logged, Installed — are
 * already formatted for the screen as `13 Aug 2026`, because that is what
 * the cell holds and the filter lists what the cells hold.
 */
function parseChoiceDate(v) {
  const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(v);
  if (iso) return { y: +iso[1], m: +iso[2], d: +iso[3] };
  // Character classes, not escapes: this file is written by tooling that
  // has eaten a lone backslash more than once, and a regex that matches
  // nothing fails silently — every date simply stops being a date.
  const shown = /^([0-9]{1,2})[ ]+([A-Za-z]{3})[ ]+([0-9]{4})$/.exec(v);
  if (shown) {
    const m = MONTHS.indexOf(shown[2]) + 1;
    if (m) return { y: +shown[3], m, d: +shown[1] };
  }
  return null;
}

/**
 * Dates as a year / month / day tree, the way a spreadsheet shows them.
 *
 * A flat list is the wrong shape for a date column and unusable at this
 * size: Logged has 1,283 distinct days, sorted as text, so "01 Apr 2024"
 * sits next to "01 Apr 2025" and every first-of-the-month comes before
 * any second. Nobody filters a date column one day at a time — they want
 * a year, or a month, and the tree is how you say that in one click.
 *
 * Everything not readable as a date — (blank), and anything somebody
 * typed by hand — keeps a flat row at the bottom rather than being
 * dropped, because those are exactly the rows worth finding.
 */
function DateTree({ groups, loose, isTicked, setMany, toggle, expanded, onExpand }) {
  const rowsFor = (vals) => vals.map(([v]) => v);
  const state = (vals) => {
    const on = vals.filter(([v]) => isTicked(v)).length;
    return on === 0 ? 'off' : (on === vals.length ? 'on' : 'some');
  };

  return (
    <>
      {groups.map(({ year, total, months, all: yearVals }) => {
        const yState = state(yearVals);
        const yOpen = expanded.has(String(year));
        return (
          <div className="datetree-year" key={year}>
            <div className="datetree-row">
              <button
                type="button"
                className="datetree-twist"
                aria-expanded={yOpen}
                aria-label={`${yOpen ? 'Collapse' : 'Expand'} ${year}`}
                onClick={() => onExpand(String(year))}
              >
                {yOpen ? '−' : '+'}
              </button>
              <label className="datetree-label">
                <input
                  type="checkbox"
                  checked={yState === 'on'}
                  ref={(el) => { if (el) el.indeterminate = yState === 'some'; }}
                  onChange={() => setMany(rowsFor(yearVals), yState !== 'on')}
                />
                <span className="datetree-name">{year}</span>
                <span className="colfilter-count">{total}</span>
              </label>
            </div>

            {yOpen && months.map(({ month, name, total: mTotal, days }) => {
              const key = `${year}-${month}`;
              const mState = state(days);
              const mOpen = expanded.has(key);
              return (
                <div className="datetree-month" key={key}>
                  <div className="datetree-row">
                    <button
                      type="button"
                      className="datetree-twist"
                      aria-expanded={mOpen}
                      aria-label={`${mOpen ? 'Collapse' : 'Expand'} ${name} ${year}`}
                      onClick={() => onExpand(key)}
                    >
                      {mOpen ? '−' : '+'}
                    </button>
                    <label className="datetree-label">
                      <input
                        type="checkbox"
                        checked={mState === 'on'}
                        ref={(el) => { if (el) el.indeterminate = mState === 'some'; }}
                        onChange={() => setMany(rowsFor(days), mState !== 'on')}
                      />
                      <span className="datetree-name">{name}</span>
                      <span className="colfilter-count">{mTotal}</span>
                    </label>
                  </div>

                  {mOpen && days.map(([v, n, day]) => (
                    <label className="datetree-row datetree-day" key={v}>
                      <input type="checkbox" checked={isTicked(v)} onChange={() => toggle(v)} />
                      <span className="datetree-name">{String(day).padStart(2, '0')}</span>
                      <span className="colfilter-count">{n}</span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}

      {loose.map(([v, n, text]) => (
        <label key={v} className={`colfilter-row${v === BLANK ? ' is-blank' : ''}`}>
          <input type="checkbox" checked={isTicked(v)} onChange={() => toggle(v)} />
          <span className="colfilter-value" title={text}>{text}</span>
          <span className="colfilter-count">{n}</span>
        </label>
      ))}
    </>
  );
}

/**
 * One column's filter: what is in this column, and which of it to keep.
 *
 * Values come with their counts because the count is half the decision —
 * "Cautery (3)" tells you whether narrowing to it is worth doing before
 * you do it. The search box inside matters at facility, where a state
 * has hundreds and scrolling a list of them is not better than the grid
 * it was meant to save you from.
 */
export function ColumnFilter({ label, choices, picked, onChange, onClose, isDate }) {
  const [find, setFind] = useState('');
  /** Which years and year-months are open. Newest year starts open. */
  const [expanded, setExpanded] = useState(() => new Set());
  const ref = useRef(null);

  /*
   * The size somebody dragged this to, kept for the next one they open.
   *
   * One size for every column rather than one each: a person who widens
   * a filter because their statuses are long wants the next filter wide
   * too, and being asked to drag thirty of them is worse than the
   * truncation it fixes.
   */
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    try {
      const saved = JSON.parse(localStorage.getItem(SIZE_KEY) ?? 'null');
      if (saved?.w) el.style.width = `${saved.w}px`;
      if (saved?.h) el.style.height = `${saved.h}px`;
    } catch { /* blocked storage; the default size is fine */ }

    const ro = new ResizeObserver(() => {
      try {
        localStorage.setItem(SIZE_KEY, JSON.stringify({
          w: Math.round(el.offsetWidth), h: Math.round(el.offsetHeight),
        }));
      } catch { /* see above */ }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const onAway = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener('keydown', onKey);
    // mousedown, not click: a click listener fires on the press that
    // opened it and closes it again in the same gesture.
    document.addEventListener('mousedown', onAway);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onAway);
    };
  }, [onClose]);

  const needle = find.trim().toLowerCase();
  const named = choices.map(([v, n]) => [v, n, v === BLANK ? BLANK_LABEL : v]);
  const matched = needle
    ? named.filter(([, , text]) => text.toLowerCase().includes(needle))
    : named;
  // Everything past the cap stays filterable through the box above it.
  const shown = matched.slice(0, CHOICE_LIMIT);
  const hidden = matched.length - shown.length;

  /*
   * An unfiltered column shows every box ticked.
   *
   * Internally an empty selection means "no filter on this column", which
   * is not the same thing as "nothing chosen" — every value is included.
   * Drawn literally that was every box empty on a column that was
   * excluding nothing, and next to a column that *was* filtered it read as
   * though the values had been deselected. It is how a spreadsheet shows
   * it, and the spreadsheet is what everybody here is comparing against.
   *
   * So the boxes are drawn from what passes rather than from what is
   * stored, and unticking one from the all-state stores everything else.
   */
  const all = choices.map(([v]) => v);
  /* null is "no filter on this column", and everything is therefore in. */
  const unfiltered = picked === null;
  const chosen = unfiltered ? all : picked;
  const isTicked = (v) => chosen.includes(v);

  /* Every box ticked is the same as no filter, and storing it as one would
     leave the funnel marked on a column that excludes nothing. */
  const store = (next) => onChange(next.length === all.length ? null : next);

  const toggle = (v) => store(
    chosen.includes(v) ? chosen.filter((x) => x !== v) : [...chosen, v],
  );

  /** Several at once: a year, a month, or everything the search left. */
  const setMany = (vals, on) => {
    const base = new Set(chosen);
    for (const v of vals) { if (on) base.add(v); else base.delete(v); }
    store([...base]);
  };

  /*
   * The dates, grouped.
   *
   * Years newest first — a meeting is about what is open now, and the
   * oldest date on a backlog is the least likely thing anybody scrolls
   * for. Months and days read forwards inside them, as a calendar does.
   */
  const tree = useMemo(() => {
    if (!isDate) return null;
    const byYear = new Map();
    const loose = [];
    for (const [v, n, text] of named) {
      const d = parseChoiceDate(v);
      if (!d) { loose.push([v, n, text]); continue; }
      if (!byYear.has(d.y)) byYear.set(d.y, new Map());
      const months = byYear.get(d.y);
      if (!months.has(d.m)) months.set(d.m, []);
      months.get(d.m).push([v, n, d.d]);
    }
    const groups = [...byYear.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([year, months]) => {
        const list = [...months.entries()].sort((a, b) => a[0] - b[0]).map(([month, days]) => {
          days.sort((a, b) => a[2] - b[2]);
          return {
            month, name: MONTHS[month - 1], days,
            total: days.reduce((t, [, n]) => t + n, 0),
          };
        });
        return {
          year,
          months: list,
          all: list.flatMap((m) => m.days),
          total: list.reduce((t, m) => t + m.total, 0),
        };
      });
    return { groups, loose };
  }, [isDate, named]);

  /* Searching a tree that is shut shows nothing, so it opens itself. */
  /* Which days the search matched, as year-month-day, so the tree can be
     narrowed without re-running the match for every branch. */
  const matchedSet = useMemo(() => {
    const out = new Set();
    if (!tree || !needle) return out;
    for (const [v, , text] of matched) {
      const d = parseChoiceDate(v);
      if (d) out.add(`${d.y}-${d.m}-${d.d}`);
    }
    return out;
  }, [tree, needle, matched]);

  const openKeys = useMemo(() => {
    if (!tree || !needle) return expanded;
    const out = new Set(expanded);
    for (const g of tree.groups) {
      out.add(String(g.year));
      for (const m of g.months) out.add(`${g.year}-${m.month}`);
    }
    return out;
  }, [tree, needle, expanded]);

  /*
   * What "(Select all)" covers: everything, or everything the search left.
   *
   * Taken from `matched` rather than `shown`, which is capped — a cap is
   * about how much to draw, and a person who searched and pressed select
   * all means the search, not the first two hundred of it.
   */
  const scope = matched.map(([v]) => v);
  const scopeCount = matched.reduce((t, [, n]) => t + n, 0);
  const ticked = scope.filter((v) => isTicked(v)).length;
  const scopeState = ticked === 0 ? 'off' : (ticked === scope.length ? 'on' : 'some');

  const onExpand = (key) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  return (
    <div className="colfilter" ref={ref} role="dialog" aria-label={`Filter ${label}`}>
      <div className="colfilter-head">
        <input
          autoFocus
          className="colfilter-find"
          placeholder={`Find in ${label.toLowerCase()}`}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>

      {/*
        * Excel's "(Select All)", and it is here for the reason Excel has
        * it: picking one district out of fourteen should be untick-all
        * then tick-one, not thirteen separate unticks.
        *
        * It acts on whatever the search has left, so after typing
        * "Kannur" it means those. Tri-state, because "some of them" is a
        * real answer and a plain tick would lie about it.
        */}
      <label className="colfilter-row colfilter-all">
        <input
          type="checkbox"
          checked={scopeState === 'on'}
          ref={(el) => { if (el) el.indeterminate = scopeState === 'some'; }}
          onChange={() => setMany(scope, scopeState !== 'on')}
        />
        <span className="colfilter-value">
          {needle ? `(Select these ${scope.length})` : '(Select all)'}
        </span>
        <span className="colfilter-count">{scopeCount}</span>
      </label>

      <div className={`colfilter-list${tree ? ' is-tree' : ''}`}>
        {shown.length === 0 && <p className="colfilter-none">Nothing matches “{find}”.</p>}
        {/* A tree has no cap: a year is one row until it is opened, so the
            whole range fits without the list needing to be cut short. */}
        {!tree && hidden > 0 && (
          <p className="colfilter-more">{hidden} more — type to narrow</p>
        )}
        {tree ? (
          <DateTree
            groups={needle
              ? tree.groups
                .map((g) => ({
                  ...g,
                  months: g.months
                    .map((m) => ({ ...m, days: m.days.filter(([, , d]) => matchedSet.has(g.year + '-' + m.month + '-' + d)) }))
                    .filter((m) => m.days.length),
                }))
                .map((g) => ({ ...g, all: g.months.flatMap((m) => m.days) }))
                .filter((g) => g.months.length)
              : tree.groups}
            loose={needle ? tree.loose.filter(([, , t]) => t.toLowerCase().includes(needle)) : tree.loose}
            isTicked={isTicked}
            setMany={setMany}
            toggle={toggle}
            expanded={openKeys}
            onExpand={onExpand}
          />
        ) : (
        shown.map(([v, n, text]) => (
          <label key={v} className={`colfilter-row${v === BLANK ? ' is-blank' : ''}`}>
            <input
              type="checkbox"
              checked={isTicked(v)}
              onChange={() => toggle(v)}
            />
            <span className="colfilter-value" title={text}>{text}</span>
            <span className="colfilter-count">{n}</span>
          </label>
        )))}
      </div>

      <div className="colfilter-foot">
        {/* Acts on what the search left, so "All" after typing "Cautery"
            means those, which is the only reading that is any use. */}
        {/* Named for what it does to the column, not to the boxes: it takes
            the filter off, which is why it is dead when there is none. The
            ticking is all done by the row at the top now. */}
        <button type="button" onClick={() => onChange(null)} disabled={unfiltered}>
          Clear filter
        </button>
      </div>
    </div>
  );
}

/**
 * The daily penalty meeting.
 *
 * Left of the divider is the export — zone, district, facility, equipment, age,
 * penalty — and none of it is editable, because it is rebuilt from the TM file
 * every morning and anything typed over it would be gone by the next one. Right
 * of it is what the meeting decides, which lives in Supabase and follows the
 * ticket across exports.
 *
 * The global filter bar narrows which calls arrive here. The search and sort
 * below are a second, finer pass over that — during the meeting somebody says a
 * ticket number or a hospital name and it has to be found in one move, which is
 * not what a date range and a district dropdown are for.
 */

/**
 * A date whole enough to save: picked from the calendar, or its year typed in
 * full. A date box reports every digit of the year as a date of its own —
 * 0002, 0020, 0202, then 2026 — and none of the first three is one anybody
 * means.
 */
const WHOLE_DATE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Saved on blur rather than on every keystroke — one row per word typed would
 *  fill the audit trail with noise and hammer the connection during a meeting.
 *  A date saves sooner: as soon as it is whole. */
function Cell({ value, kind, options, tones, disabled, onCommit, autoFocus, onDone }) {
  const [draft, setDraft] = useState(value ?? '');
  const [state, setState] = useState('idle'); // idle | saving | saved | error
  // What was last written, or read: the same value is never sent twice.
  const sent = useRef(value ?? null);

  // A colleague's edit arriving over the wire should win over a stale draft,
  // but not while this person is mid-word in the field.
  useEffect(() => { setDraft(value ?? ''); sent.current = value ?? null; }, [value]);

  const commit = async () => {
    const next = draft === '' ? null : (kind === 'rl' ? draft.split(',').map(normRl).filter(Boolean).join(', ') : draft);
    if ((value ?? null) === next || sent.current === next) return;
    sent.current = next;
    setState('saving');
    try {
      await onCommit(next);
      setState('saved');
      setTimeout(() => setState('idle'), 1200);
    } catch (e) {
      sent.current = value ?? null;
      setDraft(value ?? '');
      setState('error');
      setTimeout(() => setState('idle'), 2600);
    }
  };

  /*
   * A date saves as soon as it is whole, not when the box is left.
   *
   * Leaving was the only way it saved, and a date box is hard to leave: Tab
   * after typing one moves to the calendar button inside the same box, so
   * the first Tab saved nothing, the cell still looked empty, and the date
   * was typed again (the user, 23 Sep: "they need to enter PR date twice to
   * see it"). A phone's picker closing does not always leave the box either.
   * Leaving still saves everything else, and still saves a date that was
   * cleared.
   */
  useEffect(() => {
    if (kind !== 'date' || !WHOLE_DATE.test(draft) || draft === (value ?? '')) return undefined;
    const t = setTimeout(() => { void commit(); }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, draft]);

  const common = {
    value: draft,
    disabled,
    autoFocus,
    onChange: (e) => setDraft(e.target.value),
    // Save first, then hand back — a grid cell that closed before the
    // write went out would lose whatever was typed into it.
    onBlur: async () => { await commit(); onDone?.(); },
    className: `cell cell-${state}`,
  };

  if (kind === 'select') {
    return (
      <select {...common} className={`${common.className}${tones?.[draft] ? ` tone-${tones[draft]}` : ''}`}>
        <option value="">—</option>
        {options.map((o) => (
          <option key={o} value={o} className={tones?.[o] ? `tone-${tones[o]}` : undefined}>{o}</option>
        ))}
      </select>
    );
  }
  // Text opens as tall as what is in it, growing as it is typed (the user, 1 Dec: "on click it is getting small").
  if (kind === 'text') {
    const fit = (el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; } };
    return (
      <textarea
        {...common}
        ref={fit}
        rows={1}
        className={`${common.className} cell-text`}
        onChange={(e) => { setDraft(e.target.value); fit(e.currentTarget); }}
        onFocus={(e) => { const n = e.currentTarget.value.length; e.currentTarget.setSelectionRange(n, n); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); } }}
      />
    );
  }
  return (
    <input
      {...common}
      type={kind === 'date' ? 'date' : (kind === 'number' ? 'number' : 'text')}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

/**
 * One meeting field in the grid: a value you can read, and an editor when
 * you want one.
 *
 * Nine hundred rows times twenty-three fields is twenty thousand cells.
 * As live inputs that is twenty thousand controlled components, which is
 * the reason these were pulled out of the grid the first time — it does
 * not scroll, it crawls. A span costs nothing, and the row you are
 * actually editing is one.
 *
 * The editor is the same Cell the form uses, so there is one definition
 * of how a date behaves, one save-on-blur, and one place for it to go
 * wrong.
 */
export function GridCell({ fieldKey, value, kind, options, tones, disabled, locked, onCommit }) {
  const [editing, setEditing] = useState(false);
  const [popup, setPopup] = useState(false);
  const shown = shownValue(fieldKey, value);

  if (editing) {
    return (
      <Cell
        value={value}
        kind={kind}
        options={options}
        tones={tones}
        disabled={disabled}
        autoFocus
        onCommit={onCommit}
        onDone={() => setEditing(false)}
      />
    );
  }
  // A Revive Lab ticket: the number opens its summary, the pencil changes it. KL's is locked: found from the ticket,
  // never typed (the user, 1 Dec: "only in kl tracker only, bcz care360 are typing it").
  if (kind === 'rl' && locked && !shown) return <span className="grid-cell is-nil">—</span>;
  if (kind === 'rl' && shown) {
    // One or more requests, each its own summary (a call can send more than one spare).
    return (
      <span className="rl-cell">
        {String(shown).split(/\s*,\s*/).filter(Boolean).map((code) => (
          <button key={code} type="button" className="rl-link" onClick={() => setPopup(code)} title="Revive Lab summary">{code}</button>
        ))}
        {!disabled && !locked && (
          <button type="button" className="rl-edit" onClick={() => setEditing(true)} aria-label="Change the Revive Lab ticket">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
          </button>
        )}
        {popup && <RevivePopup code={popup} onClose={() => setPopup(false)} />}
      </span>
    );
  }
  // PI / PR / PO: each number opens Procurement's popup, the pencil changes it (the user, 3 Dec).
  if (kind === 'proc' && shown) {
    return (
      <span className="rl-cell">
        {String(shown).split(/\s*,\s*/).filter(Boolean).map((no) => (
          <button key={no} type="button" className="rl-link" onClick={() => setPopup(no)} title="Procurement">{no}</button>
        ))}
        {!disabled && (
          <button type="button" className="rl-edit" onClick={() => setEditing(true)} aria-label="Change it">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
          </button>
        )}
        {popup && <ProcPopup no={popup} onClose={() => setPopup(false)} />}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`grid-cell${shown ? '' : ' is-nil'}`}
      title={shown ? String(shown) : undefined}
      disabled={disabled}
      // Opened on the press, not on letting go: closing the cell being left shrinks its row, the rows below move up, and
      // the release landed on the next ticket, so the remark went to the wrong one (the user, 18 Dec).
      onMouseDown={(e) => { if (e.button === 0) { e.preventDefault(); setEditing(true); } }}
      onClick={() => setEditing(true)}
      /*
       * Opened by intent, never by arriving.
       *
       * This opened on focus, to make tabbing across a row feel like a
       * spreadsheet. It does the opposite: committing a cell moves focus
       * to the next button, which opened that one, which opened the next
       * — four cells at a time left standing as live inputs, which is the
       * cost this whole arrangement exists to avoid. Tab now moves, and
       * Enter or a click opens, which is what a spreadsheet actually does.
       */
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); setEditing(true); }
      }}
    >
      {/* The text is clamped, not the button. Chrome refuses
          `display: -webkit-box` on a <button> — it computes to flow-root —
          so the line clamp on the button itself never did anything, the
          content ran to whatever height it liked, and the row grew with
          it. A span takes the box. */}
      <span className="grid-cell-text">
        {shown && tones?.[shown]
          ? <span className={`tone tone-${tones[shown]}`}>{shown}</span>
          : (shown || '—')}
      </span>
    </button>
  );
}

/**
 * Everything the meeting records against a ticket — all twenty-three fields.
 *
 * Two of them used to sit in the grid as live inputs. That put a dropdown and a
 * free-text box on every one of nine hundred rows, which is a lot of controls to
 * scroll past to reach the ticket you want, and it pushed the columns that
 * identify the row off the side of the screen. The grid now identifies calls;
 * this form changes them.
 */
function EntryDialog({ ticket, note, types, canEdit, onCommit, onClose, subtitle, fields = MEETING_FIELDS }) {
  const ref = useRef(null);

  useEffect(() => {
    /*
     * Focus the dialog, never a field in it.
     *
     * It used to focus the first control, which is a date input — and on a phone
     * focusing one opens the native picker, so simply pressing More put today's
     * date into TRC given and the blur handler saved it. Three tickets were
     * stamped that way before anyone touched a field. Opening a form must not
     * fill it in.
     */
    ref.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    // The grid scrolls horizontally; letting the page move underneath a modal
    // makes it look like the dialog is sliding.
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Meeting entry for ticket ${ticket}`}
        ref={ref}
        tabIndex={-1}
      >
        <div className="modal-head">
          <div>
            <span className="eyebrow">Ticket {ticket}</span>
            <h2>Meeting entry</h2>
            {subtitle && <p className="caption">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none"
                 stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="modal-body">
          {/* Penalty type and current status lead, because they are the two the
              meeting fills on almost every ticket — 99% and 27% of the source
              sheet, against under 3% for everything below them. */}
          <div className="modal-grid">
            {fields.map((f) => (
              <label key={f.key} className="field">
                <span>{f.label}</span>
                {isComputed(f.key) ? (
                  <span className="field-computed">
                    {f.key === 'rl_status' && note?.rl_status_tones?.length ? <RlStatus tones={note.rl_status_tones} /> : (shownValue(f.key, computeField(f.key, note)) ?? '—')}
                    <em>worked out from the dates</em>
                  </span>
                ) : (
                  <Cell
                    value={note?.[f.key]}
                    kind={f.kind}
                    options={f.options ?? types} tones={f.tones}
                    disabled={!canEdit || f.locked}
                    onCommit={onCommit(f.key)}
                  />
                )}
              </label>
            ))}
          </div>

          {note?.legacy_values && (
            <p className="caption meeting-legacy">
              From the old sheet:{' '}
              {Object.entries(note.legacy_values).map(([k, v]) => `${k} = ${v}`).join(' · ')}
            </p>
          )}
        </div>

        <div className="modal-foot">
          <p className="caption">
            {canEdit ? 'Each field saves as you leave it.' : 'Read only.'}
          </p>
          <button type="button" className="modal-done" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Everything ever recorded against one ticket, newest first.
 *
 * The trigger has been writing this since the schema was created — column,
 * before, after, who, when — and nothing had ever shown it. A meeting that
 * carries money needs to be able to answer "who put that there, and when",
 * including when the answer is that somebody cleared a field.
 */
function LogDialog({ state, ticket, onClose }) {
  // Column keys are database names; the log reads the way this contract's form does.
  const labels = useMemo(() => Object.fromEntries(fieldsFor(state).map((f) => [f.key, f.label])), [state]);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    loadLog(state, ticket)
      .then((r) => { if (live) setRows(r); })
      .catch((e) => { if (live) { setError(e.message); setRows([]); } });
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      live = false;
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [state, ticket, onClose]);

  return (
    <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`History for ticket ${ticket}`}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">Ticket {ticket}</span>
            <h2>Entry history</h2>
            <p className="caption">
              Every change to this ticket&rsquo;s meeting entries, newest first.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none"
                 stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="modal-body">
          {error && <p className="upload-error">{error}</p>}
          {!rows && <div className="loader" aria-hidden="true" />}
          {rows && rows.length === 0 && (
            <p className="empty">Nothing has been entered against this ticket yet.</p>
          )}
          {rows && rows.length > 0 && (
            <ol className="log-list">
              {rows.map((r) => (
                <li key={r.id} className="log-entry">
                  {/* The name leads and the code follows it.
                      "E641" is a lookup, and the person who has to do the
                      lookup is whoever just asked who changed this. The
                      code stays because it is what people are addressed by
                      here and what a search box takes, and a name alone is
                      ambiguous the day there are two of them. */}
                  <div className="log-when">
                    <strong>{r.changed_by_name ?? r.changed_by_code ?? 'System'}</strong>
                    {r.changed_by_name && r.changed_by_code && (
                      <span className="log-who-code">{r.changed_by_code}</span>
                    )}
                    <span>{stamp(r.changed_at)}</span>
                  </div>
                  <div className="log-what">
                    <span className="log-field">{labels[r.column_name] ?? r.column_name}</span>
                    {/* Cleared and set are different events and must not both
                        render as an arrow into nothing. */}
                    {r.new_value == null ? (
                      <span className="log-change">
                        cleared <s>{shownValue(r.column_name, r.old_value)}</s>
                      </span>
                    ) : (
                      <span className="log-change">
                        {r.old_value != null && (
                          <><s>{shownValue(r.column_name, r.old_value)}</s> → </>
                        )}
                        <b>{shownValue(r.column_name, r.new_value)}</b>
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="modal-foot">
          <p className="caption">
            {rows ? `${rows.length} change${rows.length === 1 ? '' : 's'} recorded` : ' '}
          </p>
          <button type="button" className="modal-done" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}


/*
 * What the tracker is doing while you wait, and how far through it is.
 *
 * Three round trips of work, weighted by what each was measured to cost so
 * the bar moves at something like a steady rate rather than sitting at 35%
 * for most of the wait. Within a phase the fraction is real: every request
 * that lands moves it.
 *
 * The wording is what is happening, not what the code is called. "Loading
 * the meeting entries" is a thing somebody waiting can recognise; "fetching
 * meeting_note" is not.
 */
/*
 * The log column's width.
 *
 * It is the one column not in `columns` — it carries a button rather than a
 * value, so it has no filter, no sort and no entry field, and it is written
 * by hand at the end of both rows. That is exactly why it needs stating
 * here: the table is laid out at the sum of its columns, and a column left
 * out of that sum is a column with nothing left over for it. It rendered at
 * nought pixels wide, heading and button and all.
 */
const LOG_WIDTH = 96;

const LOAD_PHASES = [
  { key: 'prepare', label: 'Preparing the tracker', weight: 0.3 },
  { key: 'closed', label: 'Checking what has closed since the last export', weight: 0.1 },
  { key: 'entries', label: 'Loading the meeting entries', weight: 0.6 },
];

export default function MeetingTab({
  ds, rows, unresolvedRows = null, referenceDay, canEdit, onSelectRow,
}) {
  const { cols, dict } = ds;
  const state = ds.meta.id;
  const hasZone = dict.zone.length > 0;
  const grace = ds.meta.graceDays ?? 7;

  const [view, setView] = useState('tickets');
  const [notes, setNotes] = useState(null);
  // Bumped by every full load, so the view re-decides which rows it holds
  // when the data is replaced — and only then, not on each saved cell.
  const [epoch, setEpoch] = useState(0);
  /** null once loaded; `{ pct, label }` while the three phases run. */
  const [progress, setProgress] = useState({ pct: 0, label: LOAD_PHASES[0].label });
  const [types, setTypes] = useState([]);
  /**
   * The tracker, filling the screen.
   *
   * Asked for by the people who spend the meeting in it: thirty-one
   * columns inside a panel on a dashboard is a letterbox, and the width
   * is the whole point once the meeting's own fields are in the grid.
   */
  const [full, setFull] = useState(false);
  /** Column key -> the values kept. An absent or empty key filters nothing. */
  const [filters, setFilters] = useState({});
  /** Which column's list is open. One at a time. */
  const [openFilter, setOpenFilter] = useState(null);

  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);
  const [log, setLog] = useState(null);

  /*
   * Escape closes the innermost thing that is open.
   *
   * Every layer listens on the document, so without this a filter list
   * open inside full screen took both away with one press — the list you
   * meant to close, and the screen you were reading it on. Moved below
   * the dialogs it has to know about, because a dependency array naming
   * a const declared further down is read during render and throws.
   */
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // A list or a dialog is nearer the front; its own handler has it.
      if (openFilter || detail || log) return;
      // The ticket popup closes first; full screen stays.
      if (document.querySelector('.drawer')) return;
      setFull(false);
    };
    document.addEventListener('keydown', onKey);
    // Nothing should scroll behind it, the same way the entry form does it.
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [full, openFilter, detail, log]);
  const [sync, setSync] = useState(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(null); // { key, dir } — null keeps the export's order

  // The contract's meeting fields, and its columns: Uttar Pradesh's own, or
  // Kerala's, which Andhra shares.
  const care = CARE_IDS.includes(state);
  /*
   * Care 360's export columns. An upload from before every column was kept (27 Nov) has only the ones the dashboard
   * reads, so those are shown under the export's names until the next upload brings the rest.
   */
  const raw = useMemo(() => {
    if (!care) return null;
    if (ds.meta.raw) return ds.meta.raw;
    // Their Ticket Master's headings, in its order (the user, 27 Nov: "the header from the excel i shared").
    const byHeading = STATES.find((x) => x.id === state)?.byHeading ?? {};
    const have = CARE_EXPORT_HEADINGS.map((h) => {
      const f = byHeading[h];
      return [h, f && f !== 'ticket' && cols[f] && dict[f] ? f : null];
    });
    return {
      headings: have.map(([h]) => h),
      rows: Array.from({ length: ds.rows }, (_, i) => have.map(([, f]) => (f ? label(dict[f], cols[f][i], '') : ''))),
    };
  }, [care, ds, state, cols, dict]);
  const fields = useMemo(() => fieldsFor(state), [state]);
  const columns = useMemo(
    () => (care ? careColumns(raw) : state === 'up' ? upColumns() : exportColumns(hasZone)),
    [care, raw, state, hasZone],
  );

  /*
   * The columns somebody has chosen not to see. Per device and per contract,
   * like the widths below; the ticket is always shown.
   */
  const hiddenKey = `bemmp.tracker.hidden.${state}`;
  const [hidden, setHidden] = useState(() => {
    try {
      const stored = localStorage.getItem(hiddenKey);
      // Care 360's export has 35 columns: a few to start with, the rest under Columns (the user, 27 Nov).
      if (stored == null && care) {
        return new Set(columns.filter((c) => c.rawAt != null && !CARE_DEFAULT_SHOWN.includes(c.key)).map((c) => c.key));
      }
      const saved = JSON.parse(stored ?? '[]');
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  });
  const [picking, setPicking] = useState(false);
  const chooseColumns = useCallback((next) => {
    setHidden(next);
    try { localStorage.setItem(hiddenKey, JSON.stringify([...next])); } catch { /* this visit only */ }
  }, [hiddenKey]);
  const closePicker = useCallback(() => setPicking(false), []);
  /*
   * The order somebody has dragged the headings into (the user, 28 Nov). Per device and per contract, like the
   * columns hidden; the ticket stays first. A column the saved order does not know (new since) sits after the one it
   * follows by default. The Columns list and the Excel follow it.
   */
  const orderKey = `bemmp.tracker.order.${state}`;
  const [order, setOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(orderKey) ?? '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const saveOrder = useCallback((next) => {
    setOrder(next);
    try {
      if (next.length) localStorage.setItem(orderKey, JSON.stringify(next));
      else localStorage.removeItem(orderKey);
    } catch { /* this visit only */ }
  }, [orderKey]);
  const ordered = useMemo(() => {
    if (!order.length) return columns;
    const byKey = new Map(columns.map((c) => [c.key, c]));
    const out = order.filter((k) => byKey.has(k) && k !== 'ticket');
    columns.forEach((c, i) => {
      if (c.key === 'ticket' || out.includes(c.key)) return;
      const prev = columns[i - 1]?.key;
      out.splice(prev && prev !== 'ticket' ? out.indexOf(prev) + 1 : 0, 0, c.key);
    });
    return [...(byKey.has('ticket') ? [byKey.get('ticket')] : []), ...out.map((k) => byKey.get(k))];
  }, [columns, order]);
  const [dragKey, setDragKey] = useState(null);
  const [dropKey, setDropKey] = useState(null);
  const moveColumn = useCallback((from, to) => {
    if (!from || !to || from === to || to === 'ticket') return;
    const keys = ordered.map((c) => c.key).filter((k) => k !== 'ticket' && k !== from);
    const at = keys.indexOf(to);
    const fromAt = ordered.findIndex((c) => c.key === from);
    const toAt = ordered.findIndex((c) => c.key === to);
    // Dropped on a heading to its right: it goes after that heading; to its left: before it.
    keys.splice(fromAt < toAt ? at + 1 : at, 0, from);
    saveOrder(keys);
  }, [ordered, saveOrder]);
  const shown = useMemo(
    () => ordered.filter((c) => c.key === 'ticket' || !hidden.has(c.key)),
    [ordered, hidden],
  );

  /*
   * Column widths somebody has set for themselves.
   *
   * Per device and per contract, like the saved filter view: how wide
   * Facility should be depends on the screen it is being read on, and
   * Kerala's facility names are not Andhra's. Kept as plain pixels
   * because that is what the drag produces and what the style takes —
   * nothing is gained by storing a ratio and recomputing it.
   *
   * A column with no entry here falls back to the ceiling on its field
   * definition, so the defaults keep working and only what has actually
   * been dragged is remembered.
   */
  const widthKey = `bemmp.tracker.widths.${state}`;
  const [widths, setWidths] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(widthKey) ?? '{}');
      return saved && typeof saved === 'object' ? saved : {};
    } catch {
      // Private windows and blocked storage throw rather than return
      // null. Default widths are a fine answer; failing to draw is not.
      return {};
    }
  });

  /*
   * The width a column is laid out at.
   *
   * A dragged width wins; otherwise the column's own default. Every column
   * carries one, and that matters more than it looks: the layout is fixed,
   * which takes its widths from the first row — and with only the visible
   * rows built, "the first row" is whichever one you have scrolled to. A
   * column left to size itself would therefore change width as you scroll.
   */
  const widthStyle = useCallback((key, fallback) => {
    const w = widths[key] ?? fallback;
    return w ? { width: w, minWidth: w, maxWidth: w } : undefined;
  }, [widths]);

  /*
   * The table's own width: the sum of its columns.
   *
   * Stating it is what makes the fixed layout hold. Left to size itself the
   * table falls back to measuring content — a heading with a sort control
   * and a filter button will not shrink below the two of them side by side,
   * so several columns came out wider than asked and the widths stopped
   * being the widths. Given a number, every column is exactly what it says.
   */
  const tableWidth = useMemo(
    () => shown.reduce((n, c) => n + (widths[c.key] ?? c.w ?? 0), 0) + LOG_WIDTH,
    [shown, widths],
  );

  const remember = useCallback((next) => {
    setWidths(next);
    try { localStorage.setItem(widthKey, JSON.stringify(next)); } catch { /* see above */ }
  }, [widthKey]);

  /**
   * Drag one column edge.
   *
   * Pointer events rather than mouse: the same code then works for a
   * finger and a stylus, and setPointerCapture keeps the drag alive when
   * the cursor runs ahead of the header, which it will — the whole point
   * is to make a column wider than the space it currently has.
   */
  const startResize = (key, e) => {
    e.preventDefault();
    e.stopPropagation();
    const th = e.currentTarget.closest('th');
    const from = th.getBoundingClientRect().width;
    const x0 = e.clientX;
    const handle = e.currentTarget;
    handle.setPointerCapture?.(e.pointerId);

    // The last width the drag produced, so the write at the end does
    // not have to go looking for it in state.
    let settled = from;
    const move = (ev) => {
      // 70px is about as narrow as a heading can be and still be read.
      settled = Math.max(70, Math.round(from + (ev.clientX - x0)));
      setWidths((w) => (w[key] === settled ? w : { ...w, [key]: settled }));
    };
    const done = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
      document.body.classList.remove('is-resizing');
      // Written once at the end rather than on every pixel of the drag,
      // and from a plain value rather than inside a state updater —
      // StrictMode runs those twice, and a double write is a side effect
      // sitting where React expects a pure function.
      remember({ ...widths, [key]: settled });
    };
    document.body.classList.add('is-resizing');
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  };

  /** Double-click an edge to give that column its default back. */
  const resetWidth = (key) => {
    const next = { ...widths };
    delete next[key];
    remember(next);
  };



  /*
   * The row's display values, resolved once.
   *
   * Search and sort both need the text, and reading it off the typed arrays and
   * through the dictionaries on every keystroke would do that work hundreds of
   * times for a single word typed. `haystack` is pre-lowercased for the same
   * reason.
   */
  // Uttar Pradesh's text columns, as its export writes them — blank in any
  // artifact from before they existed (see `datasetFrom`).
  const upText = (f, row) => (cols[f] && dict[f] ? label(dict[f], cols[f][row], '') : '');
  const upColumnsOf = (row) => {
    const at = (f) => upText(f, row);
    // Each date and time as the page writes one, the day it filters by, and
    // the moment it sorts by (whenOf, data/meeting.js).
    const received = whenOf(at('receivedAt'));
    const responded = whenOf(at('respondedAt'));
    const attended = whenOf(at('attendedAt'));
    const completed = whenOf(at('completedAt'));
    return {
      division: at('division'),
      facilityType: label(dict.facilityType, cols.facilityType[row], ''),
      serialNo: at('serialNo'),
      department: label(dict.department, cols.department[row], ''),
      contactNo: at('contactNo'),
      receivedAt: received.shown,
      respondedAt: responded.shown,
      attendedAt: attended.shown,
      completedAt: completed.shown,
      receivedDay: received.day,
      respondedDay: responded.day,
      attendedDay: attended.day,
      completedDay: completed.day,
      receivedOrder: received.at,
      respondedOrder: responded.at,
      attendedOrder: attended.at,
      completedOrder: completed.at,
    };
  };
  const upSearchText = (row) => ['division', 'serialNo', 'contactNo'].map((f) => upText(f, row))
    .concat(label(dict.department, cols.department[row], '')).join(' ');

  // Care 360: each kept export column by its key, dates as the page writes them, and the export's own Ticket Status.
  const careOf = (row) => {
    const vals = raw?.rows?.[row];
    if (!vals) return { tmStatus: '', careText: '' };
    const out = {};
    for (const c of columns) {
      if (c.rawAt == null) continue;
      const v = String(vals[c.rawAt] ?? '').trim();
      if (c.date) {
        const w = careWhen(v);
        out[c.key] = w.shown; out[`${c.key}Day`] = w.day; out[`${c.key}At`] = w.at;
      } else out[c.key] = v;
    }
    const at = careStatusAt(raw);
    return { ...out, tmStatus: at < 0 ? '' : careStatusOf(vals[at]), careText: vals.join(' ') };
  };

  const records = useMemo(() => rows.map((row) => {
    const ticket = ticketLabel(ds, row);
    const zone = hasZone ? label(dict.zone, cols.zone[row]) : '';
    const district = label(dict.district, cols.district[row]);
    const facility = label(dict.facilityName, cols.facilityName[row]);
    const equipment = label(dict.equipment, cols.equipment[row]);
    const barcode = label(dict.barcode, cols.barcode[row], '');
    const manufacturer = label(dict.manufacturer, cols.manufacturer[row], '');
    const model = label(dict.model, cols.model[row], '');
    const status = label(dict.status, cols.status[row], '');
    const assigned = label(dict.engineer, cols.engineer[row], '');
    const remark = label(dict.parkedReason, cols.parkedReason[row], '');
    const logged = cols.loggedDay[row] ? formatDay(cols.loggedDay[row]) : '';
    // The column is absent from anything published before it existed, which
    // reads as an empty cell rather than an error — see `datasetFrom`.
    const installedDay = cols.installedDay ? cols.installedDay[row] : -1;
    const installed = installedDay > 0 ? formatDay(installedDay) : '';
    return {
      row,
      ticket,
      /*
       * Counted here, from the logged date, not taken from the export.
       *
       * It followed the export's own column AI so the grid could be tied
       * back to `KL Ticket Wise - Tracker.xlsx` line by line. That column
       * is computed by their system when the file is made, and it showed:
       * two calls logged on the same day carried different figures, a call
       * logged on the 4th read lower than one logged on the 5th, and
       * sorting by it did not follow the dates — because it is not one
       * rule applied once, it is whatever each row was worth whenever the
       * export was cut.
       *
       * The meeting is held today and asks how long each machine has been
       * down today, so the grid answers that: whole days from the logged
       * date to the day the data runs to. Same rule as the penalty count
       * in `isPenalty`, which this used to contradict on the same screen.
       *
       * The export's own figure has not gone: it is on the ticket drawer
       * and in the Excel file, which is where the reconciling happens.
       */
      age: cols.loggedDay[row] > 0 ? referenceDay - cols.loggedDay[row] : 0,
      /** What the state's export says, for tying back to their tracker. */
      exportAge: cols.downDays[row],
      zone,
      district,
      facility,
      equipment,
      rate: cols.dayRate[row],
      /* `(Down Days - grace) x rate`, floored, off the same count as the
         column above it — the two are read side by side and cannot come
         from different clocks. Floored because a ticket still inside its
         grace window owes nothing and the subtraction would go negative. */
      accrued: Math.max(
        0,
        (cols.loggedDay[row] > 0 ? referenceDay - cols.loggedDay[row] : 0) - grace,
      ) * cols.dayRate[row],
      barcode,
      manufacturer,
      model,
      logged,
      installed,
      status,
      assigned,
      remark,
      ...(state === 'up' ? upColumnsOf(row) : {}),
      ...(care ? careOf(row) : {}),
      // Everything somebody might have in front of them when they come
      // looking: a barcode off the machine, an engineer's name, a model.
      haystack: `${ticket} ${zone} ${district} ${facility} ${equipment} ${barcode} ${manufacturer} ${model} ${status} ${assigned} ${remark}${
        state === 'up' ? ` ${upSearchText(row)}` : ''}`.toLowerCase(),
    };
  }).map((r) => (care ? { ...r, haystack: `${r.haystack} ${r.careText.toLowerCase()}` } : r)),
  [ds, rows, cols, dict, referenceDay, hasZone, state, care, columns, raw]);

  /*
   * Uttar Pradesh's penalty needs each asset's per-day cost and priority —
   * the workbook's Per Day Cost sheet, in the database. Asked for once, for
   * the assets on screen. Kept out of `records`, which the load depends on:
   * the costs arriving must not start the whole load again.
   */
  const [costs, setCosts] = useState(null);
  useEffect(() => {
    if (state !== 'up' || !supabase) return undefined;
    let live = true;
    const assets = [...new Set(records.map((r) => r.barcode).filter(Boolean))];
    supabase.rpc('up_asset_costs', { p_assets: assets }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) {
        setError(`The per-day costs did not load, so penalties show as nought: ${e.message}`);
        setCosts(new Map());
        return;
      }
      setCosts(new Map((data ?? []).map((c) => [c.asset_no, { cost: Number(c.per_day_cost) || 0, prio: c.prio ?? '' }])));
    });
    return () => { live = false; };
  }, [state, records]);

  /** Uttar Pradesh's rows with their penalty as of today (shared/upPenalty.mjs); every other contract's as they are. */
  const priced = useMemo(() => {
    if (state !== 'up') return records;
    const today = todaySerial();
    return records.map((r) => {
      const known = costs?.get(r.barcode);
      const p = upPenalty({
        loggedDay: cols.loggedDay[r.row], completedDay: cols.resolvedDay[r.row], status: r.status,
        perDayCost: known?.cost ?? 0, prio: known?.prio ?? '',
      }, today);
      const round = (n) => Math.round(n * 100) / 100;
      return {
        ...r,
        bStartDay: p.startDay > 0 ? p.startDay : null,
        bStart: p.startDay > 0 ? formatDay(p.startDay) : '',
        bDownDays: p.downDays,
        aPenalty: round(p.aPenalty),
        bPenalty: round(p.bPenalty),
        totalPenalty: round(p.total),
        perDayPenalty: round(p.perDay),
        penaltyRange: known ? p.band : '',
        perDayCost: known ? round(p.perDayCost) : null,
        prio: known?.prio ?? '',
        prioRange: known ? p.prioRange : null,
      };
    });
  }, [state, records, costs, cols]);

  const load = useCallback(async () => {
    setError(null);

    /*
     * Progress across the phases, never backwards.
     *
     * Each phase reports how far through its own requests it is; this turns
     * that into one number by adding up the phases already finished. A bar
     * that goes back because a later phase turned out to have more requests
     * in it than an earlier one is worse than no bar.
     */
    const before = (key) => LOAD_PHASES
      .slice(0, LOAD_PHASES.findIndex((ph) => ph.key === key))
      .reduce((n, ph) => n + ph.weight, 0);

    /* The weights add to one, so the arithmetic cannot exceed a hundred.
       Clamped anyway: a bar that reads 105% is a bar nobody believes the
       rest of, and one wrong weight is all it would take. */
    const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));

    const phase = (key) => {
      const self = LOAD_PHASES.find((ph) => ph.key === key);
      const base = before(key);
      setProgress({ pct: clamp(base * 100), label: self.label });
      return (done, total) => setProgress({
        pct: clamp((base + self.weight * (total ? Math.min(done / total, 1) : 1)) * 100),
        label: self.label,
      });
    };

    try {
      const ids = records.map((t) => t.ticket);

      const step = phase('prepare');
      const [list] = await Promise.all([
        supabase.from('penalty_type').select('name').eq('archived', false).order('sort'),
        canEdit ? ensureRows(state, ids, step) : Promise.resolve(),
      ]);
      setTypes((list.data ?? []).map((r) => r.name));

      // Marking which calls are still open must never hide the entries: on 23 Nov it
      // ran past the 8 s limit for Kerala and every row showed blank (0080 fixed the
      // cause). The entries load anyway and the failure shows above the grid.
      let syncFailed = null;
      if (canEdit) {
        phase('closed');
        try { setSync(await reconcileOpen(state, ids)); } catch (e) { syncFailed = e; }
      }

      const loaded = await loadNotes(state, ids, phase('entries'));
      // Care 360: nothing entered yet → the Ticket Status their export carries (the user, 27 Nov).
      if (care) {
        for (const r of records) {
          const n = loaded.get(r.ticket);
          if (r.tmStatus && n?.ticket_status == null) loaded.set(r.ticket, { ...(n ?? {}), ticket_status: r.tmStatus, fromTm: true });
        }
      }
      // Each call's Revive Lab request and its dates, from the Revive Lab (0102; the user, 1 Dec). A failure leaves them blank.
      if (fieldsFor(state).some((f) => f.key === 'rl_code')) {
        try {
          const links = await loadRlLinks(state);
          for (const r of records) {
            const n = loaded.get(r.ticket);
            const rl = rlFor(links, r.ticket, n?.rl_code);
            if (rl) {
              const tones = [...new Map(rl.found.map((x) => rlStatusLook(x.status, x.closure))).entries()];
              const label = tones.map(([l]) => l).join(', ');
              loaded.set(r.ticket, { ...(n ?? {}), rl_code: n?.rl_code ?? rl.codes.join(', '), rl_given: rl.given, rl_back: rl.back, rl_status_label: label, rl_status_tones: tones });
            }
          }
        } catch { /* the tracker without them */ }
      }
      // PI / PR / PO from Procurement for the blanks (0106; the user, 3 Dec). A typed value wins; a failure leaves them blank.
      if (fieldsFor(state).some((f) => f.key === 'pi_no')) {
        try {
          const links = await loadProcLinks(state);
          for (const r of records) {
            const n = loaded.get(r.ticket);
            const fill = procFill(links, r.ticket, n);
            if (fill && Object.keys(fill).length) loaded.set(r.ticket, { ...(n ?? {}), ...fill });
          }
        } catch { /* the tracker without them */ }
      }
      setProgress({ pct: 100, label: 'Ready' });
      setNotes(loaded);
      if (syncFailed) setError(`Entries are shown, but marking closed calls failed: ${syncFailed.message}. Reload to try again.`);
      setEpoch((n) => n + 1);
    } catch (e) {
      setError(e.message);
      setNotes(new Map());
      setEpoch((n) => n + 1);
    }
  }, [state, records, canEdit, care]);

  useEffect(() => { load(); }, [load]);

  /*
   * Care 360's Excel upload (the user, 1 Dec: "like with sap no and any columns i can upload … make that button like
   * that"): a PMPT ID column and any of the tracker's columns, by the tracker's heading or the Pending Call - Master's
   * ("Pending From", "Resolution_Summary", "Remarks"). Only those columns change, a blank cell leaves the value as it
   * is, and only open calls. Read, then asked about with the counts, then written.
   */
  const statusInput = useRef(null);
  const [statusPlan, setStatusPlan] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);
  const readStatusFile = async (file) => {
    setStatusMsg(null); setStatusPlan(null);
    try {
      const grid = await readGrid(file);
      const loose = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const colOf = (h) => {
        if (h.startsWith('ticketstatus') || h === 'pendingfrom') return 'ticket_status';
        if (h.startsWith('resolutionsummary')) return 'current_status';
        if (h === 'remarks' || h === 'remark') return 'coordinator_remark';
        if (h.startsWith('revivelab') || h === 'rlticket' || h === 'rlno' || h === 'rlid') return 'rl_code';
        return CARE_FIELDS.find((f) => loose(f.label) === h)?.key ?? null;
      };
      let head = -1; let idAt = -1; let cols = [];
      for (let r = 0; r < Math.min(10, grid.length) && head < 0; r++) {
        const hs = grid[r].map(loose);
        const id = hs.findIndex((h) => h === 'pmptid' || h === 'mptid' || h === 'ticket' || h === 'ticketid');
        const found = [];
        hs.forEach((h, i) => { const k = i === id ? null : colOf(h); if (k && !found.some((c) => c.key === k)) found.push({ key: k, at: i }); });
        if (id >= 0 && found.length) { head = r; idAt = id; cols = found; }
      }
      if (head < 0) throw new Error('The file needs a PMPT ID column and at least one of the tracker\'s columns.');
      const kindOf = Object.fromEntries(CARE_FIELDS.map((f) => [f.key, f.kind]));
      const day = (v) => {
        const x = String(v ?? '').trim();
        if (/^\d+(\.\d+)?$/.test(x)) return new Date(Math.round((Number(x) - 25569) * 86400000)).toISOString().slice(0, 10);
        const m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/.exec(x);
        if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        return /^\d{4}-\d{2}-\d{2}/.test(x) ? x.slice(0, 10) : null;
      };
      const open = new Map(records.map((r) => [careTicketKey(r.ticket), r.ticket]));
      const changes = new Map(); const per = Object.fromEntries(cols.map((c) => [c.key, 0]));
      let notOpen = 0; const badStatus = new Set(); let badDate = 0;
      for (const row of grid.slice(head + 1)) {
        const id = careTicketKey(row[idAt]);
        if (!id) continue;
        const ticket = open.get(id);
        if (!ticket) { if (cols.some((c) => String(row[c.at] ?? '').trim())) notOpen++; continue; }
        const n = notes?.get(ticket);
        const set = {};
        for (const { key, at } of cols) {
          const rawv = String(row[at] ?? '').trim();
          if (!rawv) continue;
          let v = rawv;
          if (key === 'ticket_status') {
            v = careStatusOf(/^care\s*360$/i.test(rawv) ? 'Cyrix' : rawv);
            if (!v) { badStatus.add(rawv); continue; }
          } else if (key === 'rl_code') v = normRl(rawv);
          else if (kindOf[key] === 'date') { v = day(rawv); if (!v) { badDate++; continue; } }
          const was = key === 'ticket_status' && n?.fromTm ? null : n?.[key];
          if (String(was ?? '') !== String(v)) { set[key] = v; per[key] += 1; }
        }
        if (Object.keys(set).length) changes.set(ticket, set);
      }
      setStatusPlan({ name: file.name, changes, cols: cols.map((c) => c.key), per, notOpen, badStatus: [...badStatus], badDate });
    } catch (e) {
      setStatusMsg({ bad: true, text: e.message });
    }
  };
  const applyStatusPlan = async () => {
    // Rows with the same columns go together, so a column not in a row is never written as blank.
    const groups = new Map();
    for (const [ticket, set] of statusPlan.changes) {
      const sig = Object.keys(set).sort().join(',');
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig).push({ state, ticket, ...set });
    }
    setStatusPlan((p) => ({ ...p, busy: true }));
    try {
      for (const list of groups.values()) {
        for (let i = 0; i < list.length; i += 500) {
          const { error: e } = await supabase.from('meeting_note').upsert(list.slice(i, i + 500), { onConflict: 'state,ticket' });
          if (e) throw e;
        }
      }
      const n = statusPlan.changes.size;
      setStatusPlan(null);
      setStatusMsg({ text: `${n.toLocaleString()} ${n === 1 ? 'call' : 'calls'} updated` });
      window.dispatchEvent(new Event('care-status-changed'));
      await load();
    } catch (e) {
      setStatusPlan((p) => ({ ...p, busy: false }));
      setStatusMsg({ bad: true, text: e.message });
    }
  };

  const commit = useCallback((ticket, key) => async (value) => {
    const updated = await saveField(state, ticket, key, value);
    // Keep what was added on load and is not in the saved row — the Revive Lab request, its dates and status, Care 360's
    // export status — so typing in a column no longer blanks the RL ticket (the user, 3 Dec).
    setNotes((prev) => {
      const was = prev.get(ticket) ?? {};
      const keep = {};
      for (const k of ['rl_given', 'rl_back', 'rl_status_label', 'rl_status_tones', 'fromTm']) if (was[k] !== undefined) keep[k] = was[k];
       // What Procurement filled stays on screen when another column is saved.
       for (const k of PROC_KEYS) if (k !== key && updated?.[k] == null && was[k] != null) keep[k] = was[k];
      if (updated?.rl_code == null && was.rl_code != null && key !== 'rl_code') keep.rl_code = was.rl_code;
      if (updated?.ticket_status == null && was.ticket_status != null && key !== 'ticket_status') keep.ticket_status = was.ticket_status;
      return new Map(prev).set(ticket, { ...updated, ...keep });
    });
    if (key === 'ticket_status') window.dispatchEvent(new Event('care-status-changed'));
  }, [state]);

  /*
   * Search then sort, both over the same list.
   *
   * The search covers what is said out loud in the meeting — a ticket number, a
   * hospital, a piece of equipment — and every word has to match, so "kannur
   * dialysis" narrows rather than widening the way a single-substring match on
   * the whole phrase would.
   */
  /*
   * The meeting's own answers, joined onto each row.
   *
   * Deliberately not folded into `records`: load() depends on records, so
   * records depending on notes would make load a new function every time
   * a field saved — a refetch loop rather than a join.
   *
   * It buys two things. Sorting on any of the twenty-three, because the
   * sort reads the value off the row; and finding a ticket by its PO
   * number, which is the thing people actually have in front of them
   * when they come looking.
   */
  const joined = useMemo(() => {
    /*
     * Null until the first load returns, and this runs before it.
     *
     * It has to: hooks cannot sit below the `if (!notes)` return further
     * down, which the note beside the summary memo already says. So the
     * guard belongs here rather than in where the hook is placed —
     * `notes.size` on the first render took the whole dashboard down to
     * a white page, because a throw in a memo is a throw in render and
     * there is no error boundary above it.
     */
    if (!notes || notes.size === 0) return priced;
    return priced.map((r) => {
      const n = notes.get(r.ticket);
      if (!n) return r;
      const extra = {};
      let text = '';
      for (const f of fields) {
        const v = isComputed(f.key) ? computeField(f.key, n) : n[f.key];
        extra[f.key] = v ?? '';
        if (v != null && v !== '') text += ` ${String(v).toLowerCase()}`;
      }
      return { ...r, ...extra, haystack: r.haystack + text };
    });
  }, [priced, notes, fields]);

  /*
   * What is actually in each filterable column, and how often.
   *
   * Off `records` rather than off the filtered list on purpose: a value
   * that disappears from its own filter the moment you pick it is a
   * list you cannot correct without starting again.
   */
  /*
   * What the search alone leaves, before any column filter.
   *
   * Shared on purpose: the rows below are this narrowed further by the
   * filters, and each filter's own list is this narrowed by every filter
   * EXCEPT its own. Computing it once is also the difference between one
   * pass over nine hundred rows and thirty-one of them.
   */
  const searched = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return terms.length
      ? joined.filter((r) => terms.every((t) => r.haystack.includes(t)))
      : joined;
  }, [joined, query]);

  /*
   * A column with no entry here is not filtered. A column with an empty
   * list is filtered to nothing.
   *
   * Those used to be the same value, which is why there was no way to
   * unselect all: emptying the list read as "no filter" and put every row
   * back. Isolating one district out of fourteen therefore meant unticking
   * thirteen, one at a time.
   *
   * `Array.isArray` rather than a length test, so the empty list survives
   * into applyFilters — where `[].includes(x)` is false for every x, which
   * is exactly what filtering to nothing means.
   *
   * Keyed by what each column filters on (filterField) rather than by the
   * column: a date and time is ticked by the day it falls on.
   */
  const activeFilters = useMemo(() => {
    const fieldOf = new Map(columns.map((c) => [c.key, filterField(c)]));
    return Object.entries(filters)
      .filter(([, v]) => Array.isArray(v))
      .map(([key, v]) => [fieldOf.get(key) ?? key, v]);
  }, [filters, columns]);

  /*
   * Each column's list, narrowed by the other columns.
   *
   * Filtering to a district and then opening Facility should offer the
   * facilities in that district, not all four hundred in the state —
   * otherwise the second filter is a list of options that mostly return
   * nothing.
   *
   * Every filter EXCEPT this column's own, which is the part that is
   * easy to get wrong: narrowing a list by its own filter leaves it
   * showing only what is already ticked, and there is then no way to add
   * a second district or to see what you have excluded.
   */
  const choices = useMemo(
    () => buildChoices(searched, columns, activeFilters),
    [searched, columns, activeFilters],
  );

  /*
   * How many rows to draw, and where.
   *
   * The tracker holds every call without a resolved date — about eight
   * thousand three hundred on Kerala — and thirty-eight columns across
   * all of them is a quarter of a million cells and half a million DOM
   * nodes. Measured: sixteen and a half seconds before the first row
   * appeared, which is not a grid, it is a wait.
   *
   * So only what is on screen is built, with a band above and below so
   * scrolling has somewhere to go before the next batch is needed, and
   * two spacer rows standing in for the height of everything else. The
   * scrollbar is the true size of the backlog; the DOM is a window onto
   * it.
   *
   * Fixed row height is what makes the arithmetic possible, and is why
   * the table lays out fixed with a width on every column: with an
   * automatic layout the widths would be computed from whichever forty
   * rows happened to be in view and would jump as you scrolled.
   */
  /*
   * One row, one height.
   *
   * Two lines of a status at this size, plus the padding around them. It
   * was 38, which is one line — but the clamp meant to hold it there was
   * on a button and silently did nothing, so a long current-status ran to
   * sixty-nine pixels and the arithmetic below, which assumes every row is
   * ROW_H, drifted further from the truth the further you scrolled.
   *
   * Fewer rows on screen than 38 gave. That is the trade for being able to
   * read the column the meeting spends its time in; the whole value is on
   * the cell's title, and in the entry form, either way.
   */
  const ROW_H = 52;
  const OVERSCAN = 12;
  /*
   * A callback ref, not a useRef with an empty dependency list.
   *
   * The scroll box does not exist on the first render — the component
   * shows a loader until the notes arrive — so an effect that looks once
   * at mount finds null, attaches nothing, and never looks again. The
   * scrollbar then worked and the window never moved: the same forty
   * rows at the top, the middle and the bottom.
   *
   * A callback ref runs when the node appears and again when it goes, so
   * the listener follows the element rather than the mount.
   */
  /*
   * Swipe-to-go-back, off while the pointer is over the grid.
   *
   * overscroll-behavior on the grid itself is not enough, and that is the
   * part worth writing down: `contain` stops a scroll chaining to the
   * element's ancestors, but the browser's back gesture is triggered at
   * the viewport, not by the chain. A nested scroller that has run out of
   * room hands the gesture straight to the browser regardless, and the
   * only place the rule is read for that is the root element.
   *
   * So it is set on the root, and only while somebody is actually in the
   * grid — 38 columns read by scrolling sideways is where the gesture
   * fires, and taking Back away from the whole app to fix one panel is a
   * bigger change than the problem.
   */
  const holdBack = useCallback((on) => {
    document.documentElement.classList.toggle('no-swipe-back', on);
  }, []);

  // Whatever happens to the component — a tab change, full screen, an
  // error boundary — the page must not be left unable to go back.
  useEffect(() => () => holdBack(false), [holdBack]);

  const [box, setBox] = useState(null);
  const scrollBox = useCallback((el) => setBox(el), []);
  const [scrollTop, setScrollTop] = useState(0);
  const [boxH, setBoxH] = useState(600);

  useEffect(() => {
    if (!box) return undefined;
    const onScroll = () => setScrollTop(box.scrollTop);
    box.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => setBoxH(box.clientHeight || 600));
    ro.observe(box);
    setBoxH(box.clientHeight || 600);
    setScrollTop(box.scrollTop);
    return () => { box.removeEventListener('scroll', onScroll); ro.disconnect(); };
  }, [box]);

  const arranged = useMemo(() => {
    let list = searched;

    if (activeFilters.length) {
      list = applyFilters(list, activeFilters);
    }

    if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1;
      const col = columns.find((c) => c.key === sort.key);
      const byDate = col && isDateColumn(col);
      list = [...list].sort((a, b) => {
        // A number, or a column that sorts by one (a date written as text,
        // by its moment). Nothing known sits at the bottom either way round:
        // an asset with no per-day cost is not the cheapest one.
        if (col?.sortBy || col?.type === 'num') {
          const x = a[col.sortBy ?? sort.key];
          const y = b[col.sortBy ?? sort.key];
          const nx = x === null || x === undefined;
          const ny = y === null || y === undefined;
          if (nx && ny) return 0;
          if (nx) return 1;
          if (ny) return -1;
          return (x - y) * dir;
        }
        if (byDate) {
          const x = dateOrder(a[sort.key]);
          const y = dateOrder(b[sort.key]);
          // A cell with no date sits at the bottom either way round. It is
          // the absence of one, not a date before all the others.
          if (x === null && y === null) return 0;
          if (x === null) return 1;
          if (y === null) return -1;
          return (x - y) * dir;
        }
        return String(a[sort.key]).localeCompare(String(b[sort.key])) * dir;
      });
    }
    return list;
  }, [searched, sort, columns, activeFilters]);

  /*
   * Which rows are on screen, decided when the view is applied rather than
   * every time a cell saves.
   *
   * `arranged` is the live answer to "what matches, in what order", and it
   * changes the moment a field saves. Showing it directly meant a row
   * filtered to blank PO numbers disappeared as soon as its PO number was
   * typed — before the PO date beside it could be — and a row sorted by a
   * column moved away while it was being filled in.
   *
   * This is how a spreadsheet behaves: the filter and the sort hold until
   * you reapply them. Changing a filter, the search or the sort, or
   * reloading the data, takes a fresh answer from `arranged`; saving a
   * cell does not. The held rows still show their new values, because
   * holdRows reads them back from the current data.
   *
   * Adjusted during render rather than in an effect, so the grid never
   * paints one frame of the stale membership after a filter change.
   */
  const viewKey = JSON.stringify([activeFilters, sort, query, epoch]);
  const [held, setHeld] = useState({ viewKey: null, keys: [] });
  if (notes && held.viewKey !== viewKey) {
    setHeld({ viewKey, keys: arranged.map((r) => r.ticket) });
  }
  const visible = useMemo(
    () => (notes && held.viewKey === viewKey ? holdRows(held.keys, joined) : arranged),
    [notes, held, viewKey, joined, arranged],
  );

  /*
   * The slice of rows actually built.
   *
   * Clamped to what exists, so a filter that shrinks the list while it
   * is scrolled down cannot leave the window past the end showing
   * nothing on a table that plainly has rows in it.
   */
  /*
   * Rows of their own height (the user, 1 Dec: Care 360's Resolution Summary wrapped in full, "each row height may be
   * different"). Each drawn row is measured; one not yet drawn counts as ROW_H. The spacers are the sums above and
   * below the window, so the scrollbar stays true as rows are met.
   */
  const heights = useRef(new Map());
  const [heightTick, setHeightTick] = useState(0);
  const tickQueued = useRef(false);
  const measureRow = useCallback((ticket) => (el) => {
    if (!el) return;
    const h = el.offsetHeight;
    if (h && Math.abs((heights.current.get(ticket) ?? 0) - h) > 1) {
      heights.current.set(ticket, h);
      if (!tickQueued.current) { tickQueued.current = true; requestAnimationFrame(() => { tickQueued.current = false; setHeightTick((n) => n + 1); }); }
    }
  }, []);
  const tops = useMemo(() => {
    // A row not yet drawn counts as the average of those that have been, so a jump lands near where it should.
    let sum = 0; for (const h of heights.current.values()) sum += h;
    const guess = heights.current.size ? sum / heights.current.size : ROW_H;
    const a = new Float64Array(visible.length + 1);
    for (let i = 0; i < visible.length; i += 1) a[i + 1] = a[i] + (heights.current.get(visible[i].ticket) ?? guess);
    return a;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, heightTick]);
  const rowAt = (y) => { let lo = 0; let hi = visible.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tops[m + 1] <= y) lo = m + 1; else hi = m; } return lo; };
  const first = Math.max(0, rowAt(scrollTop) - OVERSCAN);
  const start = Math.min(first, Math.max(0, visible.length - 1));
  const end = Math.min(visible.length, rowAt(scrollTop + boxH) + 1 + OVERSCAN);
  const window_ = visible.slice(start, end);
  const before = tops[start] ?? 0;
  const after = Math.max(0, (tops[visible.length] ?? 0) - (tops[end] ?? 0));

  /*
   * The tracker as a spreadsheet.
   *
   * Exports exactly what is on screen — after the search, in the current sort
   * order — because the button sits beside the search box and anything else
   * would be a surprise. Downloading 915 rows having just narrowed to 12 is not
   * what "download" means next to a filter.
   *
   * Every column the tracker shows, in the tracker's order, because the file
   * is built from the same list the grid is (`columns`, from exportColumns).
   * It used to keep a list of its own, which had drifted: barcode, make,
   * model, logged and installed dates, status, who it is assigned to and the
   * ticket remark were all on screen and none of them in the file. One list
   * cannot drift from itself.
   */
  const download = async () => {
    const sheetColumns = shown.flatMap((c) => {
      const col = { header: c.label, key: c.key, numeric: c.type === 'num' };
      /* Their column AI beside ours. The grid counts from the logged date;
         this is what the state's own export said, which is what the
         tracker workbook is built on. The one column the file carries that
         the grid does not. */
      return c.key === 'age' && !care
        ? [col, { header: 'Down Days (export)', key: 'exportAge', numeric: true }]
        : [col];
    });

    const rows = visible.map((r) => {
      const note = notes.get(r.ticket) ?? {};
      return {
        ...r,
        ...(care ? { ticket: careTicketId(ds, r.row) } : {}),
        // Dates as the page shows them. A date serial in a text column would be
        // a number nobody can read, and a real date cell needs a number format
        // this writer deliberately does not carry.
        ...Object.fromEntries(fields.map((f) => [
          f.key,
          isComputed(f.key) ? shownValue(f.key, computeField(f.key, note)) : shownValue(f.key, note[f.key]),
        ])),
      };
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const scope = query.trim() ? 'filtered' : 'all';
    saveBlob(
      await writeSheet({ sheetName: 'Ticket tracker', columns: sheetColumns, rows }),
      `ticket-tracker-${state}-${scope}-${stamp}.xlsx`,
    );
  };

  const toggleSort = (key) => setSort((s) => {
    if (s?.key !== key) return { key, dir: 'asc' };
    // asc → desc → off, so a column can be let go of without reloading.
    if (s.dir === 'asc') return { key, dir: 'desc' };
    return null;
  });

  /*
   * The Summary, computed only while it is on screen.
   *
   * It walks every *unresolved* row — open and parked both, because the
   * workbook's "Total Open Calls" column counts both — where the grid above
   * walks open ones only. Penalty types are read off `records`, which covers the
   * open rows, and that is enough: a penalty call is open by definition.
   *
   * Above the `!notes` return below, and it has to stay there. A hook after an
   * early return is called on some renders and not others, so the first paint
   * (notes still loading) runs one fewer than the next one and React tears the
   * whole tree down — a blank page, not a broken panel.
   */
  const summary = useMemo(() => {
    if (view !== 'summary' || !notes) return null;
    // Care 360: open calls by Ticket Status (with how long they have been open) and by state; no penalty
    // (the user, 27 Nov: "need good useful summary, ie need pending wise also").
    if (care) {
      const ORDER = ['Under Observation', 'Customer', 'Revive Lab', 'Cyrix', 'Purchase', 'RBER', 'OEM', 'Warranty', 'In Transit', 'Local Purchase / Service', 'Completed', 'Not set'];
      const AGES = [['0–2 days', 2], ['3–7 days', 7], ['8–15 days', 15], ['16–30 days', 30], ['Over 30 days', Infinity]];
      const blank = (name) => ({ name, open: 0, counts: {}, ages: AGES.map(() => 0), oldest: 0, days: 0 });
      const byState = new Map(); const byStatus = new Map(ORDER.map((k) => [k, blank(k)]));
      const total = blank('Total');
      for (const r of records) {
        const st = notes.get(r.ticket)?.ticket_status || 'Not set';
        const name = r.x_state || r.zone || '—';
        if (!byState.has(name)) byState.set(name, blank(name));
        const a = AGES.findIndex(([, max]) => r.age <= max);
        for (const g of [byState.get(name), byStatus.get(st) ?? byStatus.get('Not set'), total]) {
          g.open++; g.counts[st] = (g.counts[st] ?? 0) + 1; g.ages[a]++; g.days += r.age;
          if (r.age > g.oldest) g.oldest = r.age;
        }
      }
      return {
        care: true, order: ORDER, ages: AGES.map(([l]) => l), total,
        statuses: [...byStatus.values()],
        lines: [...byState.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)),
      };
    }
    const typeByRow = new Map();
    for (const r of records) {
      const name = notes.get(r.ticket)?.penalty_type;
      if (name) typeByRow.set(r.row, name);
    }
    return trackerSummary(
      ds, unresolvedRows ?? rows, (row) => typeByRow.get(row) ?? null, types,
      referenceDay,
    );
  }, [view, notes, records, ds, unresolvedRows, rows, types, referenceDay, care]);

  if (!notes) {
    return (
      <div className="panel tracker-loading">
        <h2>{care ? 'Ticket tracker' : 'Daily penalty meeting'}</h2>
        <p className="caption">
          {rows.length.toLocaleString()} calls, and what the meeting has recorded
          against each one.
        </p>
        {/* A real figure, from requests that have actually landed. A bar
            that moves on a timer says the same thing whether the network is
            working or not, which is the one moment it is being read. */}
        <div
          className="tracker-progress"
          role="progressbar"
          aria-valuenow={progress.pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={progress.label}
        >
          <div
            className="tracker-progress-fill"
            style={{
              width: `${progress.pct}%`,
              /* The gradient spans the track, not the fill — see the
                 stylesheet. At 25% the fill is a quarter as wide as the
                 track, so the gradient has to be four times the fill. */
              backgroundSize: `${progress.pct > 0 ? (10000 / progress.pct) : 100}% 100%`,
            }}
          />
        </div>
        <p className="tracker-progress-note">
          <span>{progress.label}</span>
          <span className="tracker-progress-pct">{progress.pct}%</span>
        </p>
      </div>
    );
  }

  const detailRecord = detail && records.find((r) => r.ticket === detail);

  return (
    <div className={`grid${full ? ' tracker-full' : ''}`} style={{ gap: 16 }}>
      {/* Raised while the column chooser is open: both panels animate in, so
          each is its own layer, and the grid's — later in the page — would
          otherwise paint over a panel that drops out of this one. */}
      <div className={`panel tracker-head${picking ? ' is-raised' : ''}`}>
        <div className="panel-head">
          <div>
            <h2>{care ? 'Ticket tracker' : 'Daily penalty meeting'}</h2>
            {/* Says "every date" out loud, because the filter bar above this may
                well read "This month" — and a count that disagrees with the
                filter summary next to it looks like a fault rather than a
                decision. The oldest calls are the point of the meeting.
                Uttar Pradesh has no filter bar to disagree with; what it needs
                said is that its penalty runs to today, as its workbook's does. */}
            {/* One short line for every contract (the user, 27 Nov: less space). */}
            <p className="caption">
              {rows.length.toLocaleString()} open calls · {formatDay(referenceDay)}
              {sync?.closed ? ` · ${sync.closed.toLocaleString()} closed since the last export` : ''}
            </p>
          </div>
          <div className="meeting-views">
            {/* Two readings of one backlog, so a segmented control rather than a
                tab of its own: the meeting works the list and checks the totals
                in the same sitting, and the sub-tabs above already carry the
                choice between the three buckets. Kerala's summary is its
                meeting's workbook, so Uttar Pradesh has the list alone — and a
                switch with one position is not a switch. */}
            {state !== 'up' && (
            <div className="segmented">
              {[['tickets', 'Tickets'], ['summary', 'Summary']].map(([id, text]) => (
                <button
                  key={id}
                  type="button"
                  aria-selected={view === id}
                  onClick={() => setView(id)}
                >
                  {text}
                </button>
              ))}
            </div>
            )}
            {!canEdit && <span className="drill-badge">read only</span>}
          </div>
        </div>
        {error && <p className="upload-error">{error}</p>}

        {view === 'tickets' && (
        <div className="meeting-tools">
          <div className="meeting-search">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                 strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" />
            </svg>
            <input
              type="search"
              value={query}
              placeholder={care ? 'Search ticket, state, hospital, equipment or barcode' : state === 'up'
                ? 'Search MptId, district, hospital, asset no, product or model'
                : `Search ticket, ${hasZone ? 'zone, ' : ''}district, facility or equipment`}
              aria-label="Search the open calls"
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button" className="field-clear" aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none"
                     stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>

          {/* Only when it says something the caption above does not. Unfiltered
              it repeated the "724 open calls" already stated a line higher, which
              is a number to check rather than a number to read. */}
          {visible.length !== records.length && (
            <span className="meeting-count">
              {visible.length.toLocaleString()} of {records.length.toLocaleString()}
            </span>
          )}

          {/* Said once, and only until it has been used — a permanent
              instruction on a screen people work in every day is furniture. */}

          {/* Beside the search, because what it downloads is what the search
              left on screen. */}
          <button
            type="button"
            className="meeting-export"
            onClick={download}
            title={query.trim()
              ? `Download these ${visible.length.toLocaleString()} calls as Excel`
              : `Download all ${visible.length.toLocaleString()} open calls as Excel`}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                 strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4v11M8 11l4 4 4-4" />
              <path d="M5 19h14" />
            </svg>
            Excel
          </button>

          {care && canEdit && (
            <span className="care-status-upload">
              <input
                ref={statusInput} type="file" accept=".xlsx" hidden
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readStatusFile(f); }}
              />
              <button type="button" className="meeting-export" onClick={() => statusInput.current?.click()} disabled={statusPlan?.busy}
                      title="An Excel of PMPT ID and the columns to change">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                     strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 16V5M8 9l4-4 4 4" /><path d="M5 19h14" />
                </svg>
                Upload
              </button>
              {statusPlan && (
                <span className="care-status-plan" role="status">
                  <span>
                    {statusPlan.changes.size.toLocaleString()} calls to update
                    {statusPlan.cols.map((k) => ` · ${CARE_LABEL[k] ?? k} ${statusPlan.per[k].toLocaleString()}`).join('')}
                    {statusPlan.notOpen ? ` · ${statusPlan.notOpen.toLocaleString()} not open` : ''}
                    {statusPlan.badStatus.length ? ` · status not known: ${statusPlan.badStatus.join(', ')}` : ''}
                    {statusPlan.badDate ? ` · ${statusPlan.badDate} dates not read` : ''}
                  </span>
                  {statusPlan.changes.size > 0 && (
                    <button type="button" className="care-status-ok" onClick={applyStatusPlan} disabled={statusPlan.busy}>
                      {statusPlan.busy ? 'Updating…' : 'Update'}
                    </button>
                  )}
                  <button type="button" className="care-status-cancel" onClick={() => setStatusPlan(null)} disabled={statusPlan.busy}>Cancel</button>
                </span>
              )}
              {statusMsg && <span className={`care-status-msg${statusMsg.bad ? ' is-bad' : ''}`}>{statusMsg.text}</span>}
            </span>
          )}

          {/* Which columns to see; remembered on this device, for this contract. */}
          <span className="column-picker-wrap">
            <button
              type="button"
              className={`meeting-columns${hidden.size ? ' is-on' : ''}`}
              onClick={() => setPicking((v) => !v)}
              aria-expanded={picking}
              title="Choose which columns to see"
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                   strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" />
              </svg>
              Columns{hidden.size ? ` · ${columns.length - hidden.size} of ${columns.length}` : ''}
            </button>
            {picking && (
              <ColumnPicker columns={ordered} hidden={hidden} onChange={chooseColumns} onClose={closePicker} reordered={order.length > 0} onResetOrder={() => saveOrder([])} />
            )}
          </span>

          <button
            type="button"
            className="meeting-full"
            onClick={() => setFull((v) => !v)}
            title={full
              ? 'Back to the dashboard (Esc)'
              : 'Fill the screen — easier to read across thirty-one columns'}
          >
            {full ? (
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                   strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                   strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6" />
              </svg>
            )}
            {full ? 'Exit full screen' : 'Full screen'}
          </button>

          {/* Says what it will undo, and is not there when there is
              nothing to undo. Filters join the same button rather than
              growing a second one beside it. */}
          {(query || sort || activeFilters.length > 0) && (
            <button
              type="button"
              className="filter-reset"
              onClick={() => { setQuery(''); setSort(null); setFilters({}); }}
            >
              Clear {[
                query ? 'search' : null,
                activeFilters.length ? 'filters' : null,
                sort ? 'sort' : null,
              ].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')}
            </button>
          )}
        </div>
        )}
      </div>

      {view === 'summary' && summary && !summary.care && (
        <TrackerSummary summary={summary} referenceDay={referenceDay} formatDay={formatDay} />
      )}
      {view === 'summary' && summary?.care && (() => {
        // A press on a status opens its tickets (the grid's own Ticket Status filter).
        const open = (k) => { setFilters({ ticket_status: [k === 'Not set' ? BLANK : k] }); setQuery(''); setView('tickets'); };
        const n = (v) => (v ? v.toLocaleString() : '');
        return (
          <>
            <div className="care-sum-cards">
              {summary.statuses.map((g) => (
                <button key={g.name} type="button" className={`care-sum-card tone-${CARE_TONES[g.name] ?? 'muted'}`} onClick={() => open(g.name)} disabled={!g.open}>
                  <span className="care-sum-num">{g.open.toLocaleString()}</span>
                  <span className="care-sum-name">{g.name}</span>
                </button>
              ))}
            </div>
            <div className="panel">
              <h3>By pending status</h3>
              <div className="table-scroll">
                <table className="summary-grid care-status-summary">
                  <thead>
                    <tr>
                      <th>Ticket status</th><th className="num">Open calls</th>
                      {summary.ages.map((l) => <th key={l} className="num">{l}</th>)}
                      <th className="num">Average days</th><th className="num">Oldest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...summary.statuses.filter((g) => g.open), summary.total].map((g) => (
                      <tr key={g.name} className={g === summary.total ? 'total' : undefined}>
                        <td>{g === summary.total ? g.name : <button type="button" className="linkish" onClick={() => open(g.name)}><span className={`care-dot-tone tone-${CARE_TONES[g.name] ?? 'muted'}`} aria-hidden="true" />{g.name}</button>}</td>
                        <td className="num">{g.open.toLocaleString()}</td>
                        {g.ages.map((v, k) => <td key={k} className="num">{n(v)}</td>)}
                        <td className="num">{g.open ? (g.days / g.open).toFixed(1) : ''}</td>
                        <td className="num">{g.open ? `${g.oldest} d` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="panel">
              <h3>By state</h3>
              <div className="table-scroll">
                <table className="summary-grid care-status-summary">
                  <thead>
                    <tr><th>State</th><th className="num">Open calls</th>{summary.order.map((k) => <th key={k} className="num"><span className={`care-dot-tone tone-${CARE_TONES[k] ?? 'muted'}`} aria-hidden="true" />{k}</th>)}<th className="num">Oldest</th></tr>
                  </thead>
                  <tbody>
                    {[...summary.lines, summary.total].map((g) => (
                      <tr key={g.name} className={g === summary.total ? 'total' : undefined}>
                        <td>{g.name}</td>
                        <td className="num">{g.open.toLocaleString()}</td>
                        {summary.order.map((k) => <td key={k} className="num">{n(g.counts[k])}</td>)}
                        <td className="num">{g.open ? `${g.oldest} d` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        );
      })()}

      {view === 'tickets' && (
      <div className="panel">
        <div
          className="table-scroll meeting-scroll"
          ref={scrollBox}
          onPointerEnter={() => holdBack(true)}
          onPointerLeave={() => holdBack(false)}
        >
          <table className={`meeting-table is-sortable${care ? ' is-care' : ''}`} style={{ width: tableWidth }}>
            <thead>
              <tr>
                {shown.map((c) => (
                  <th
                    key={c.key}
                    className={[
                      c.align === 'num' ? 'num' : null,
                      // The ticket heading rides with its column.
                      c.key === 'ticket' ? 'col-pin' : null,
                      // Entry columns take a fixed ceiling and wrap; without
                      // it the widest free-text column eats the table.
                      c.entry ? `entry entry-${c.entry.kind}` : null,
                      dragKey && dropKey === c.key && dragKey !== c.key ? 'is-drop' : null,
                      dragKey === c.key ? 'is-dragging' : null,
                    ].filter(Boolean).join(' ') || undefined}
                    onDragOver={(e) => { if (dragKey && c.key !== 'ticket') { e.preventDefault(); if (dropKey !== c.key) setDropKey(c.key); } }}
                    onDrop={(e) => { e.preventDefault(); moveColumn(dragKey, c.key); setDragKey(null); setDropKey(null); }}
                    style={widthStyle(c.key, c.w)}
                    aria-sort={sort?.key === c.key
                      ? (sort.dir === 'asc' ? 'ascending' : 'descending')
                      : 'none'}
                  >
                    <span className="th-inner">
                    <button
                      type="button"
                      className="th-sort"
                      onClick={() => toggleSort(c.key)}
                      // Drag a heading to move its column (the user, 28 Nov); the ticket stays first.
                      draggable={c.key !== 'ticket'}
                      onDragStart={(e) => { setDragKey(c.key); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', c.key); } catch { /* some browsers */ } }}
                      onDragEnd={() => { setDragKey(null); setDropKey(null); }}
                      title={c.key !== 'ticket' ? 'Drag to move this column' : undefined}
                    >
                      {c.label}
                      <SortMark active={sort?.key === c.key} dir={sort?.dir} />
                    </button>
                    {/* Beside the sort rather than inside it: sorting and
                        narrowing are different intentions, and one control
                        doing both is the one people press by mistake. */}
                    {choices[c.key] && (
                      <span className="th-filter-wrap">
                        <button
                          type="button"
                          className={`th-filter${Array.isArray(filters[c.key]) ? ' is-on' : ''}`}
                          onClick={() => setOpenFilter(openFilter === c.key ? null : c.key)}
                          aria-label={Array.isArray(filters[c.key])
                            ? `${c.label}: ${filters[c.key].length} selected`
                            : `Filter by ${c.label}`}
                          title={`Filter by ${c.label}`}
                        >
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none"
                               stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
                               strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 5h18l-7 8v6l-4 2v-8z" />
                          </svg>
                          {/* Shown at nought as well: a column filtered to
                              nothing is the one most worth marking, and an
                              unmarked funnel over an empty grid is a puzzle. */}
                          {Array.isArray(filters[c.key]) && (
                            <span className="th-filter-n">{filters[c.key].length}</span>
                          )}
                        </button>
                        {openFilter === c.key && (
                          <ColumnFilter
                            label={c.label}
                            isDate={isDateColumn(c)}
                            choices={choices[c.key]}
                            picked={filters[c.key] ?? null}
                            onChange={(next) => setFilters((f) => {
                              // null takes the filter off; an array — empty or
                              // not — is one.
                              if (next === null) {
                                const rest = { ...f };
                                delete rest[c.key];
                                return rest;
                              }
                              return { ...f, [c.key]: next };
                            })}
                            onClose={() => setOpenFilter(null)}
                          />
                        )}
                      </span>
                    )}
                    </span>
                    {/* The edge you drag. Its own element rather than a
                        border on the heading, because a two-pixel target
                        is one nobody hits — this is ten wide and sits
                        half over the gridline. */}
                    <span
                      className="th-resize"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Resize ${c.label}`}
                      onPointerDown={(e) => startResize(c.key, e)}
                      onDoubleClick={() => resetWidth(c.key)}
                      title="Drag to resize · double-click to reset"
                    />
                  </th>
                ))}
                <th className="th-log" style={{ width: LOG_WIDTH, minWidth: LOG_WIDTH, maxWidth: LOG_WIDTH }}>
                  {/* The same inner box as every sortable heading, so the
                      label sits on their line and at their inset. A bare
                      "Log" took the header row's zero padding and bottom
                      alignment, and landed flush against the column edge,
                      below its neighbours and in the table-wide capitals.
                      A span, not a button: there is nothing here to sort. */}
                  <span className="th-inner">
                    <span className="th-sort th-static">Log</span>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {/* The height of everything above the window. */}
              {before > 0 && <tr className="spacer" style={{ height: before }} />}
              {window_.map((r) => {
                const note = notes.get(r.ticket);
                return (
                  <tr key={r.ticket} ref={measureRow(r.ticket)}>
                    {/* One cell per heading, from the same list the headings
                        come from — the columns somebody chose to see, in
                        their order. A body row out of step with its heading
                        row does not leave a gap at the end, it slides every
                        column after the odd one under the wrong title. */}
                    {shown.map((c) => {
                      const v = r[c.key];
                      if (c.key === 'ticket') {
                        return (
                          // Pinned. With thirty-odd columns the one thing that
                          // must never scroll away is which row you are on.
                          <td key={c.key} className="col-pin">
                            <button type="button" className="linkish" onClick={() => onSelectRow(r.row)}>
                              {care ? careTicketId(ds, r.row) : r.ticket}
                            </button>
                            {/* The whole form, for when somebody is filling in one
                                ticket properly rather than scanning across. Not a
                                column of its own — an affordance on a cell that is
                                always on screen anyway. */}
                            <button
                              type="button"
                              className="row-form"
                              onClick={() => setDetail(r.ticket)}
                              aria-label={`${canEdit ? 'Update' : 'View'} the entry for ${r.ticket}`}
                              title={canEdit ? 'Open the full entry form' : 'View the full entry'}
                            >
                              <svg viewBox="0 0 24 24" width="13" height="13" fill="none"
                                   stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                                   strokeLinejoin="round" aria-hidden="true">
                                <path d="M4 20h4L19 9a2.8 2.8 0 10-4-4L4 16v4z" />
                              </svg>
                            </button>
                          </td>
                        );
                      }
                      if (c.entry) {
                        // What the meeting decided, in the grid rather than
                        // behind a click each. Text until pressed — see
                        // GridCell for why that matters at this row count.
                        const f = c.entry;
                        return (
                          <td
                            key={c.key}
                            className={`entry entry-${f.kind}${f.kind === 'number' ? ' num' : ''}`}
                            style={widthStyle(c.key, c.w)}
                          >
                            {/* Four of Kerala's are arithmetic on the dates
                                beside them, so there is nothing to type and no
                                way to type it. See COMPUTED in data/meeting.js. */}
                            {isComputed(f.key) ? (
                              <span className="cell-computed">
                                {f.key === 'rl_status' && note?.rl_status_tones?.length ? <RlStatus tones={note.rl_status_tones} /> : (shownValue(f.key, computeField(f.key, note)) ?? '—')}
                              </span>
                            ) : (
                              <GridCell
                                fieldKey={f.key}
                                value={note?.[f.key]}
                                kind={f.kind}
                                options={f.options ?? types} tones={f.tones}
                                disabled={!canEdit}
                                locked={f.locked}
                                onCommit={commit(r.ticket, f.key)}
                              />
                            )}
                          </td>
                        );
                      }
                      // Kerala's two money columns: bare rupees. Both say so
                      // in their heading, and a ₹ on nine hundred rows is nine
                      // hundred repetitions of a fact stated at the top.
                      if (c.key === 'rate' || c.key === 'accrued') {
                        return (
                          <td key={c.key} className="num">
                            {v > 0 ? v.toLocaleString('en-IN') : <span className="money-nil">—</span>}
                          </td>
                        );
                      }
                      // Uttar Pradesh's: to the paisa, as its workbook shows them.
                      if (c.money) {
                        return (
                          <td key={c.key} className="num">
                            {v ? paise(v) : <span className="money-nil">—</span>}
                          </td>
                        );
                      }
                      // The number alone — "Down Days" is in the heading, so a
                      // "d" on every row is the unit said eight thousand times.
                      if (c.type === 'num') {
                        return <td key={c.key} className="num">{v ?? <span className="money-nil">—</span>}</td>;
                      }
                      if (state !== 'up' && BARE.has(c.key)) return <td key={c.key}>{v}</td>;
                      return <td key={c.key}>{v || '—'}</td>;
                    })}
                    {/* One label on every row. Carrying the count and the last
                        editor here made the widest column in the grid out of the
                        least urgent thing in it — the trail matters when
                        somebody asks, and then a click is the right price. */}
                    <td className="log-cell">
                      <button
                        type="button"
                        className="row-more"
                        onClick={() => setLog(r.ticket)}
                      >
                        See log
                      </button>
                    </td>
                  </tr>
                );
              })}
              {after > 0 && <tr className="spacer" style={{ height: after }} />}
            </tbody>
          </table>

          {visible.length === 0 && (
            <p className="empty">No open call matches “{query}”.</p>
          )}
        </div>
      </div>
      )}

      {detail && (
        <EntryDialog
          ticket={detail}
          note={notes.get(detail)}
          types={types}
          canEdit={canEdit}
          subtitle={detailRecord
            ? `${detailRecord.facility} · ${detailRecord.equipment} · ${detailRecord.age}d open`
            : null}
          onCommit={(key) => commit(detail, key)}
          onClose={() => setDetail(null)}
          fields={fields}
        />
      )}

      {log && <LogDialog state={state} ticket={log} onClose={() => setLog(null)} />}
    </div>
  );
}

/**
 * The pair of arrows every sortable heading carries.
 *
 * It used to appear only on the column already sorted, on the argument that six
 * arrows say nothing — which was wrong in the way that matters: with no mark at
 * all, nobody could tell the headings were controls, so the sort went unused.
 * Both arrows faint means "this sorts"; one lit means "this is the sort, this
 * way". The unlit half stays visible so the lit one reads as a direction rather
 * than as decoration.
 */
function SortMark({ active, dir }) {
  return (
    <svg
      className={`sort-mark${active ? ' is-active' : ''}`}
      viewBox="0 0 8 13" width="8" height="13" aria-hidden="true"
    >
      <path className={active && dir === 'asc' ? 'is-on' : undefined} d="M4 0.5 7.2 4.6H0.8Z" />
      <path className={active && dir === 'desc' ? 'is-on' : undefined} d="M4 12.5 0.8 8.4H7.2Z" />
    </svg>
  );
}

/** The Revive Lab status, each in its colour as the Revive Lab history shows it (the user, 1 Dec). */
function RlStatus({ tones }) {
  return tones.map(([l, c], i) => <span key={l} style={{ color: c }}>{i ? ', ' : ''}{l}</span>);
}
