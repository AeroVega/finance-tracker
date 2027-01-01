import { fail } from './app-error.mjs';
import {createCanonicalMonthIndex,isCanonicalMonthIndexFor} from './canonical-month-index.mjs';
import {getEffectiveActivities, summarizeLedgerPeriods, reportActivityContribution, reportingDate} from './canonical-import.mjs';
import {exactSignedDecimal, isCalendarDate} from './import-reconciliation.mjs';
import {buildFinancialPosition, buildAccountMonthCoverage} from './financial-position.mjs';
import {categoryCatalog} from './category-catalog.mjs';
import {amountMatches, validAmountCondition} from './rule-catalog.mjs';

const knownKinds = new Set(['income', 'spending', 'transfer', 'refund']);
const pendingSource = observation => !observation.resolved && ['review', 'rejected'].includes(observation.disposition);
const newest = values => values.filter(Boolean).sort().at(-1) ?? null;
const investmentKinds = new Set(['trade', 'dividend', 'interest', 'fee', 'contribution', 'distribution', 'valuation-change']);
/** Display families for the Activity type filter. Ledger kinds stay unchanged;
 * investment kinds share one family so they never read as ordinary spending. */
export const ACTIVITY_TYPE_GROUPS = Object.freeze(['spending', 'income', 'transfer', 'refund', 'investment', 'other', 'unclassified']);
export const ACTIVITY_SORTS = Object.freeze(['newest', 'oldest', 'largest-out', 'largest-in']);
export function activityTypeGroup(kind) {
  if (['spending', 'income', 'transfer', 'refund', 'unclassified'].includes(kind)) return kind;
  return investmentKinds.has(kind) ? 'investment' : 'other';
}
const sortDate = row => row.reportingDate ?? row.effectiveDate ?? null;
// Exact decimal arithmetic for display subtotals; amounts never pass through floats.
function scaled(value) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  return {n:BigInt(match[1] + match[2] + (match[3] ?? '')), s:(match[3] ?? '').length};
}
function addDecimal(a, b) {
  const x = scaled(a), y = scaled(b), s = Math.max(x.s, y.s);
  const n = x.n * 10n ** BigInt(s - x.s) + y.n * 10n ** BigInt(s - y.s);
  const digits = (n < 0n ? -n : n).toString().padStart(s + 1, '0');
  return (n < 0n ? '-' : '') + (s ? digits.slice(0, -s) + '.' + digits.slice(-s) : digits);
}
const negateDecimal = value => value.startsWith('-') ? value.slice(1) : '-' + value;
export const compareDecimal = (a, b) => { const d = scaled(addDecimal(a, negateDecimal(b))); return d.n < 0n ? -1 : d.n > 0n ? 1 : 0; };

function monthBounds(month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !isCalendarDate(`${month}-01`)) fail('invalid-workspace-month');
  const [year, number] = month.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return {start:`${month}-01`, end:`${month}-${[31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][number - 1]}`};
}

/** A period is a month (YYYY-MM), a calendar year (YYYY) or a range of whole
    months (YYYY-MM..YYYY-MM). Empty means every saved date. */
function periodBounds(period) {
  if (typeof period === 'string' && /^\d{4}$/.test(period)) return {start:`${period}-01-01`, end:`${period}-12-31`};
  if (typeof period === 'string' && period.includes('..')) {
    const [first, last, extra] = period.split('..');
    if (extra !== undefined || !(first <= last)) fail('invalid-workspace-month');
    return {start:monthBounds(first).start, end:monthBounds(last).end};
  }
  return monthBounds(period);
}

function addMonths(months, start, end) {
  let [year, month] = start.slice(0, 7).split('-').map(Number);
  const last = end.slice(0, 7);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || !/^\d{4}-\d{2}$/.test(last)) return;
  while (year <= 9999) {
    const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (value > last) break;
    months.add(value);
    if (++month === 13) { month = 1; year++; }
  }
}

function excludedReviewReasons(reports) {
  const reasons = new Map();
  for (const report of reports) for (const item of report.excluded) {
    if (['pending', 'different-currency'].includes(item.reason)) continue;
    if (!reasons.has(item.activityId)) reasons.set(item.activityId, new Set());
    reasons.get(item.activityId).add(item.reason);
  }
  return reasons;
}

function reviewReasonsFor(activity, exclusions, catalog) {
  const reasons = new Set();
  if (catalog.retired(activity.categoryId)) reasons.add('deleted-category');
  // A transfer is left out of income and spending at once, and stays here until its other side is linked.
  if (activity.activityKind === 'transfer' && !activity.transferGroupId) reasons.add(activity.transferAccountId ? 'transfer-unmatched' : 'transfer-account-missing');
  if (!knownKinds.has(activity.activityKind)) reasons.add('unclassified-activity');
  if (!['posted', 'pending'].includes(activity.lifecycleStatus)) reasons.add('unknown-lifecycle');
  if (activity.activityKind === 'refund' && activity.postedDate === null) reasons.add('missing-refund-posted-date');
  for (const reason of exclusions.get(activity.activityId) ?? []) reasons.add(reason);
  return [...reasons];
}

/** The account on a transfer's other side: the linked activity's account, or the one named before linking. */
export function transferAccountOf(activity, accountOf) {
  if (activity.activityKind !== 'transfer') return null;
  return activity.transferCounterpartyActivityId ? accountOf.get(activity.transferCounterpartyActivityId) ?? null : activity.transferAccountId ?? null;
}
function rowFor(activity, accounts, observations, events, exclusions, catalog, accountOf) {
  const reviewReasons = reviewReasonsFor(activity, exclusions, catalog);
  const {sourceFields, ...effective} = activity;
  // A deleted category reads as no category. The row's reported category is
  // its parent when it has one, so filtering on a parent includes its subcategories.
  return {...effective, categoryId:catalog.retired(activity.categoryId) ? null : activity.categoryId,
    reportedCategoryId:catalog.reported(activity.categoryId), transferAccountId:transferAccountOf(activity, accountOf), accountName:accounts.get(activity.accountId).displayName,
    amountText:exactSignedDecimal(activity),
    reportingDate:reportingDate(activity), needsReview:reviewReasons.length > 0, reviewReasons,
    typeGroup:activityTypeGroup(activity.activityKind),
    observationCount:observations.get(activity.activityId) ?? 0, eventCount:events.get(activity.activityId) ?? 0};
}

function countBy(records, key) {
  const counts = new Map();
  for (const record of records) counts.set(record[key], (counts.get(record[key]) ?? 0) + 1);
  return counts;
}

// Activity accounts never change, so one map per ledger object serves every read.
const accountMaps = new WeakMap();
function activityAccounts(ledger) {
  if (!accountMaps.has(ledger)) accountMaps.set(ledger, new Map(ledger.activities.map(activity => [activity.activityId, activity.accountId])));
  return accountMaps.get(ledger);
}

/** Calculate only when the validated snapshot or financial scope changes. */
function buildWorkspaceScope(ledger, effective, {accountId, month}, index = null, prepared = null) {
  const accountsById = new Map(ledger.accounts.map(account => [account.accountId, account]));
  if (accountId && !accountsById.has(accountId)) fail('unknown-account');
  const accountIds = accountId ? [accountId] : ledger.accounts.map(account => account.accountId);
  const selected = new Set(accountIds);
  const scopedActivities = prepared ? [] : effective.filter(activity => activity.active && selected.has(activity.accountId));
  const selectedImports = prepared?.selectedImports ?? ledger.imports.filter(run => selected.has(run.accountId));
  const selectedSources = prepared?.selectedSources ?? ledger.observations.filter(observation => selected.has(observation.accountId) && pendingSource(observation));
  const dates = prepared?.dates ?? scopedActivities.flatMap(activity => [activity.effectiveDate, reportingDate(activity)]).filter(isCalendarDate);
  if (!prepared) { dates.push(...selectedImports.flatMap(run => [run.declaredCoverage.start, run.declaredCoverage.end])); dates.sort(); }
  const {start, end} = month ? periodBounds(month) : {start:dates[0] ?? null, end:dates.at(-1) ?? null};
  const inPeriod = date => !month || !isCalendarDate(date) || (date >= start && date <= end);
  const months = prepared?.months ?? new Set();
  if (!prepared) {
    for (const event of ledger.positionEvents || []) {
      if (!selected.has(event.accountId)) continue;
      if (event.effectiveDate) months.add(event.effectiveDate.slice(0, 7));
      if (event.month) months.add(event.month);
    }
    for (const run of selectedImports) addMonths(months, run.declaredCoverage.start, run.declaredCoverage.end);
    for (const activity of scopedActivities) {
      const date = reportingDate(activity);
      if (date) months.add(date.slice(0, 7));
    }
  }
  const currencies = prepared?.currencies ?? [...new Set([
    ...ledger.accounts.filter(account => selected.has(account.accountId)).map(account => account.currency),
    ...scopedActivities.map(activity => activity.currency).filter(currency => /^[A-Z]{3}$/.test(currency)),
  ])].sort();
  const scopes = start && end ? currencies.map(currency => ({start, end, currency, accountIds})) : [];
  const indexedReports = index ? scopes.map(scope => index.report(scope)) : null;
  const summary = indexedReports ? indexedReports.map(result => result.report) : summarizeLedgerPeriods(ledger,scopes);
  const exclusions = excludedReviewReasons(summary);
  const observationCounts = prepared?.observationCounts ?? countBy(ledger.observations, 'activityId');
  const eventCounts = prepared?.eventCounts ?? countBy(ledger.events, 'activityId');
  const scopedRows = (index ? index.activities({accountIds,month}) : scopedActivities.filter(activity => inPeriod(reportingDate(activity))))
    .map(activity => rowFor(activity, accountsById, observationCounts, eventCounts, exclusions, categoryCatalog(ledger), activityAccounts(ledger)));
  scopedRows.sort((a, b) => (b.reportingDate ?? b.effectiveDate).localeCompare(a.reportingDate ?? a.effectiveDate) ||
    a.activityId.localeCompare(b.activityId));
  const summaryAvailability = indexedReports ? Object.fromEntries(indexedReports.map(result => [result.report.currency,result.availability])) : Object.fromEntries(summary.map(report => {
    const excluded = new Set(report.excluded.map(value => value.activityId));
    const eligible = scopedActivities.filter(activity => {
      const date = reportingDate(activity);
      return date !== null && date >= start && date <= end && activity.lifecycleStatus === 'posted' &&
        activity.currency === report.currency && !excluded.has(activity.activityId);
    });
    const available = eligible.length > 0;
    return [report.currency, {available, eligibleActivityCount:eligible.length, incomeAvailable:available,
      spendingAvailable:available, cashAvailable:eligible.some(activity => ['checking', 'savings'].includes(accountsById.get(activity.accountId).accountType))}];
  }));
  const imports = selectedImports.filter(run => !month || (run.declaredCoverage.start <= end && run.declaredCoverage.end >= start))
    .map(run => ({importRunId:run.importRunId, accountId:run.accountId, accountName:accountsById.get(run.accountId).displayName,
      status:run.status, declaredCoverage:run.declaredCoverage, observedStart:run.observedStart, observedEnd:run.observedEnd,
      latestActivityDate:run.latestActivityDate, completedAt:run.completedAt, counts:run.counts,
      coverageReconciled:run.coverageReconciled, sourceFileRetentionStatus:run.sourceFileRetentionStatus}));
  const sourceReviews = selectedSources.filter(observation => inPeriod(observation.candidate.effectiveDate)).map(observation => ({
    observationId:observation.observationId, importRunId:observation.importRunId, accountId:observation.accountId,
    accountName:accountsById.get(observation.accountId).displayName, rowOrdinal:observation.rowOrdinal,
    sourceDescription:observation.candidate.sourceDescription ?? '', effectiveDate:observation.candidate.effectiveDate ?? null,
    amountMinor:observation.candidate.amountMinor, amountDecimal:observation.candidate.amountDecimal,
    currency:observation.candidate.currency, disposition:observation.disposition, reasonCode:observation.reasonCode,
  }));
  const qualifications = [
    'Known income and spending are partial totals, not a claim of complete history.',
    'Transfers and card payments do not count as income or spending. Unsupported investment activity stays excluded.',
    'The cash subtotal excludes transfers and card activity. It is not an account balance or total bank movement.',
    'Dated balances and qualified net worth appear separately below. Investment performance is unavailable.',
    'Search and review filters change displayed rows only. Account and month selections change the totals.',
    'Refunds belong to their posted month. Refunds without a posting date remain visible and excluded from totals.',
    'Declared coverage alone is not reconciliation evidence. This workspace does not upload or maintain original source files; row evidence is preserved.',
  ];
  if (!summary.length) qualifications.unshift('No dated coverage is available, so financial totals are unavailable.');
  return {accounts:ledger.accounts, months:[...months].sort().reverse(),
    rows:scopedRows, totalCount:scopedRows.length,
    summary, summaryAvailability, scope:{accountId, month, start, end, accountIds},
    coverage:{imports, importCount:imports.length, needsReviewImportCount:imports.filter(run => run.status === 'needs-review').length,
      latestImportAt:newest(selectedImports.flatMap(run => [run.completedAt, ...run.retryAttempts.map(attempt => attempt.completedAt)])),
      latestActivityDate:prepared?.latestActivityDate ?? newest(scopedActivities.map(activity => activity.effectiveDate)),
      coverageReconciled:imports.length > 0 && imports.every(run => run.coverageReconciled === true),
      sourceFilesRetained:imports.length > 0 && imports.every(run => run.sourceFileRetentionStatus === 'retained')},
    review:{activityCount:scopedRows.filter(row => row.needsReview).length, sourceCount:sourceReviews.length,
      unknownClassificationCount:scopedRows.filter(row => row.reviewReasons.includes('unclassified-activity')).length,
      unknownLifecycleCount:scopedRows.filter(row => row.reviewReasons.includes('unknown-lifecycle')).length},
    sourceReviews, qualifications};
}

/**
 * Activity list options. `dateFrom` and `dateTo` are inclusive calendar dates
 * matched against the date the list shows (the transaction date; a refund's
 * posting date); either may be '' for an open end. `amount` is an amount
 * condition, matched by size in its own currency, as rules match.
 */
function workspaceOptions({accountId = '', month = '', query = '', reviewOnly = false, page = 0, pageSize = 25,
  types = [], categories = [], pendingOnly = false, sort = 'newest', grouping = 'month', limit = null, dateFrom = '', dateTo = '', amount = null} = {}) {
  if ((dateFrom !== '' && !isCalendarDate(dateFrom)) || (dateTo !== '' && !isCalendarDate(dateTo)) || (dateFrom && dateTo && dateFrom > dateTo) ||
      (amount !== null && !validAmountCondition(amount))) fail('invalid-workspace-options');
  if (typeof accountId !== 'string' || typeof query !== 'string' || typeof reviewOnly !== 'boolean' || typeof pendingOnly !== 'boolean' ||
      !Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500 ||
      !Array.isArray(types) || !types.every(type => ACTIVITY_TYPE_GROUPS.includes(type)) ||
      !Array.isArray(categories) || !categories.every(category => typeof category === 'string') ||
      !ACTIVITY_SORTS.includes(sort) || !['month', 'type'].includes(grouping) ||
      (limit !== null && (!Number.isSafeInteger(limit) || limit < 1))) fail('invalid-workspace-options');
  if (month !== '') periodBounds(month);
  return {accountId, month, query, reviewOnly, page, pageSize, types:[...new Set(types)].sort(), categories:[...new Set(categories)].sort(), pendingOnly, sort, limit,
    dateFrom, dateTo, amount:amount && {comparison:amount.comparison, currency:amount.currency, amount:amount.amount, maxAmount:amount.maxAmount}, grouping};
}
const filterKey = ({query, reviewOnly, pendingOnly, types, categories, sort, grouping, dateFrom, dateTo, amount}) => JSON.stringify([query, reviewOnly, pendingOnly, types, categories, sort, grouping, dateFrom, dateTo, amount]);

const searchableText = (row, catalog) => [row.sourceDescription, row.normalizedDescription, row.accountName, row.categoryId,
  row.categoryId ? catalog.label(row.categoryId) : null, row.categoryId ? catalog.path(row.categoryId) : null,
  row.activityKind, row.lifecycleStatus, row.sourceAction, row.securitySymbol, row.currency,
  row.effectiveDate, row.postedDate].filter(value => typeof value === 'string').join(' ').toLowerCase();

/** A reader owns a defensive snapshot, never a cache over a caller's mutable graph.
 * Create a new reader after open, correction, save or verified reopen. Its private
 * view cache is bounded to two account/month scopes, so the Activity list can
 * search every date while Home keeps the selected period without rebuilding either.
 * Account metadata and month buckets belong to this snapshot and are reused.
 * Search/review/pagination reuse reports but cannot change their financial scope.
 * Paging reuses only the latest search/review result within that scope.
 * Every result is detached so UI mutation cannot poison subsequent reads.
 */
export function createWorkspaceViewReader(ledger, {monthlyIndex = null} = {}) {
  const snapshot = structuredClone(ledger);
  const index = isCanonicalMonthIndexFor(monthlyIndex,snapshot) ? monthlyIndex : createCanonicalMonthIndex(snapshot);
  const preparedScopes = new Map();
  const observationCounts = countBy(snapshot.observations,'activityId'), eventCounts = countBy(snapshot.events,'activityId');
  const catalog = categoryCatalog(snapshot);
  const prepareScope = accountId => {
    if (preparedScopes.has(accountId)) return preparedScopes.get(accountId);
    const selected = value => !accountId || value.accountId === accountId;
    const scopedActivities = index.activities({accountIds:accountId ? [accountId] : snapshot.accounts.map(a => a.accountId)});
    const selectedImports = snapshot.imports.filter(selected), selectedSources = snapshot.observations.filter(o => selected(o) && pendingSource(o));
    const dates = scopedActivities.flatMap(a => [a.effectiveDate,reportingDate(a)]).filter(isCalendarDate);
    dates.push(...selectedImports.flatMap(r => [r.declaredCoverage.start,r.declaredCoverage.end])); dates.sort();
    const months = new Set();
    for (const event of snapshot.positionEvents || []) if (selected(event)) {
      if (event.effectiveDate) months.add(event.effectiveDate.slice(0,7));
      if (event.month) months.add(event.month);
    }
    for (const run of selectedImports) addMonths(months,run.declaredCoverage.start,run.declaredCoverage.end);
    for (const activity of scopedActivities) if (reportingDate(activity)) months.add(reportingDate(activity).slice(0,7));
    const currencies = [...new Set([...snapshot.accounts.filter(selected).map(a => a.currency),
      ...scopedActivities.map(a => a.currency).filter(c => /^[A-Z]{3}$/.test(c))])].sort();
    const prepared = {selectedImports,selectedSources,dates,months,currencies,observationCounts,eventCounts,
      latestActivityDate:newest(scopedActivities.map(a => a.effectiveDate))};
    preparedScopes.set(accountId,prepared);
    return prepared;
  };
  // The two most recent account/month scopes, each with its search texts and latest filtered result.
  const scopes = new Map();
  const scopeFor = (accountId, month) => {
    const key = JSON.stringify([accountId, month]);
    let entry = scopes.get(key);
    if (entry) scopes.delete(key);
    else {
      const scope = buildWorkspaceScope(snapshot, null, {accountId, month}, index, prepareScope(accountId));
      entry = {scope, searchTexts:scope.rows.map(row => searchableText(row, catalog)), filtered:null};
    }
    scopes.set(key, entry);
    if (scopes.size > 2) scopes.delete(scopes.keys().next().value);
    return entry;
  };
  let positionCache = null;
  let coverageCache = null;
  let originalCategories = null;
  const accountScope = accountId => {
    if (typeof accountId !== 'string') fail('invalid-workspace-options');
    if (accountId && !snapshot.accounts.some(account => account.accountId === accountId)) fail('unknown-account');
    return accountId ? [accountId] : undefined;
  };
  return Object.freeze({catalog, view(options) {
    const selection = workspaceOptions(options);
    const entry = scopeFor(selection.accountId, selection.month), {scope, searchTexts} = entry;
    const key = filterKey(selection);
    if (!entry.filtered || entry.filtered.key !== key) {
      const rows = filterWorkspaceRows(scope, searchTexts, selection);
      entry.filtered = {key, rows, groups:groupWorkspaceRows(scope, rows, selection), facets:facetWorkspaceRows(scope, searchTexts, selection)};
    }
    return selectWorkspaceRows(scope, entry.filtered, selection);
  }, monthlySummaries() { return index.monthlySummaries(); }, monthlyReport({month, currency, accountId = ''}) {
    const {start,end} = monthBounds(month);
    const {report,availability} = index.report({start,end,currency,accountIds:accountScope(accountId)}, {includeExcluded:false});
    return {income:availability.incomeAvailable ? report.income : null,
      spending:availability.spendingAvailable ? report.spending : null,
      cash:availability.cashAvailable ? report.cash : null,
      hasUnreportedFlow:report.reasons.some(reason => !['coverage-not-reconciled', 'missing-declared-coverage', 'different-currency'].includes(reason))};
  }, spendingByCategory({month, currency, accountId = ''}) {
    // The same per-activity rule as monthlyReport, so the categories sum to its
    // spending. A refund counts against its original purchase's category. A
    // subcategory counts toward its parent, and a deleted category toward none.
    const {start,end} = monthBounds(month);
    const accounts = new Map(snapshot.accounts.map(account => [account.accountId, account]));
    originalCategories ??= new Map(index.effectiveActivities().map(activity => [activity.activityId, activity.categoryId ?? null]));
    const categories = new Map();
    for (const activity of index.activities({accountIds:accountScope(accountId) ?? snapshot.accounts.map(a => a.accountId), month})) {
      const date = reportingDate(activity);
      if (!['spending', 'refund'].includes(activity.activityKind) || !date || date < start || date > end) continue;
      const contribution = reportActivityContribution(activity, accounts.get(activity.accountId), currency);
      if (contribution.reason) continue;
      const categoryId = catalog.reported(activity.categoryId ?? (activity.originalActivityId ? originalCategories.get(activity.originalActivityId) : null)) ?? '';
      const total = categories.get(categoryId) ?? {categoryId, spending:'0', count:0};
      total.spending = addDecimal(total.spending, contribution.spending); total.count++;
      categories.set(categoryId, total);
    }
    return [...categories.values()].sort((a, b) => a.categoryId.localeCompare(b.categoryId));
  }, position({asOf, accountId = ''} = {}) {
    const accountIds = accountScope(accountId);
    if (!isCalendarDate(asOf)) fail('invalid-position-as-of');
    if (!positionCache || positionCache.asOf !== asOf || positionCache.accountId !== accountId) {
      positionCache = {asOf, accountId, report:buildFinancialPosition(snapshot, {asOf, accountIds})};
    }
    return structuredClone(positionCache.report);
  }, coverage({month, accountId = ''} = {}) {
    const accountIds = accountScope(accountId);
    monthBounds(month);
    if (!coverageCache || coverageCache.month !== month || coverageCache.accountId !== accountId) {
      coverageCache = {month, accountId, report:buildAccountMonthCoverage(snapshot, {month, accountIds})};
    }
    return structuredClone(coverageCache.report);
  }});
}

const searchTerms = query => query.trim().toLowerCase().split(/\s+/).filter(Boolean);
const categoryKey = row => row.categoryId ?? '';
/** The search part of a selection: text, dates and amount. Facet counts follow it; the other filters do not narrow each other. */
function searchMatcher(searchTexts, {query, dateFrom, dateTo, amount}) {
  const terms = searchTerms(query);
  if (!terms.length && !dateFrom && !dateTo && !amount) return null;
  return (row, i) => terms.every(term => searchTexts[i].includes(term)) &&
    // A row without a known date never matches a date search; unknown is not in range.
    (!dateFrom && !dateTo || (isCalendarDate(sortDate(row)) && (!dateFrom || sortDate(row) >= dateFrom) && (!dateTo || sortDate(row) <= dateTo))) &&
    amountMatches(amount, row.amountText, row.currency);
}

function filterWorkspaceRows(scope, searchTexts, selection) {
  const {reviewOnly, pendingOnly, types, categories, sort, grouping} = selection;
  const searching = searchMatcher(searchTexts, selection), typeSet = new Set(types), categorySet = new Set(categories);
  let rows = scope.rows;
  if (reviewOnly || pendingOnly || searching || typeSet.size || categorySet.size) {
    rows = rows.filter((row, i) => (!reviewOnly || row.needsReview) && (!pendingOnly || row.lifecycleStatus === 'pending') &&
      (!typeSet.size || typeSet.has(row.typeGroup)) && (!categorySet.size || categorySet.has(categoryKey(row)) || categorySet.has(row.reportedCategoryId)) &&
      (!searching || searching(row, i)));
  }
  const sorted = sortWorkspaceRows(rows, sort);
  return grouping === 'type' ? sorted.sort((a, b) => a.activityKind.localeCompare(b.activityKind)) : sorted;
}

/** Scope rows arrive newest first. Other orders are stable and never round amounts. */
function sortWorkspaceRows(rows, sort) {
  if (sort === 'newest') return rows;
  const sorted = [...rows];
  if (sort === 'oldest') {
    sorted.sort((a, b) => (sortDate(a) ?? '9999').localeCompare(sortDate(b) ?? '9999') || a.activityId.localeCompare(b.activityId));
    return sorted;
  }
  // Largest out ranks money out by size; largest in ranks money in. Rows moving
  // the other way follow, and unknown amounts stay last instead of reading as zero.
  const outFirst = sort === 'largest-out';
  const rank = row => {
    if (row.amountText === null) return 2;
    const sign = compareDecimal(row.amountText, '0');
    return (outFirst ? sign < 0 : sign > 0) ? 0 : 1;
  };
  sorted.sort((a, b) => rank(a) - rank(b) ||
    (a.amountText !== null && b.amountText !== null ? (outFirst ? 1 : -1) * compareDecimal(a.amountText, b.amountText) : 0) ||
    (sortDate(b) ?? '').localeCompare(sortDate(a) ?? '') || a.activityId.localeCompare(b.activityId));
  return sorted;
}

/** Group the selected rows by exact transaction kind or, by default, by month.
 * Month totals use the shared report rule, so a header never counts pending,
 * unclassified or conflicting activity. A filtered header is a subtotal. */
function groupWorkspaceRows(scope, rows, {sort, grouping}) {
  if (grouping === 'type') {
    const groups = [];
    let current = null;
    for (const row of rows) {
      if (!current || current.type !== row.activityKind) {
        current = {type:row.activityKind, count:0};
        groups.push(current);
      }
      current.count++;
    }
    return groups;
  }
  if (!['newest', 'oldest'].includes(sort)) return [];
  const accounts = new Map(scope.accounts.map(account => [account.accountId, account]));
  const groups = [];
  let current = null;
  for (const row of rows) {
    const month = sortDate(row)?.slice(0, 7) ?? null;
    if (!current || current.month !== month) {
      current = {month, count:0, notCounted:0, totals:new Map()};
      groups.push(current);
    }
    current.count++;
    const contribution = row.reportingDate === null ? {reason:'missing-refund-posted-date'}
      : reportActivityContribution(row, accounts.get(row.accountId), row.currency);
    if (contribution.reason) { current.notCounted++; continue; }
    const total = current.totals.get(row.currency) ?? {currency:row.currency, income:'0', spending:'0', contributing:0};
    total.income = addDecimal(total.income, contribution.income);
    total.spending = addDecimal(total.spending, contribution.spending);
    total.contributing++;
    current.totals.set(row.currency, total);
  }
  return groups.map(group => ({month:group.month, count:group.count, notCounted:group.notCounted,
    totals:[...group.totals.values()].sort((a, b) => a.currency.localeCompare(b.currency))}));
}

/** Counts for filter choices within the account, period and search. Facets do
 * not narrow each other, so a selected choice never vanishes from its list. */
function facetWorkspaceRows(scope, searchTexts, selection) {
  const searching = searchMatcher(searchTexts, selection);
  const types = new Map(), categories = new Map();
  let review = 0, pending = 0, total = 0;
  scope.rows.forEach((row, i) => {
    if (searching && !searching(row, i)) return;
    total++;
    types.set(row.typeGroup, (types.get(row.typeGroup) ?? 0) + 1);
    const key = categoryKey(row);
    categories.set(key, (categories.get(key) ?? 0) + 1);
    if (row.reportedCategoryId && row.reportedCategoryId !== key) {
      categories.set(row.reportedCategoryId, (categories.get(row.reportedCategoryId) ?? 0) + 1);
    }
    if (row.needsReview) review++;
    if (row.lifecycleStatus === 'pending') pending++;
  });
  return {total, review, pending,
    types:ACTIVITY_TYPE_GROUPS.filter(type => types.has(type)).map(type => ({id:type, count:types.get(type)})),
    categories:[...categories].map(([id, count]) => ({id, count}))
      .sort((a, b) => Number(a.id === '') - Number(b.id === '') || a.id.localeCompare(b.id))};
}

function selectWorkspaceRows(scope, {rows:filtered, groups, facets}, {page:requestedPage, pageSize, limit}) {
  if (limit !== null) {
    return structuredClone({...scope, rows:filtered.slice(0, limit), filteredCount:filtered.length, page:0, pages:1, pageSize,
      limit, hasMore:filtered.length > limit, groups, facets});
  }
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(requestedPage, pages - 1);
  return structuredClone({...scope, rows:filtered.slice(page * pageSize, (page + 1) * pageSize),
    filteredCount:filtered.length, page, pages, pageSize, limit, hasMore:page + 1 < pages, groups, facets});
}

/** Safe one-shot read for callers that do not retain a snapshot reader. */
export function createWorkspaceView(ledger, options) {
  const effective = getEffectiveActivities(ledger);
  const selection = workspaceOptions(options);
  const scope = buildWorkspaceScope(ledger, effective, selection);
  const catalog = categoryCatalog(ledger);
  const searchTexts = scope.rows.map(row => searchableText(row, catalog)), rows = filterWorkspaceRows(scope, searchTexts, selection);
  return selectWorkspaceRows(scope, {rows, groups:groupWorkspaceRows(scope, rows, selection), facets:facetWorkspaceRows(scope, searchTexts, selection)}, selection);
}

// Ledgers are replaced, never edited in place, so one replay per ledger object serves repeated lookups.
const effectiveMaps = new WeakMap();
function effectiveById(ledger) {
  if (!effectiveMaps.has(ledger)) effectiveMaps.set(ledger, new Map(getEffectiveActivities(ledger).map(activity => [activity.activityId, activity])));
  return effectiveMaps.get(ledger);
}
const dayNumber = date => Date.parse(date + 'T00:00:00Z') / 86400000;
export const TRANSFER_MATCH_DAYS = 7;
/**
 * Unlinked rows in `accountId` that could be the other side of a transfer:
 * active, the same currency, the exact opposite amount, dated within 7 days,
 * and a transfer or still unclassified. Nearest date first.
 */
export function transferCandidates(ledger, activityId, accountId) {
  const activities = effectiveById(ledger), activity = activities.get(activityId);
  const amount = activity && exactSignedDecimal(activity);
  if (!amount || !isCalendarDate(activity.effectiveDate)) return [];
  const opposite = amount.startsWith('-') ? amount.slice(1) : '-' + amount;
  return [...activities.values()].filter(other => other.active && other.accountId === accountId && other.activityId !== activityId &&
    !other.transferGroupId && ['transfer', 'unclassified'].includes(other.activityKind) && other.currency === activity.currency &&
    exactSignedDecimal(other) === opposite && isCalendarDate(other.effectiveDate) &&
    (!other.transferAccountId || other.transferAccountId === activity.accountId) &&
    Math.abs(dayNumber(other.effectiveDate) - dayNumber(activity.effectiveDate)) <= TRANSFER_MATCH_DAYS)
    .sort((a, b) => Math.abs(dayNumber(a.effectiveDate) - dayNumber(activity.effectiveDate)) - Math.abs(dayNumber(b.effectiveDate) - dayNumber(activity.effectiveDate)))
    .map(other => ({activityId:other.activityId, effectiveDate:other.effectiveDate, sourceDescription:other.sourceDescription, amountText:exactSignedDecimal(other), currency:other.currency}));
}

/**
 * Transfer suggestions across the whole ledger, every account and date. Two
 * rows can pair when transferCandidates would offer each to the other: active
 * and unlinked, a transfer or unclassified, different accounts, one currency,
 * exactly opposite amounts, at most 7 days apart, and each named other
 * account, if any, is the other row's. Beyond that, at least one side must
 * already be a transfer, so a pair never rests on the amount alone.
 *
 * `pairs` are rows with exactly one possible partner, each the other's only
 * one. `choices` lists each money-out row that has a partner but is not in a
 * pair, with every possible partner, nearest date first, for a person to choose.
 */
export function transferMatches(ledger) {
  const rows = [...effectiveById(ledger).values()].filter(activity => activity.active && !activity.transferGroupId &&
    ['transfer', 'unclassified'].includes(activity.activityKind) && isCalendarDate(activity.effectiveDate) && exactSignedDecimal(activity) !== null);
  const accounts = new Map(ledger.accounts.map(account => [account.accountId, account.displayName]));
  const byAmount = new Map();
  for (const row of rows) {
    const key = `${row.currency}|${exactSignedDecimal(row)}`;
    if (!byAmount.has(key)) byAmount.set(key, []);
    byAmount.get(key).push(row);
  }
  const days = (a, b) => Math.abs(dayNumber(a.effectiveDate) - dayNumber(b.effectiveDate));
  const partners = new Map(rows.map(row => [row.activityId, []]));
  for (const out of rows) {
    const amount = exactSignedDecimal(out);
    if (!amount.startsWith('-') || /^-0+(\.0+)?$/.test(amount)) continue;
    for (const into of byAmount.get(`${out.currency}|${amount.slice(1)}`) ?? []) {
      if (into.accountId === out.accountId || days(out, into) > TRANSFER_MATCH_DAYS ||
        (out.transferAccountId && out.transferAccountId !== into.accountId) || (into.transferAccountId && into.transferAccountId !== out.accountId) ||
        (out.activityKind !== 'transfer' && into.activityKind !== 'transfer')) continue;
      partners.get(out.activityId).push(into); partners.get(into.activityId).push(out);
    }
  }
  const side = row => ({activityId:row.activityId, accountId:row.accountId, accountName:accounts.get(row.accountId), effectiveDate:row.effectiveDate,
    sourceDescription:row.sourceDescription, amountText:exactSignedDecimal(row), currency:row.currency, activityKind:row.activityKind});
  const pairs = [], choices = [];
  for (const out of rows) {
    const found = partners.get(out.activityId);
    if (!found.length || !exactSignedDecimal(out).startsWith('-')) continue;
    if (found.length === 1 && partners.get(found[0].activityId).length === 1) {
      pairs.push({outgoing:side(out), incoming:side(found[0]), days:days(out, found[0])});
    } else {
      choices.push({outgoing:side(out), candidates:[...found].sort((a, b) => days(out, a) - days(out, b) || a.effectiveDate.localeCompare(b.effectiveDate) ||
        a.activityId.localeCompare(b.activityId)).map(into => ({...side(into), days:days(out, into)}))});
    }
  }
  const order = (a, b) => a.outgoing.effectiveDate.localeCompare(b.outgoing.effectiveDate) || a.outgoing.activityId.localeCompare(b.outgoing.activityId);
  return {pairs:pairs.sort(order), choices:choices.sort(order)};
}

/** The parser format of a Fidelity Accounts History export, chosen from the file's exact header. */
export const FIDELITY_FORMAT = 'fidelity-accounts-history-csv-v1';
export const FIDELITY_POSTING_RATIONALE = 'Fidelity rule: a Fidelity export has no posting status, so its Run Date is the confirmed posting date.';
const fidelityCache = new WeakMap();
/**
 * Activities known to come from a Fidelity export: every source row behind the
 * activity was imported from a Fidelity Accounts History file. The parser
 * picks that format from the file's exact header. A description, account name
 * or amount never counts as evidence.
 */
export function fidelityActivityIds(ledger) {
  if (fidelityCache.has(ledger)) return fidelityCache.get(ledger);
  const formats = new Map(ledger.imports.map(run => [run.importRunId, run.sourceFormat]));
  const verdicts = new Map();
  for (const observation of ledger.observations) {
    if (!observation.activityId) continue;
    const fidelity = formats.get(observation.importRunId) === FIDELITY_FORMAT;
    verdicts.set(observation.activityId, (verdicts.get(observation.activityId) ?? true) && fidelity);
  }
  const ids = new Set([...verdicts].filter(([, fidelity]) => fidelity).map(([id]) => id));
  fidelityCache.set(ledger, ids);
  return ids;
}
/**
 * The owner's Fidelity rule: for each listed activity from a Fidelity export
 * whose posting status is still unknown, confirm it as posted on its Run Date.
 * The source row is unchanged; the event names the rule. Other providers get nothing.
 */
export function fidelityPostingCommands(ledger, activityIds) {
  const fidelity = fidelityActivityIds(ledger), activities = effectiveById(ledger);
  return activityIds.filter(id => fidelity.has(id)).map(id => activities.get(id))
    .filter(activity => activity?.active && activity.lifecycleStatus === 'unknown' && isCalendarDate(activity.effectiveDate))
    .map(activity => ({type:'posting-status-correction', activityId:activity.activityId, lifecycleStatus:'posted', postedDate:activity.effectiveDate,
      evidence:{rationale:FIDELITY_POSTING_RATIONALE}}));
}

/** Fetch provenance only when an activity detail is opened. */
export function getWorkspaceActivity(ledger, activityId) {
  const effective = getEffectiveActivities(ledger);
  const activity = effective.find(value => value.activityId === activityId);
  if (!activity) fail('unknown-activity');
  const account = ledger.accounts.find(value => value.accountId === activity.accountId);
  const date = reportingDate(activity) ?? activity.effectiveDate;
  const reports = summarizeLedgerPeriods(ledger, [{start:date, end:date, currency:activity.currency ?? account.currency, accountIds:[activity.accountId]}]);
  const reviewReasons = reviewReasonsFor(activity, excludedReviewReasons(reports), categoryCatalog(ledger));
  // A reversed decision can detach its observation from an inactive activity.
  // Its evidence and reversal still belong in that activity's audit detail.
  const observationIds = new Set(ledger.reviewDecisions.filter(value => value.activityId === activityId || value.priorActivityId === activityId).map(value => value.observationId));
  const observations = ledger.observations.filter(value => value.activityId === activityId || observationIds.has(value.observationId));
  observations.forEach(value => observationIds.add(value.observationId));
  const importIds = new Set(observations.map(value => value.importRunId));
  return structuredClone({activity:{...activity, accountName:account.displayName, reportingDate:reportingDate(activity), amountText:exactSignedDecimal(activity),
    transferAccountId:transferAccountOf(activity, activityAccounts(ledger)),
    needsReview:reviewReasons.length > 0, reviewReasons},
    originalActivity:ledger.activities.find(value => value.activityId === activityId), account, observations,
    events:ledger.events.filter(value => value.activityId === activityId),
    reviewDecisions:ledger.reviewDecisions.filter(value => value.activityId === activityId || observationIds.has(value.observationId)),
    imports:ledger.imports.filter(value => importIds.has(value.importRunId))});
}
