/*
 * Care 360 Report · Month wise (the user, 27 Nov: "apr to oct month wise, state wise ftfr uptime% resp tat etc").
 * Every month From → To, one line per state (or customer), each measure counted the way the two-month report counts
 * it: calls logged in the month, calls resolved (closed) in it whenever logged, Response TAT on calls started in it, Resolution TAT on calls ended in it, FTFR of the
 * calls raised in it, Uptime % over the month's days (to the export's last day for the month still running).
 */
import { careReport, contractOf } from './careReport.js';
import { withUptime } from './careUptime.js';

export const MONTH_MEASURES = [
  { key: 'calls', label: 'Calls logged', kind: 'int' },
  { key: 'sameCount', label: 'Logged & closed same month', short: 'Closed same month', kind: 'int' },
  { key: 'resolvedIn', label: 'Calls resolved', kind: 'int' },
  { key: 'responseA', label: 'Response TAT', kind: 'days' },
  { key: 'resolutionA', label: 'Resolution TAT · closed in month', short: 'Resolution TAT', kind: 'days' },
  { key: 'sameA', label: 'Logged & closed same month TAT', short: 'Same month TAT', kind: 'days' },
  { key: 'ftfrA', label: 'FTFR', kind: 'ftfr' },
  { key: 'uptimeA', label: 'Uptime %', kind: 'uptime' },
];

const loose = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** { months: [{key,label}], lines: [{name, state, by: {monthKey: line}}], total: {monthKey: line}, hasUptime } */
export function careMonthWise(ds, filters, assets, span, { jobType, by, status = null, contracts = null }) {
  if (!span?.length) return null;
  const lines = new Map();
  const total = {};
  let hasUptime = false;
  for (const m of span) {
    // Contract rows: AMC, CAMC … as the ticket (else the asset master) gives them.
    const groupOf = by === 'contract' && contracts ? (i) => contractOf(ds, contracts, i) : null;
    // An engineer has no assets of his own, so no uptime line for one.
    const base = careReport(ds, filters, { month: m, against: null, jobType, by, status, groupOf });
    const r = by === 'engineer' ? base : withUptime(ds, filters, assets, base, { month: m, against: null, by });
    hasUptime = hasUptime || Boolean(r.hasUptime);
    total[m.key] = r.total;
    const keyOf = (name, state) => (by === 'facility' ? `${loose(name)}|${loose(state)}` : loose(name));
    for (const l of r.lines) {
      const k = keyOf(l.name, l.state);
      if (!lines.has(k)) lines.set(k, { name: l.name, state: l.state, by: {} });
      lines.get(k).by[m.key] = l;
    }
    // No calls in the month still has an uptime (100% when nothing was down that month).
    for (const g of (by === 'engineer' ? [] : r.uptimeGroups ?? [])) {
      const k = keyOf(g.name, g.state);
      // Customers: only those with calls get a row; a state or contract always does.
      if (!lines.has(k)) {
        if (by === 'facility') continue;
        lines.set(k, { name: g.name, state: g.state, by: {} });
      }
      const line = lines.get(k);
      if (!line.by[m.key]) line.by[m.key] = { calls: 0, sameCount: 0, resolvedIn: 0, uptimeA: g.uptime };
    }
  }
  // A Total column over the months chosen (the user, 1 Dec: "in this add total also"). Counts add up month by month;
  // Response and Resolution TAT, FTFR and Uptime % are worked out over the whole From – To; Same month TAT is the
  // months' own, weighted by the calls closed in each.
  const months = span.map((m) => ({ key: m.key, label: m.label }));
  if (span.length > 1) {
    const whole = { key: 'total', label: 'Total', from: Math.min(...span.map((m) => m.from)), to: Math.max(...span.map((m) => m.to)) };
    const groupOf = by === 'contract' && contracts ? (i) => contractOf(ds, contracts, i) : null;
    const base = careReport(ds, filters, { month: whole, against: null, jobType, by, status, groupOf });
    const r = by === 'engineer' ? base : withUptime(ds, filters, assets, base, { month: whole, against: null, by });
    const keyOf = (name, state) => (by === 'facility' ? `${loose(name)}|${loose(state)}` : loose(name));
    const wholeOf = new Map(r.lines.map((l) => [keyOf(l.name, l.state), l]));
    for (const g of (by === 'engineer' ? [] : r.uptimeGroups ?? [])) {
      const k = keyOf(g.name, g.state);
      if (!wholeOf.has(k)) wholeOf.set(k, { uptimeA: g.uptime });
    }
    const sum = (by_, key) => span.reduce((n, m) => n + (by_[m.key]?.[key] ?? 0), 0);
    const sameTat = (by_) => {
      let n = 0; let t = 0;
      for (const m of span) { const x = by_[m.key]; if (x?.sameA != null && x.sameCount) { n += x.sameCount; t += x.sameA * x.sameCount; } }
      return n ? t / n : null;
    };
    const totalOf = (by_, w) => ({
      calls: sum(by_, 'calls'), sameCount: sum(by_, 'sameCount'), resolvedIn: sum(by_, 'resolvedIn'), sameA: sameTat(by_),
      responseA: w?.responseA ?? null, resolutionA: w?.resolutionA ?? null, ftfrA: w?.ftfrA ?? null, uptimeA: w?.uptimeA ?? null,
    });
    for (const [k, line] of lines) line.by.total = totalOf(line.by, wholeOf.get(k));
    total.total = totalOf(total, r.total);
    months.push({ key: 'total', label: 'Total', total: true });
  }
  const out = [...lines.values()];
  // States by name; customers by their calls over the months, most first.
  const calls = (l) => Object.entries(l.by).reduce((n, [k, x]) => (k === 'total' ? n : n + x.calls), 0);
  out.sort((x, y) => (by === 'facility' || by === 'engineer' ? calls(y) - calls(x) || x.name.localeCompare(y.name) : x.name.localeCompare(y.name)));
  return { months, lines: out, total, hasUptime };
}
