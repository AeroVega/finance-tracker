// @ts-check
/* Home's period read model: one source per month, summed into a month, a calendar
   year or lifetime. Pure functions over the canonical reader and the reviewed
   historical summaries; nothing here reads storage or the DOM.

   Each month has exactly one source. A historical month uses reconciled
   transaction detail when its review holds, otherwise the workbook or manual
   summary. A month with no historical summary uses known transaction subtotals,
   labelled partial. Gaps stay null and are never drawn or summed as zero, and
   currencies are never combined. */
import {fail} from './app-error.mjs';
import {automaticCategoryColor} from './category-catalog.mjs';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;
export const isMonthPeriod = value => typeof value === 'string' && MONTH.test(value);
export const isYearPeriod = value => typeof value === 'string' && YEAR.test(value);
const RANGE = /^(\d{4}-(?:0[1-9]|1[0-2]))\.\.(\d{4}-(?:0[1-9]|1[0-2]))$/;
/** A custom range of whole calendar months, 'YYYY-MM..YYYY-MM', first month first. */
export function parseRange(value) {
  const match = typeof value === 'string' ? RANGE.exec(value) : null;
  return match && match[1] <= match[2] ? {first:match[1], last:match[2]} : null;
}
export const isRangePeriod = value => parseRange(value) !== null;
export const rangePeriod = (first, last) => `${first}..${last}`;
/** '' is lifetime, 'YYYY' a calendar year, 'YYYY-MM' a calendar month, 'YYYY-MM..YYYY-MM' a custom range. */
export const periodKind = period => period === '' ? 'lifetime' : isYearPeriod(period) ? 'year' : isRangePeriod(period) ? 'range' : 'month';

export const SOURCES = Object.freeze({
  reconciled:'Reconciled transaction detail',
  checked:'Checked against bank balances',
  workbook:'Workbook-reported summary',
  manual:'Manually recorded summary',
  partial:'Known transactions · possibly incomplete',
  none:'No eligible transaction data',
  incomparable:'Different currency or coverage'
});
// Short, honest labels for each month's evidence. The full source stays in the
// accessible name and the readout.
const SOURCE_TAGS = {[SOURCES.reconciled]:'Reconciled', [SOURCES.checked]:'Checked', [SOURCES.workbook]:'Reported', [SOURCES.manual]:'Manual',
  [SOURCES.partial]:'Partial', [SOURCES.none]:'No data', [SOURCES.incomparable]:'Not comparable'};
export const sourceTag = source => SOURCE_TAGS[source] ?? 'Unknown';
/** Merge keys for the two kinds of spending that have no category. */
export const NO_CATEGORY = '\u0000none';
export const NOT_BROKEN_DOWN = '\u0000unsplit';

// Exact decimal arithmetic. Amounts never pass through binary floating point.
function scaled(value) {
  if (typeof value !== 'string') fail('invalid-amount');
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) fail('invalid-amount');
  return {n:BigInt(match[1] + match[2] + (match[3] ?? '')), s:(match[3] ?? '').length};
}
export function addExact(a, b) {
  const x = scaled(a), y = scaled(b), s = Math.max(x.s, y.s);
  const n = x.n * 10n ** BigInt(s - x.s) + y.n * 10n ** BigInt(s - y.s);
  const digits = (n < 0n ? -n : n).toString().padStart(s + 1, '0');
  return (n < 0n ? '-' : '') + (s ? digits.slice(0, -s) + '.' + digits.slice(-s) : digits);
}
export const negateExact = value => { scaled(value); return value.startsWith('-') ? value.slice(1) : value === '0' ? value : '-' + value; };
export const subtractExact = (a, b) => addExact(a, negateExact(b));
export const signOf = value => { const {n} = scaled(value); return n < 0n ? -1 : n > 0n ? 1 : 0; };
const sumNullable = (total, value) => value === null || value === undefined ? total : total === null ? value : addExact(total, value);
/** Share of a positive whole in tenths of a percent, for display only. */
export function shareOf(part, whole) {
  const p = scaled(part), w = scaled(whole), s = Math.max(p.s, w.s);
  const pn = p.n * 10n ** BigInt(s - p.s), wn = w.n * 10n ** BigInt(s - w.s);
  return wn > 0n && pn > 0n ? Number(pn * 1000n / wn) / 10 : 0;
}

/**
 * Savings rate, (income − spending) ÷ income, in tenths of a percent rounded half
 * away from zero. Negative when spending exceeds income. Not applicable when income
 * is zero or negative, and unavailable when either total is missing (Q12).
 */
export function savingsRate(income, spending) {
  if (income === null || income === undefined || spending === null || spending === undefined) return {state:'unavailable', tenths:null};
  if (signOf(income) <= 0) return {state:'not-applicable', tenths:null};
  const p = scaled(subtractExact(income, spending)), w = scaled(income), s = Math.max(p.s, w.s);
  const twice = p.n * 10n ** BigInt(s - p.s) * 2000n / (w.n * 10n ** BigInt(s - w.s));
  return {state:'rate', tenths:Number(twice >= 0n ? (twice + 1n) / 2n : -((-twice + 1n) / 2n))};
}
export const rateLabel = tenths => `${tenths < 0 ? '−' : ''}${(Math.abs(tenths) / 10).toFixed(1)}%`;

const monthIndex = month => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthAt = index => {
  if (!Number.isSafeInteger(index) || index < 0) fail('invalid-input');
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
};
export function monthRange(first, last) {
  if (!isMonthPeriod(first) || !isMonthPeriod(last) || first > last) return [];
  return Array.from({length:monthIndex(last) - monthIndex(first) + 1}, (_, i) => monthAt(monthIndex(first) + i));
}
export const shiftMonth = (month, by) => monthAt(monthIndex(month) + by);
/** The local calendar month, so a late-evening open is never the next UTC month. */
export function currentMonth(now = new Date()) {
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
/** The local calendar date, YYYY-MM-DD. */
export const currentDate = (now = new Date()) => `${currentMonth(now)}-${String(now.getDate()).padStart(2, '0')}`;

function historyScope(row) {
  const {scope, provenance = {}} = row.record;
  // Unknown scope establishes no comparability across months. Aggregate rows
  // are comparable only within the same source and mapping.
  if (scope?.kind === 'accounts') return JSON.stringify(['accounts', [...scope.accountIds].sort()]);
  if (row.source === 'manual') return JSON.stringify(['manual', row.month]);
  if (scope?.kind === 'aggregate') return JSON.stringify(['aggregate', provenance.sourceId ?? null,
    provenance.workbook, provenance.worksheet, provenance.mapping]);
  return JSON.stringify(['unknown', row.month]);
}
function historyCurrency(row) {
  const {incomeTotal, expenseTotal} = row.record.summary;
  return incomeTotal.currency === expenseTotal.currency ? incomeTotal.currency : null;
}

/** Resolve which evidence applies to this account scope. Months are filled later. */
export function evidenceBasis({history, view, checkedMonth = null}) {
  const {accountId} = view.scope;
  const selected = view.accounts.find(account => account.accountId === accountId);
  const belongs = row => !accountId || (row.record.scope?.kind === 'accounts' &&
    row.record.scope.accountIds.length === 1 && row.record.scope.accountIds[0] === accountId);
  // A month an import replaced uses imported activity, like a month after the history.
  const matching = history.filter(row => !row.supersededBy?.length && belongs(row));
  const anchor = matching.at(-1);
  const accountName = selected?.displayName ?? 'All accounts';
  if (anchor) {
    const currency = historyCurrency(anchor);
    if (!currency) return {currency:null, context:'The latest historical summary uses different currencies for income and expenses. A comparison is unavailable.'};
    const scope = anchor.record.scope;
    const names = scope?.kind === 'accounts'
      ? scope.accountIds.map(id => view.accounts.find(account => account.accountId === id)?.displayName ?? 'Unmatched account').join(', ')
      : scope?.kind === 'aggregate' ? 'Workbook history and imported activity' : 'Workbook scope unknown';
    return {currency, accountId, history:new Map(matching.map(row => [row.month, row])), anchorScope:historyScope(anchor),
      firstMonth:matching[0].month, checkedMonth, context:`${currency} · ${names}. One source per month. Months after the history use imported activity, labelled Checked when bank balances confirm it and Partial otherwise.`};
  }
  const currencies = [...new Set((selected ? [selected] : view.accounts).map(account => account.currency))];
  if (currencies.length > 1) return {currency:null, context:'Choose one account to compare months. Different currencies are not combined.'};
  if (!currencies[0]) return {currency:null, context:'No dated monthly evidence for this account selection. Missing values are not zero.'};
  return {currency:currencies[0], accountId, history:new Map(), anchorScope:null, firstMonth:null, checkedMonth,
    context:`${currencies[0]} · ${accountName}. Imported transactions, labelled Checked when bank balances confirm them and Partial otherwise. A gap means no data, not zero.`};
}

function transactionCategories(reader, month, basis, spending) {
  const items = reader.spendingByCategory({month, currency:basis.currency, accountId:basis.accountId})
    .map(item => item.categoryId ? {key:reader.catalog.label(item.categoryId).toLowerCase(), label:reader.catalog.label(item.categoryId), categoryId:item.categoryId, spending:item.spending, count:item.count}
      : {key:NO_CATEGORY, label:'No category', categoryId:'', spending:item.spending, count:item.count});
  // A reconciled history scope can differ from this account scope. Unless the
  // categories account for exactly the month's spending, show it unsplit.
  const total = items.reduce((sum, item) => addExact(sum, item.spending), '0');
  return signOf(subtractExact(total, spending)) === 0 ? items
    : signOf(spending) ? [{key:NOT_BROKEN_DOWN, label:'Not broken down', spending, count:null}] : [];
}
function workbookCategories(record, currency) {
  const spending = record.summary.expenseTotal.amount;
  const items = (record.breakdowns?.expenseCategories?.items ?? [])
    .filter(item => item?.amount?.currency === currency && typeof item.label === 'string' && item.label.trim() && signOf(item.amount.amount))
    .map(item => ({key:item.label.trim().toLowerCase(), label:item.label.trim(), spending:item.amount.amount, count:null}));
  const rest = subtractExact(spending, items.reduce((sum, item) => addExact(sum, item.spending), '0'));
  if (signOf(rest) < 0) return signOf(spending) ? [{key:NOT_BROKEN_DOWN, label:'Not broken down', spending, count:null}] : [];
  return signOf(rest) ? [...items, {key:NOT_BROKEN_DOWN, label:'Not broken down', spending:rest, count:null}] : items;
}

/** One row per month: its single source, totals and spending categories. */
export function resolveMonth({basis, reader}, month) {
  const gap = source => ({month, source, income:null, spending:null, cash:null, categories:[]});
  if (!basis.currency) return gap(SOURCES.none);
  const row = basis.history.get(month);
  if (row) {
    if (historyCurrency(row) !== basis.currency || historyScope(row) !== basis.anchorScope) return gap(SOURCES.incomparable);
    if (row.source === 'transactions' && row.report?.currency === basis.currency) {
      const {income, spending, cash} = row.report;
      return {month, source:SOURCES.reconciled, income, spending, cash:cash ?? null, categories:transactionCategories(reader, month, basis, spending)};
    }
    const {incomeTotal, expenseTotal} = row.record.summary;
    return {month, source:row.source === 'manual' ? SOURCES.manual : SOURCES.workbook,
      income:incomeTotal.amount, spending:expenseTotal.amount, cash:null, categories:workbookCategories(row.record, basis.currency)};
  }
  const values = reader.monthlyReport({month, currency:basis.currency, accountId:basis.accountId});
  const checked = !values.hasUnreportedFlow && basis.checkedMonth?.(month, basis.accountId ?? '', basis.currency);
  if (values.income === null && values.spending === null) {
    return checked ? {month, source:SOURCES.checked, income:'0', spending:'0', cash:null, categories:[]} : gap(SOURCES.none);
  }
  return {month, source:checked ? SOURCES.checked : SOURCES.partial, income:values.income, spending:values.spending, cash:values.cash ?? null,
    categories:values.spending === null ? [] : transactionCategories(reader, month, basis, values.spending)};
}
export const hasData = row => row.income !== null || row.spending !== null;

/** Sum resolved months. Categories merge by name, so workbook and app labels that match combine. */
export function summarizeRows(rows) {
  const data = rows.filter(hasData);
  let income = null, spending = null, cash = null;
  const sources = new Map(), categories = new Map();
  for (const row of data) {
    income = sumNullable(income, row.income); spending = sumNullable(spending, row.spending); cash = sumNullable(cash, row.cash);
    sources.set(sourceTag(row.source), (sources.get(sourceTag(row.source)) ?? 0) + 1);
    const transactions = [SOURCES.reconciled, SOURCES.checked, SOURCES.partial].includes(row.source);
    for (const item of row.categories) {
      const total = categories.get(item.key) ?? {key:item.key, label:item.label, categoryId:null, spending:'0', count:0, workbookMonths:0};
      total.spending = addExact(total.spending, item.spending);
      if (item.count !== null) total.count += item.count;
      if (!transactions) total.workbookMonths++;
      // Prefer the app's category so Activity can filter on it.
      if (item.categoryId !== undefined && total.categoryId === null) { total.categoryId = item.categoryId; total.label = item.label; }
      categories.set(item.key, total);
    }
  }
  return {months:rows.length, dataMonths:data.length, cashMonths:data.filter(row => row.cash !== null).length,
    income, spending, cash, sources:[...sources].map(([tag, count]) => ({tag, count})),
    categories:[...categories.values()].filter(item => signOf(item.spending))
      .sort((a, b) => signOf(subtractExact(b.spending, a.spending)) || a.label.localeCompare(b.label, 'en'))};
}

/** The months a period covers, clipped to the months that can hold evidence. */
export function periodMonths(period, bounds) {
  const kind = periodKind(period);
  if (kind === 'month') return [period];
  // A custom range keeps exactly the months chosen; months without evidence are gaps.
  if (kind === 'range') { const range = parseRange(period); return range ? monthRange(range.first, range.last) : []; }
  if (kind === 'year') {
    const last = `${period}-12` < bounds.last ? `${period}-12` : bounds.last;
    return monthRange(`${period}-01`, last);
  }
  return monthRange(bounds.first, bounds.last);
}

/** Month and year choices run from the first evidence to the later of today and the last evidence. */
export function periodBounds({basis, view, today}) {
  const known = [...view.months, basis.firstMonth, ...(basis.history?.keys() ?? [])].filter(isMonthPeriod).sort();
  const first = known[0] ?? today, lastKnown = known.at(-1) ?? today;
  return {first:first < today ? first : today, last:lastKnown > today ? lastKnown : today};
}
export function stepPeriod(period, direction, bounds) {
  const kind = periodKind(period);
  if (kind === 'lifetime' || kind === 'range') return null;
  const next = kind === 'month' ? shiftMonth(period, direction) : String(Number(period) + direction).padStart(4, '0');
  const lo = kind === 'month' ? bounds.first : bounds.first.slice(0, 4), hi = kind === 'month' ? bounds.last : bounds.last.slice(0, 4);
  return next < lo || next > hi ? null : next;
}

/** The comparison period: the previous month, the same data months a year earlier,
    or for a custom range the same number of months just before it. */
function comparisonMonths(period, rows) {
  const kind = periodKind(period);
  if (kind === 'month') return {months:[shiftMonth(period, -1)], kind};
  if (kind === 'range') return {months:rows.map(row => shiftMonth(row.month, -rows.length)), kind};
  if (kind === 'year') return {months:rows.filter(hasData).map(row => shiftMonth(row.month, -12)), kind};
  return null;
}

/** Resolve a period for Home: figures, categories, a comparison and the trend. */
export function buildPeriodReport({history, view, reader, period, today, checkedMonth = null}) {
  const basis = evidenceBasis({history, view, checkedMonth});
  const bounds = periodBounds({basis, view, today});
  const memo = new Map();
  const month = value => { if (!memo.has(value)) memo.set(value, resolveMonth({basis, reader}, value)); return memo.get(value); };
  const rows = periodMonths(period, bounds).map(month);
  const summary = summarizeRows(rows);
  let comparison = null;
  const compare = comparisonMonths(period, rows);
  if (compare && summary.dataMonths) {
    const previous = compare.months.map(month);
    const label = compare.kind === 'month' ? compare.months[0] : `${compare.months[0]}..${compare.months.at(-1)}`;
    // A comparison needs data in every matching month; a gap makes it unavailable, not smaller.
    comparison = previous.every(hasData) ? {label, months:compare.months, available:true, summary:summarizeRows(previous)}
      : {label, months:compare.months, available:false, summary:null};
  }
  // Each category shows its own palette color, the one the Categories page shows.
  // A workbook-only name has no record, so it gets the automatic color for that name.
  const lifetime = summarizeRows(monthRange(bounds.first, bounds.last).map(month));
  const colors = new Map(lifetime.categories.filter(item => !item.key.startsWith('\u0000'))
    .map(item => [item.key, item.categoryId ? reader.catalog.colorOf(item.categoryId) : automaticCategoryColor(item.key)]));
  const kind = periodKind(period);
  let trend;
  // Lifetime and a range longer than a year draw one column per calendar year.
  if (kind === 'lifetime' || (kind === 'range' && rows.length > 12)) {
    const span = kind === 'lifetime' ? monthRange(bounds.first, bounds.last) : rows.map(row => row.month);
    const years = [...new Set(span.map(value => value.slice(0, 4)))];
    trend = {unit:'year', columns:years.map(year => {
      // A lifetime column is its whole calendar year; a range column only its chosen months.
      const months = kind === 'lifetime' ? periodMonths(year, bounds) : span.filter(value => value.startsWith(year + '-'));
      const totals = summarizeRows(months.map(month));
      return {key:year, income:totals.income, spending:totals.spending, dataMonths:totals.dataMonths, months:months.length, sources:totals.sources};
    })};
  } else {
    const months = kind === 'month' ? monthRange(shiftMonth(period, -5), period) : periodMonths(period, bounds);
    trend = {unit:'month', columns:months.map(value => {
      const row = month(value);
      return {key:value, income:row.income, spending:row.spending, source:row.source};
    })};
  }
  // The latest earlier month with data, offered when the chosen month is empty.
  let latestWithData = null;
  if (kind === 'month' && !summary.dataMonths) {
    for (let value = shiftMonth(period, -1); value >= bounds.first; value = shiftMonth(value, -1)) {
      if (hasData(month(value))) { latestWithData = value; break; }
    }
  }
  return {period, kind, currency:basis.currency, context:basis.context, bounds, rows, summary, comparison, colors, trend, latestWithData};
}
