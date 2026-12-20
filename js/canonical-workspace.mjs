import { FULL_SNAPSHOT_BACKUP_LIMITS } from './full-snapshot-backup.mjs';
import { fail } from './app-error.mjs';
import {successfulActionSummary} from './success-metrics.mjs';
import { createWorkspacePages } from './workspace-pages.mjs';
import { createWorkspacePersistenceController } from './workspace-persistence-controller.mjs';
import { createWorkspaceViewReader, compareDecimal } from './canonical-workspace-model.mjs';
import { categoryCatalog } from './category-catalog.mjs';
import { mountRulesPage } from './rules-page.mjs';
import { mountActivityList } from './activity-list-page.mjs';
import { mountTransactionDetail } from './transaction-detail-page.mjs';
import { mountAccountEditors, balanceEvents } from './account-editors.mjs';
import { mountCategoriesPage } from './categories-page.mjs';
import { mountBalanceCheckPage } from './balance-check-page.mjs';
import { mountTransferMatchPage } from './transfer-match-page.mjs';
import { mountWorkbookHistoryPage } from './workbook-history-page.mjs';
import { getEffectiveActivities, createLedger } from './canonical-import.mjs';
import { RELEASE_PROFILE } from './release-profile.mjs';
import { exactSignedDecimal, isCalendarDate } from './import-reconciliation.mjs';
import { createSyntheticFinancialYear } from './synthetic-financial-year.mjs';
import { showDiagnostic, clearDiagnostic } from './app-diagnostics.mjs';
import { leaveBreadcrumb, registerContextProvider, recentReports } from './error-reporting.mjs';
import { installDiagnosticSelfTest } from './diagnostic-selftest.mjs';
import { mountProviderImportWorkflow } from './provider-csv-import-workflow.mjs';
import { mountHistoricalMonthlySummaryWorkflow } from './historical-monthly-summary-workflow.mjs';
import { mountHomeDashboard } from './home-dashboard.mjs';
import { mountPlanning } from './planning-page.mjs';
import { buildInsights } from './insights.mjs';
import { mountInsightsPage } from './insights-page.mjs';
import { buildDataQuality } from './data-quality.mjs';
import { mountDataQuality } from './data-quality-page.mjs';
import { currentMonth, currentDate, isMonthPeriod, periodKind, stepPeriod, parseRange, rangePeriod } from './home-period-report.mjs';
import { buildCoverageHistory, balanceObservations, institutionCoverage, mostUrgentMonth, monthEnd } from './account-history.mjs';
import { INSTITUTIONS, ACCOUNT_TYPES, COVERAGE_STATES, COVERAGE_REASONS, POSITION_REASONS, freshness, coverageCounts, miniStrip, coverageStrip, markSelected, observationPlot, markColumn, stripLabels, dateLabel, dayLabel, monthLong } from './accounts-view.mjs';

const $ = id => document.getElementById(id);
let providerImportWorkflow = null, historicalSummaryWorkflow = null, planningPage = null;
let insightsPage = null, qualityPage = null, insightsKey = null;
// The save bar's list of unsaved changes: open or closed, and the ledger it last described.
let draftChangesOpen = false, draftChangesFor = null;
let sourceReviewPage = 0, sourceReviewScope = null;
const sourceReviewUpdates = [];
const sourceReviewDrafts = new Map();
// Accounts selection state. Declared before the router because a #holdings link can
// arrive during router construction, before anything is open.
let selectedAccountId = null, selectedCoverageMonth = null, coverageHistory = null, positionReport = null, positionGeneration = 0, paneKey = null;
// A navigation request for an account kind that applies once accounts are rendered.
let pendingAccountIntent = null;
const accountRows = new Map();
const narrowAccounts = () => window.matchMedia?.('(max-width: 760px)')?.matches === true;
const INVESTMENT = ['brokerage', 'retirement'];
const STATEMENT_TYPES = [...INVESTMENT, 'mortgage', 'auto-loan'];
const CASH_TYPES = ['checking', 'savings', 'credit-card'];
const firstInvestment = report => report?.accounts.find(account => INVESTMENT.includes(account.accountType)) ?? null;
const pages = createWorkspacePages({document, window, onAlias: name => {
  // #holdings opens the first investment account in scope, where holdings now live.
  // With nothing rendered yet, the request waits for renderPosition; it never
  // reads controller state that does not exist.
  if (name === 'holdings') {
    if (!positionReport) { pendingAccountIntent = 'investment'; return; }
    const investment = firstInvestment(positionReport);
    if (investment) selectAccount(investment.accountId);
    return;
  }
  if (name === 'add-account') {
    $('add-account').open = true;
    Promise.resolve().then(() => { if (!$('new-account-name').disabled) $('new-account-name').focus(); });
    return;
  }
  // #review is the Needs review view of Activity. Apply it once the controller is ready.
  $('review-only').checked = true;
  Promise.resolve().then(() => {
    try { if (session?.ledger && !busy) { activityList.firstPage(); render(); } }
    catch (error) { showDiagnostic(error, {surface: 'workspace', target: $('action-status'), actionId: 'review-alias', page: pages.current}); }
  });
}, onNavigate: page => { leaveBreadcrumb({e:'page.view', page}); if ($('action-status').dataset.kind !== 'error') $('action-status').textContent = ''; if (page !== 'import') providerImportWorkflow?.reset(); historicalSummaryWorkflow?.refresh(); if (page === 'planning') planningPage?.activate(); }});
const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};
const label = text => String(text || 'Unknown').replaceAll('-', ' ');
const plural = (count, one, many = one + 's') => `${count} ${count === 1 ? one : many}`;
const reviewReason = reason => ({ 'classification-amount-conflict': 'Amount and classification disagree', 'unknown-amount': 'Amount unavailable', 'unmatched-refund': 'Refund needs a category or original purchase', 'unknown-lifecycle': 'Posting status unknown', 'unclassified-activity': 'Not classified', 'missing-refund-posted-date': 'Refund posting date unknown', 'deleted-category': 'Category was deleted', 'transfer-account-missing': 'Transfer needs its other account', 'transfer-unmatched': 'Transfer, other side not found' }[reason] || label(reason));
// Never round ledger values through binary floating point for display.
function money(value, currency) {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return 'Unavailable';
  const negative = value.startsWith('-'), [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  return `${negative ? '-' : ''}${currency === 'USD' ? '$' : currency + ' '}${BigInt(whole).toLocaleString('en-US')}.${fraction.padEnd(2, '0')}`;
}
const monthLabel = month => new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
// Audit instants are shown in UTC so a midnight record never appears on the prior day.
const recordedLabel = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? String(value || 'at an unknown time') : date.toLocaleString('en-US', {dateStyle:'medium', timeStyle:'short', timeZone:'UTC'}) + ' UTC'; };
const shortMonth = month => new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
// Drawn chevron for row actions; the button keeps its own accessible name.
function chevron() {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS?.(ns, 'svg');
  if (!svg) return node('span', '');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'icon');
  const path = document.createElementNS(ns, 'path'); path.setAttribute('d', 'm9 6 6 6-6 6'); svg.append(path);
  return svg;
}
let freshYearLedger = null;
// The period is the #month-filter value: '' lifetime, 'YYYY' a year, 'YYYY-MM' a
// month, 'YYYY-MM..YYYY-MM' a custom range of whole months.
// The period bar and Home's links change it only through choosePeriod.
const periodLabel = period => {
  const kind = periodKind(period), range = parseRange(period);
  return kind === 'month' ? monthLabel(period) : range ? `${monthLabel(range.first)} to ${monthLabel(range.last)}` : period || 'Lifetime';
};
let lastMonth = null;
function ensurePeriodOption(period) {
  if (period && !Array.from($('month-filter').children).some(option => option.value === period)) {
    const option = node('option', periodLabel(period)); option.value = period; $('month-filter').append(option);
  }
}
function choosePeriod(period, destination = null) {
  if (busy || !session.ledger) return false;
  const prior = $('month-filter').value;
  if (period !== prior) {
    ensurePeriodOption(period); $('month-filter').value = period;
    if (!editors.changeScope('month-filter', prior)) return false;
    setRangeFormOpen(false);
    editors.updateStatementEditor(); activityList.firstPage(); render();
  }
  if (destination) pages.go(destination);
  return true;
}
const homeDashboard = mountHomeDashboard({document, $, node, money, monthLabel, shortMonth,
  onChoosePeriod: period => choosePeriod(period),
  onOpenMonth: month => choosePeriod(month, 'transactions'),
  // The category filter in Activity, for the same account and period.
  onOpenCategory: categoryId => {
    if (busy || !session.ledger) return;
    activityList.showCategory(categoryId); render(); pages.go('transactions');
  },
  // Insights and Data quality are recomputed once per ledger and day, from the history Home drew.
  onDrawn: ({ledger, history, view, reader, checkedMonth}) => {
    const today = currentDate(), key = [ledger, today];
    if (insightsKey?.[0] === ledger && insightsKey[1] === today) return;
    insightsKey = key;
    try { insightsPage?.render(buildInsights({ledger, history, view, reader, today, checkedMonth})); }
    catch (error) { insightsPage?.clear({failed:true}); announce(showDiagnostic(error, {surface:'workspace', target:$('action-status'), page:pages.current}), 'error'); }
    try { qualityPage?.render(buildDataQuality(ledger, {today})); }
    catch (error) { qualityPage?.clear({failed:true}); announce(showDiagnostic(error, {surface:'workspace', target:$('action-status'), page:pages.current}), 'error'); }
  }});
$('period-month').addEventListener('click', () => {
  const period = $('month-filter').value, today = currentMonth();
  if (periodKind(period) === 'month') return;
  const year = periodKind(period) === 'year' ? period : (lastMonth ?? today).slice(0, 4);
  choosePeriod(lastMonth?.startsWith(year + '-') ? lastMonth : year === today.slice(0, 4) ? today : `${year}-12`);
});
$('period-year').addEventListener('click', () => {
  const period = $('month-filter').value;
  if (periodKind(period) !== 'year') choosePeriod((periodKind(period) === 'month' ? period : lastMonth ?? currentMonth()).slice(0, 4));
});
$('period-lifetime').addEventListener('click', () => choosePeriod(''));
// Range opens a two-field form; the period changes only when a valid range is shown.
function setRangeFormOpen(open) {
  $('period-range-form').hidden = !open;
  $('period-range').setAttribute('aria-expanded', String(open));
  if (!open) return;
  const period = $('month-filter').value, range = parseRange(period), bounds = homeDashboard.bounds;
  const fallback = periodKind(period) === 'month' ? period : lastMonth ?? currentMonth();
  $('range-start').value = range?.first ?? (periodKind(period) === 'year' ? `${period}-01` : fallback);
  $('range-end').value = range?.last ?? (periodKind(period) === 'year' ? `${period}-12` : fallback);
  for (const id of ['range-start', 'range-end']) { $(id).min = bounds?.first ?? ''; $(id).max = bounds?.last ?? ''; }
  $('range-error').textContent = '';
  $('range-start').focus();
}
$('period-range').addEventListener('click', () => setRangeFormOpen($('period-range-form').hidden));
$('period-range-form').addEventListener('submit', event => {
  event.preventDefault();
  const first = $('range-start').value, last = $('range-end').value;
  const problem = !isMonthPeriod(first) || !isMonthPeriod(last) ? 'Choose a first and last month.'
    : first > last ? 'The first month must come before or match the last month.' : '';
  $('range-error').textContent = problem;
  if (problem) return;
  // A one-month range is that month, so the arrows still work.
  if (choosePeriod(first === last ? first : rangePeriod(first, last))) setRangeFormOpen(false);
});
for (const [id, direction] of [['period-prev', -1], ['period-next', 1]]) $(id).addEventListener('click', () => {
  const next = homeDashboard.bounds && stepPeriod($('month-filter').value, direction, homeDashboard.bounds);
  if (next) choosePeriod(next);
});
// The connect panel lives on Home until something is open, then in More, so
// Open and Reconnect never disappear while a ledger is loaded.
let entrySlot = 'home-connect';
function placeLedgerEntry() {
  const slot = session.ledger ? 'more-connect' : 'home-connect';
  if (slot === entrySlot) return;
  entrySlot = slot; $(slot).append($('ledger-entry'));
}
let busy = false, configured = false, view = null, operationStarted = null;
let viewLedger = null, viewReader = null, homeView = null, listView = null;
const isBusy = () => busy;
// Each page module owns its state; they mount once the actions below exist.
let categoriesPage = null, rulesPage = null, balanceCheckPage = null, transferMatchPage = null, workbookHistoryPage = null;
let activityList = null, detail = null, editors = null;
// A transfer names the account on its other side: money out goes to it, money in comes from it.
const accountName = id => session.ledger.accounts.find(account => account.accountId === id)?.displayName ?? 'Unknown account';
const otherAccounts = activity => session.ledger.accounts.filter(account => account.accountId !== activity.accountId).map(account => [account.accountId, account.displayName]);
const moneyOut = row => String(row.amountText).startsWith('-');
function transferPath(row) {
  if (!row.transferAccountId) return 'Other account not named';
  return moneyOut(row) ? `${row.accountName} → ${accountName(row.transferAccountId)}` : `${accountName(row.transferAccountId)} → ${row.accountName}`;
}
// The open ledger's categories. Reads are cached per ledger object.
const catalog = () => categoryCatalog(session.ledger);
const categoryLabel = id => catalog().path(id);
// The category's palette color, always beside its name. See docs/CATEGORIES.md.
function categorySwatch(id) {
  const mark = node('span', undefined, 'category-swatch'); mark.dataset.color = catalog().colorOf(id); mark.setAttribute('aria-hidden', 'true');
  return mark;
}
const NEW_CATEGORY = '__new';
// Income gets the income list; spending, refunds and transfers get the spending list.
const directionFor = kind => kind === 'income' ? 'income' : 'spending';
/** A category select: keep or clear the current one, every category of one list, then "Create new category…". */
function fillCategorySelect(select, direction, current) {
  const list = catalog(), known = current && !list.retired(current) ? current : null;
  select.replaceChildren();
  const none = node('option', known ? `Keep ${list.path(known)}` : 'No category'); none.value = known ?? ''; select.append(none);
  for (const item of list.choices(direction)) {
    if (item.id === known) continue;
    const option = node('option', item.path); option.value = item.id; select.append(option);
  }
  const fresh = node('option', 'Create new category…'); fresh.value = NEW_CATEGORY; select.append(fresh);
}
/** Where a new category goes: top level, or inside a top-level category of the same list. */
function fillParentSelect(select, direction, selected = '') {
  addOptions(select, catalog().choices(direction).filter(item => !item.parentId).map(item => [item.id, item.label]), selected, 'Top level');
}
/** The chosen category: an existing ID, or a new category to create in the same step. */
function chosenCategory(select, name, parent, direction) {
  if (select.value !== NEW_CATEGORY) return {categoryId:select.value || null, newCategory:null, text:select.value ? categoryLabel(select.value) : ''};
  const label = name.value.trim().replaceAll(/\s+/g, ' ');
  return {categoryId:null, newCategory:label ? {label, direction, parentId:parent.value || null} : null, text:label};
}
const TYPE_LABELS = {spending:'Spending', income:'Income', transfer:'Transfer', refund:'Refund', investment:'Investment', other:'Other', unclassified:'Unclassified'};
const homeButtons = new Map();
// Template audit notes: plain keyword substitution from the change itself, never generated text.
const typeName = kind => (TYPE_LABELS[kind] ?? label(kind)).toLowerCase();
const categoryName = id => id ? categoryLabel(id) : 'no category';
const postingLabel = row => row.lifecycleStatus === 'posted' ? '' : row.lifecycleStatus === 'pending' ? 'Pending · excluded' : 'Unknown status · excluded';
const positionButtons = [];
let renderedPositionDate = null, positionRender = null, activeFormStatus = null;
// The reviewed release profile decides which classes this build can construct.
const productionReleased = RELEASE_PROFILE.dataClasses.includes('production');
const isPrivate = () => persistence.dataClass === 'production';
const persistence = createWorkspacePersistenceController({
  release: RELEASE_PROFILE,
  onStatus(status) {
    if (!status.code) clearDiagnostic($('connection-status'));
    // Candidate authorization/Picker work does not change the active session.
    // The persistence controller invalidates the writable draft on interruption.
    if (status.state !== 'ready' && !(status.state === 'connecting' && workspace.ready())) {
      providerImportWorkflow?.reset();
      // A local preview with no selected lifecycle survives candidate sign-in
      // or picker cancellation. Only an established interruption clears its review.
      if (workspace.mode !== 'preview' || persistence.lifecycle || workspace.needsReopen || workspace.unverified) {
        historicalSummaryWorkflow?.reset();
      }
    }
    $('connection-status').textContent = status.state === 'ready'
      ? (isPrivate() ? 'Connected to your private database. Opening and saves verify its canonical records.' : 'Connected to a synthetic copy. Opening and saves verify its canonical records.')
      : status.code ? showDiagnostic({code: status.code}, {surface: 'workspace', target: $('connection-status'), reportId: status.reportId, page: pages.current}) : `Storage: ${label(status.state)}. ${status.state === 'disconnected' ? 'No active session.' : 'Follow the available connection or recovery action.'}`;
    refresh();
  }
});
const workspace = persistence.workspace;
const session = workspace;
registerContextProvider('workspace', () => {
  const state = workspace.snapshot();
  const ledger = workspace.ledger;
  return {
    lifecycle: persistence.lifecycle?.state,
    ownership: persistence.lifecycle?.coordinator?.canWrite === true ? 'owner' : 'unknown',
    busy, dirty: state.dirty, needsReopen: state.needsReopen,
    profile: undefined,
    ledger: ledger ? {
      syntheticOnly: ledger.syntheticOnly === true,
      accounts: ledger.accounts.length, activities: ledger.activities.length,
      events: ledger.events.length, stagedChanges: state.stagedChangeCount
    } : undefined
  };
});
registerContextProvider('requests', () => persistence.lifecycle?.requestMetrics?.snapshot());
let actionRequestWindow = null;
$('clear-success-metrics')?.addEventListener('click',()=>{$('success-metrics').textContent='No successful action recorded in this tab.';});
registerContextProvider('actionRequests', () => actionRequestWindow?.snapshot());
let diagnosticHistoryKey = '';
function refreshDiagnosticHistory() {
  const history = recentReports();
  const key = history.map(item => item.id).join(',');
  if (key === diagnosticHistoryKey) return;
  diagnosticHistoryKey = key;
  const list = $('recent-problems');
  list.replaceChildren();
  const serious = history.filter(item => ['integrity', 'defect'].includes(item.kind)).length;
  $('recent-problems-count').textContent = serious ? ` (${serious})` : '';
  for (const item of history) {
    const button = node('button', `${item.code} · ${item.id}`, 'text-button'); button.type = 'button';
    button.addEventListener('click', () => {
      $('diagnostic-test-status').textContent = showDiagnostic(null, {reportId:item.id, surface:'workspace', target:$('diagnostic-test-status')});
    });
    const row = node('li'); row.append(button); list.append(row);
  }
}
installDiagnosticSelfTest({button:$('diagnostic-self-test'), target:$('diagnostic-test-status'), onReport:refreshDiagnosticHistory, document, navigator});


const UNDO_OR_SAVE = ' Choose Undo to bring it back, or Save changes to keep it.';
function announce(text, kind = 'info') {
  $('action-status').textContent = text; $('action-status').dataset.kind = kind;
  if (activeFormStatus) {
    const status = $(activeFormStatus); status.textContent = text; status.dataset.kind = kind;
    if (kind === 'error') status.focus();
  }
}
const workspaceScope = {
  get accountId() { return $('account-filter').value; },
  set accountId(value) { $('account-filter').value = value; },
  get month() { return $('month-filter').value; },
  set month(value) { $('month-filter').value = value; },
  get positionDate() { return $('position-date').value; },
  set positionDate(value) { $('position-date').value = value; },
};
const mountedPages = () => [
  { name: 'home', render: () => homeDashboard.refresh(session.ledger, viewReader, view), clear: () => homeDashboard.clear() },
  { name: 'planning', render: () => planningPage?.refresh(session.ledger, viewReader, view), clear: () => planningPage?.clear() },
  { name: 'categories', render: () => categoriesPage.render(), refresh: editable => categoriesPage?.refresh(editable), clear: () => categoriesPage.clear() },
  { name: 'rules', render: () => rulesPage.render(), refresh: editable => rulesPage?.refresh(editable), clear: () => rulesPage.clear() },
  { name: 'transfers', render: () => transferMatchPage.render(), refresh: editable => transferMatchPage?.refresh(editable), clear: () => transferMatchPage.clear() },
  { name: 'workbook-history', render: () => { $('sub-history').hidden = !workbookHistoryPage.available(); workbookHistoryPage.render(); }, clear: () => workbookHistoryPage.clear() },
  { name: 'insights', refresh: editable => insightsPage?.refresh(editable), clear: () => insightsPage?.clear() },
  { name: 'quality', clear: () => qualityPage?.clear() },
  { name: 'balance-check', refresh: editable => balanceCheckPage?.refresh(editable), clear: () => balanceCheckPage.clear() },
  { name: 'editors', refresh: editable => editors.refresh(editable), clear: () => editors.clear() },
  { name: 'activity-list', refresh: () => activityList.refresh(), clear: () => activityList.clear() },
  { name: 'detail', refresh: editable => detail.refresh(editable), clear: () => detail.reset({clearValues:true}) },
];
function refresh() {
  providerImportWorkflow?.refresh();
  historicalSummaryWorkflow?.refresh();
  refreshDiagnosticHistory();
  const lifecycle = persistence.lifecycle;
  const needsRecovery = ['recovery-required', 'stale-session'].includes(lifecycle?.state);
  if (needsRecovery) $('recovery-tools').open = true;
  pages.setLoaded(Boolean(session.ledger));
  const ready = session.ready(), editable = !busy && session.canEdit(), privateClass = isPrivate();
  for (const update of sourceReviewUpdates) update();
  placeLedgerEntry();
  // An action error already reported at the top is not repeated in the connect panel.
  $('connection-status-wrap').hidden = $('action-status').dataset.kind === 'error' && $('action-status').textContent === $('connection-status').textContent;
  $('welcome-panel').hidden = Boolean(session.ledger);
  $('overview-loaded').hidden = !session.ledger;
  // Until a folder is open the app offers only Open, Create, Restore and App settings (Q2, Q5).
  const startScreen = !session.ledger && !lifecycle;
  document.body.dataset.start = String(startScreen);
  $('create-ledger').disabled = busy || !configured || navigator.onLine === false || Boolean(lifecycle) || session.backupPreview || session.unverified;
  $('open-ledger').disabled = busy || !configured || navigator.onLine === false || Boolean(session.restoreExpected && session.restoreFolderId);
  $('open-ledger').textContent = lifecycle ? 'Reconnect saved copy' : 'Open a folder';
  $('position-date').disabled = busy || !session.ledger;
  for (const button of positionButtons) button.disabled = !editable;
  $('save-ledger').disabled = busy || !session.canSave();
  $('undo-last-change').disabled = $('draft-undo').disabled = busy || !session.canUndo();
  $('revert-all-changes').disabled = busy || !session.canRevertAll();
  for (const page of mountedPages()) if (page.refresh) safely(() => page.refresh(editable), `refresh-${page.name}`);
  $('reopen-ledger').disabled = busy || !ready;
  $('release-ledger').disabled = busy || navigator.onLine === false || Boolean(releaseUnavailableReason());
  const exportReady = ready && session.mode === 'saved' && Boolean(session.ledger) && !session.unverified && !session.needsReopen && !session.pendingSave;
  $('backup-draft-warning').hidden = !session.dirty;
  $('export-backup').disabled = busy || !exportReady || session.dirty;
  $('backup-save-first').disabled = busy || !session.dirty || !session.canSave();
  $('backup-saved-only').disabled = busy || !exportReady || !session.dirty;
  // Private-database backups are always encrypted in this release.
  if (privateClass && !$('backup-encrypt').checked) $('backup-encrypt').checked = true;
  $('backup-encrypt').disabled = busy || privateClass;
  $('backup-password').disabled = busy || !$('backup-encrypt').checked;
  $('backup-password-confirm').disabled = $('backup-password').disabled;
  $('backup-file').disabled = busy || Boolean(lifecycle);
  $('restore-password').disabled = busy || Boolean(lifecycle);
  $('stage-backup').disabled = busy || Boolean(lifecycle) || !$('backup-file').files?.length;
  $('restore-backup').disabled = busy || Boolean(lifecycle) || !session.backupPreview || session.dirty || session.mode !== 'preview' || session.unverified || !configured || navigator.onLine === false;
  $('verify-save-outcome').disabled = busy || navigator.onLine === false || !lifecycle || (!session.unverified && !['not-saved','different','unverifiable'].includes(session.recoveryOutcome)) || session.recoveryOutcome === 'checking';
  $('retry-save').disabled = busy || navigator.onLine === false || !lifecycle || session.recoveryOutcome !== 'not-saved';
  $('recover-ledger').disabled = busy || navigator.onLine === false || lifecycle?.state !== 'recovery-required' || !lifecycle?.coordinator?.canWrite;
  $('recover-stale').disabled = busy || navigator.onLine === false || lifecycle?.state !== 'stale-session';
  for (const button of homeButtons.values()) button.disabled = busy;
  $('transactions').setAttribute('aria-busy', String(busy));
  for (const id of ['period-month', 'period-year', 'period-lifetime', 'period-range', 'range-start', 'range-end', 'range-apply']) $(id).disabled = busy || !session.ledger;
  // The dashboard marks an arrow at the first or last reachable period as an edge.
  for (const id of ['period-prev', 'period-next']) $(id).disabled = busy || !session.ledger || $(id).dataset.edge !== 'false';
  const timing = $('operation-timing');
  if (timing) timing.textContent = operationStarted ? `${Math.floor((Date.now() - operationStarted) / 1000)}s elapsed` : '';
  let text;
  if (busy) text = 'Working and verifying. Keep this tab open.';
  else if (session.unverified || ['not-saved','different','unverifiable','checking'].includes(session.recoveryOutcome)) text = recoveryMessage();
  else if (session.backupPreview) text = session.dirty ? 'The backup preview has unsaved edits. Undo or discard them before restoring the exact backup.' : 'Validated backup preview only. Choose Restore backup to new empty folder; existing folders will not change.';
  else if (session.mode === 'preview') text = 'Backup preview only. Restore it to a new empty folder to keep it.';
  else if (session.dirty) text = `${session.stagedHistory.length} unsaved change${session.stagedHistory.length === 1 ? '' : 's'}. ${session.canSave() ? 'Save when you are ready.' : 'Saving is blocked. Reconnect and reopen before continuing.'}`;
  else if (session.needsReopen) text = 'Read-only last loaded records. Reconnect or reopen before editing.';
  else text = session.ledger ? 'All changes saved and verified.' : 'No folder open. Open a folder, create one, or restore a backup.';
  if ($('save-state').textContent !== text) $('save-state').textContent = text;
  $('save-state').dataset.state = session.unverified ? 'unverified' : session.dirty ? 'dirty' : busy ? 'busy' : 'clean';
  // One save bar, shown only when there is something to save, wait for or recover.
  const recovering = session.unverified || ['not-saved','different','unverifiable','checking'].includes(session.recoveryOutcome);
  $('draft-bar').hidden = !(busy || recovering || needsRecovery || session.dirty || (session.ledger && session.needsReopen));
  $('draft-bar').dataset.state = busy ? 'busy' : session.unverified ? 'unverified' : recovering || needsRecovery ? 'recovery' : session.dirty ? 'dirty' : 'readonly';
  $('draft-summary').textContent = busy ? 'Working. Keep this tab open.' : session.unverified ? 'Save unverified. Check Recovery in More.' : needsRecovery || recovering ? 'Recovery needed. Open More.' : session.dirty ? `${session.stagedHistory.length} unsaved change${session.stagedHistory.length === 1 ? '' : 's'}` : session.ledger && session.needsReopen ? 'Read-only. Reconnect in More to edit.' : session.ledger ? 'No unsaved changes' : 'No ledger loaded';
  refreshDraftChanges();
  // While an operation runs the bar reports progress only; there is nothing to press.
  $('save-ledger-option').hidden = busy || recovering || needsRecovery || session.mode === 'preview' || !session.dirty;
  // Undo sits beside Save so a staged change, including a delete, is one tap from reversal.
  $('draft-undo').hidden = busy || recovering || needsRecovery || !session.dirty;
  // Hide only actions that cannot apply in this mode; blocked ones keep their reason.
  for (const id of ['undo-last-change', 'revert-all-changes']) $(id + '-option').hidden = !session.ledger;
  for (const id of ['reopen-ledger', 'release-ledger']) $(id + '-option').hidden = !lifecycle;
  $('data-mode').dataset.mode = session.mode;
  $('data-mode').dataset.dataClass = persistence.dataClass;
  $('data-mode').textContent = startScreen ? 'No folder open' : privateClass
    ? (session.mode === 'preview' ? 'Private · backup preview' : session.ledger ? (session.needsReopen ? 'Private · read-only' : 'Private database') : 'Private database (not open)')
    : session.mode === 'preview' ? 'Synthetic · backup preview' : session.ledger ? (session.needsReopen ? 'Synthetic · read-only' : 'Synthetic saved copy') : 'Synthetic folder (not open)';
  explainActionAvailability();
  $('storage-format').textContent = session.mode === 'preview'
    ? 'Backup preview, not saved yet. Restoring to a new folder uses lean ledger v1. Older unsupported formats are never converted.'
    : session.ledger && session.store?.base
      ? `Last verified saved format: ${session.store.valueCodec}.${session.needsReopen ? ' Reopen to verify the current copy.' : ''}`
      : 'No saved format currently verified. New folders use lean ledger v1; older unsupported formats are never converted.';
  $('storage-deprecation-notice').hidden = session.store?.valueCodec !== 'full-snapshot-v1';
}
// Explain disabled actions where they remain discoverable, including touch and
// keyboard users. Eligibility remains enforced by the controls and handlers.
function releaseUnavailableReason() {
  const lifecycle = persistence.lifecycle;
  if (!lifecycle) return 'Open a folder before closing it.';
  if (session.restoreExpected && session.restoreFolderId) return 'Finish restore verification before closing this folder.';
  const attempt = session.pendingSave, evidence = attempt?.lifecycle?.engine?.saveAttempt;
  if (evidence?.authorityDispatched && evidence.sequence !== attempt?.priorSequence)
    return 'Verify the save outcome before closing this folder; the draft may already be saved.';
  if (lifecycle.coordinator?.canWrite !== true) return 'Nothing to close: this tab no longer holds the folder. Open a folder to continue here.';
  if (lifecycle.engine?.recoveryRequired) return 'Recover the interrupted save before closing this folder.';
  return '';
}
function explainActionAvailability() {
  const offline = navigator.onLine === false;
  const reasons = {
    'save-ledger': session.mode === 'preview' ? 'Restore this backup preview to a new empty folder instead.' : 'Open a verified saved copy and make a change before saving.',
    'undo-last-change': 'Available after you make a change.',
    'revert-all-changes': 'Available after you make a change.',
    'reopen-ledger': 'Connect to a ready saved copy before reopening it.',
    'release-ledger': releaseUnavailableReason(),
    'export-backup': session.dirty ? 'Choose Save changes, then download, or Back up saved copy only for this draft.' : 'Open and verify a saved copy before downloading its backup.',
    'backup-save-first': 'Available when an editable saved copy has unsaved changes.',
    'backup-saved-only': 'Available when a verified saved copy has unsaved changes to leave out.',
    'stage-backup': 'Close the open folder and choose a local backup file first.',
    'restore-backup': session.dirty ? 'Undo changes to the validated backup preview before restoring it.' : 'Validate a backup preview and close any open folder before restoring to a new empty folder.',
    'verify-save-outcome': 'Available when a selected session has an unresolved save outcome to check.',
    'retry-save': 'Verification must first prove this exact draft was not saved. Other outcomes cannot be retried.',
    'recover-ledger': 'Available only for an interrupted operation with retained write ownership.',
    'recover-stale': 'Open a folder handles expired heartbeats. Use this advanced fallback only if the selected session still needs recovery.'
  };
  const networkActions = new Set(['save-ledger','reopen-ledger','release-ledger','export-backup','backup-save-first','backup-saved-only','restore-backup','verify-save-outcome','retry-save','recover-ledger','recover-stale']);
  for (const [id, reason] of Object.entries(reasons)) {
    const button = $(id); button.hidden = false;
    button.setAttribute('aria-describedby', id + '-help');
    $(id + '-help').textContent = button.disabled
      ? busy ? 'Wait for the current operation to finish.' : offline && networkActions.has(id) ? 'Reconnect to the internet before using this action.' : reason
      : 'Available. ' + ({'retry-save':'Requires your explicit confirmation.', 'recover-stale':'Confirm every prior session has stopped.', 'release-ledger':'Not needed to switch devices. Clears this tab’s loaded records and unsaved edits.'}[id] || '');
  }
}
const safely = (fn, actionId) => {
  try { fn(); }
  catch (error) { showDiagnostic(error, {surface: 'workspace', target: $('action-status'), actionId, page: pages.current}); }
};
async function run(message, operation, formStatus = null, actionId = 'workspace-action') {
  if (busy) return;
  let timer = null;
  let measuredLifecycle = null;
  try {
    // Apply a queued query before an action so cancellation leaves rows and input aligned.
    if (activityList.flushSearch()) render();
    activeFormStatus = formStatus;
    // Observation only: never let metrics block an action or replace its failure.
    try { actionRequestWindow = persistence.lifecycle?.requestMetrics?.openWindow() ?? null; } catch { actionRequestWindow = null; }
    measuredLifecycle = persistence.lifecycle;
    leaveBreadcrumb({e:'action.start', actionId});
    clearDiagnostic($('action-status'));
    busy = true; operationStarted = Date.now();
    safely(refresh, actionId);
    announce(message);
    timer = setInterval(() => safely(refresh, actionId), 1000);
    const completed = await operation();
    leaveBreadcrumb({e:'action.ok', actionId});
    try {
      const publication=null; // Full-snapshot exposes request metrics, not legacy paged publication telemetry.
      const summary=successfulActionSummary({actionId,elapsedMs:Math.max(0,Date.now()-operationStarted),requests:persistence.lifecycle===measuredLifecycle?actionRequestWindow?.close():null,manifestPatches:persistence.lifecycle===measuredLifecycle?actionRequestWindow?.manifestPatches():null,publication,purposes:persistence.lifecycle===measuredLifecycle?actionRequestWindow?.purposes():null});
      if(completed===true&&summary)$('success-metrics').textContent=JSON.stringify(summary,null,2);
    }catch{/* Success observations cannot change the action outcome. */}
  }
  catch (error) {
    leaveBreadcrumb({e:'action.fail', actionId});
    const text = showDiagnostic(error, {surface: 'workspace', target: $('action-status'), actionId, page: pages.current});
    const recoveryAction = ['save-ledger','retry-save','verify-save-outcome'].includes(actionId) || (actionId === 'backup-save-first' && session.recoveryOutcome !== 'saved');
    announce(recoveryAction && session.recoveryOutcome ? recoveryMessage() : text + (session.dirty ? ' Your unsaved changes remain in this tab.' : ''), recoveryAction && session.recoveryOutcome === 'saved' ? 'success' : 'error');
  } finally {
    try { actionRequestWindow?.close(); } catch { /* observational only */ }
    actionRequestWindow = null;
    if (timer !== null) clearInterval(timer);
    busy = false; operationStarted = null;
    try { safely(refresh, actionId); } finally { activeFormStatus = null; }
  }
}
const formStatuses = { 'rule-save':'rule-form-status', 'rule-apply':'rule-form-status', 'category-add':'category-form-status', 'stage-account':'account-form-status', 'stage-balance':'position-form-status', 'stage-closure':'closure-form-status', 'stage-holdings':'holdings-form-status', 'stage-reconciliation':'reconciliation-form-status' };
const action = (id, message, callback) => $(id).addEventListener('click', () => {
  if (!$(id).disabled) return run(message, callback, formStatuses[id], id);
});
const pageContext = {$, node, document, window, pages, session, run, action, render, refresh, announce, addOptions, catalog, categoryLabel, accountName, plural, money,
  typeLabels:TYPE_LABELS, directionFor, fillParentSelect, undoOrSave:UNDO_OR_SAVE, currentMonth, getEffectiveActivities, exactSignedDecimal, isBusy, label,
  monthLabel, recordedLabel, chevron, categorySwatch, transferPath, reviewReason, postingLabel, typeName, categoryName, fillCategorySelect, chosenCategory,
  otherAccounts, moneyOut, newCategoryValue:NEW_CATEGORY, evidenceDetails, startRuleFrom:activityId => rulesPage.startFrom(activityId)};
categoriesPage = mountCategoriesPage(pageContext);
rulesPage = mountRulesPage({...pageContext, showRulesPage:() => pages.go('rules')});
transferMatchPage = mountTransferMatchPage(pageContext);
workbookHistoryPage = mountWorkbookHistoryPage(pageContext);
// Editors first: their month-filter listener may keep the old month before the list renders.
editors = mountAccountEditors({...pageContext, getView:() => view, getSelectedAccountId:() => selectedAccountId, selectStagedAccount});
activityList = mountActivityList({...pageContext, setTimeout, clearTimeout, getListView:() => listView, inspectActivity:activityId => detail.inspect(activityId),
  transferMatchCounts:() => transferMatchPage.counts()});
// The detail after the list: Escape closes an open filter panel before the detail.
detail = mountTransactionDetail({...pageContext, returnFocus:activityId => {
  if (pages.current === 'transactions') (activityList.rowButton(activityId) || $('transaction-search')).focus();
  else if (pages.current === 'overview') (homeButtons.get(activityId) || $('page-title')).focus();
  else $('page-title').focus();
}});
balanceCheckPage = mountBalanceCheckPage({...pageContext, dateLabel, openBalanceEditor:date => openBalanceEditor(date),
  openReview:(accountId, month) => openMonthInActivity(accountId, month, 'transactions'), openImport:() => pages.go('import')});
function hasUnfinishedEvidence() {
  return historicalSummaryWorkflow?.hasUnfinishedReview() || planningPage?.hasUnfinishedWork() || editors.hasUnfinished();
}
function confirmReplace(message = 'Replace your local draft with verified saved records? Unsaved corrections will be discarded only after the saved records open successfully. An unverified save may already be on Drive.') {
  if ((!session.dirty && !detail.hasUnfinished() && !hasUnfinishedEvidence()) || window.confirm(message)) return true;
  announce('Action cancelled. Your local draft is unchanged.');
  return false;
}
$('storage-migration-link').addEventListener('click', () => { $('full-snapshot-migration').open = true; });
function addOptions(select, options, selected, first) {
  select.replaceChildren();
  for (const [value, text] of [['', first], ...options]) { const option = node('option', text); option.value = value; select.append(option); }
  select.value = options.some(([value]) => value === selected) ? selected : '';
}
// Drop application-owned financial references and rendered copies only after
// verified closure. This is not a claim of browser/OS memory zeroization.
function clearLoadedWorkspace() {
  historicalSummaryWorkflow?.reset();
  for (const page of mountedPages()) if (page.clear) safely(() => page.clear(), `clear-${page.name}`);
  lastMonth = null; setRangeFormOpen(false);
  insightsKey = null;
  view = null; viewLedger = null; viewReader = null; homeView = null; positionRender = null;
  renderedPositionDate = null;
  homeButtons.clear();
  sourceReviewUpdates.length = 0; sourceReviewDrafts.clear(); sourceReviewPage = 0; sourceReviewScope = null;
  positionButtons.length = 0;
  for (const id of ['summary-cards','recent-activities','transaction-rows','review-queue','position-totals','position-accounts','holdings-accounts','detail-source','detail-history','component-rows','holdings-rows','balance-backfill-preview',
    'account-filter','month-filter','transfer-counterparty','balance-account','reconcile-account','reconcile-opening','reconcile-closing','backfill-anchor','closure-anchor','holdings-account']) $(id).replaceChildren();
  for (const id of ['summary-scope','qualification','coverage-summary','attention-count','transaction-count','filter-count','page-status','overview-review-title','review-summary','scope-period-title','scope-position-title','position-scope','position-warning','detail-title','detail-description','detail-amount','transfer-link-status', ...Object.values(formStatuses)]) $(id).textContent = '';
  for (const id of ['transaction-search','account-filter','month-filter','backup-password','backup-password-confirm','restore-password','backup-file','position-date']) $(id).value = '';
  $('sub-history').hidden = true;
  $('transfer-match-open').hidden = true; $('transfer-match-count').textContent = '';
  listView = null;
  $('review-section').hidden = true;
  $('activity-detail').hidden = true; $('transaction-table-wrap').hidden = true;
  $('empty-state').hidden = false; $('empty-state').textContent = 'No ledger loaded.';
  pages.clearDetail();
  selectedAccountId = null; selectedCoverageMonth = null; coverageHistory = null; positionReport = null; paneKey = null; pendingAccountIntent = null; accountRows.clear();
  for (const id of ['account-observations','observation-months','account-coverage','coverage-months','account-gap','account-conflict','account-evidence']) $(id).replaceChildren();
  for (const id of ['account-meta','account-balance','account-freshness','observations-range','coverage-summary-line','holdings-meta']) $(id).textContent = '';
  $('account-title').textContent = 'No account selected';
  pages.setAccountAvailable(false);
}
// The first-run steps, from an empty database to a first import. Hidden once both exist.
function renderFirstRun() {
  const {accounts, imports} = session.ledger;
  $('first-run').hidden = accounts.length > 0 && imports.length > 0;
  $('first-run-account').dataset.done = String(accounts.length > 0);
  $('first-run-import').dataset.done = String(imports.length > 0);
}
function render({ reset = false } = {}) {
  activityList.cancelSearch();
  if (!session.ledger) return;
  if (workspaceScope.accountId && !session.ledger.accounts.some(account => account.accountId === workspaceScope.accountId)) workspaceScope.accountId = '';
  if (reset) {
    positionRender = null;
    for (const id of Object.values(formStatuses)) $(id).textContent = '';
    editors.reset();
    detail.reset(); $('transaction-search').value = ''; activityList.resetFilters(); workspaceScope.accountId = '';
    // Home opens on the current calendar month, even before it has data.
    lastMonth = currentMonth(); ensurePeriodOption(lastMonth); workspaceScope.month = lastMonth;
    $('activity-detail').hidden = true; pages.clearDetail(); }
  if (viewLedger !== session.ledger) {
    const reader = createWorkspaceViewReader(session.ledger, {monthlyIndex:session.store?.monthIndex});
    viewReader = reader; viewLedger = session.ledger; homeView = null;
  }
  // The period view feeds Home, Planning and review counts. The list uses it too,
  // unless a text, date or amount search looks through every date.
  const filters = activityList.filters(), everyDate = activityList.searchesEveryDate();
  view = viewReader.view({ accountId: workspaceScope.accountId, month: workspaceScope.month, ...(everyDate ? {limit:1} : filters) });
  listView = everyDate ? viewReader.view({ accountId: workspaceScope.accountId, month: '', ...filters }) : view;
  addOptions($('account-filter'), view.accounts.map(a => [a.accountId, a.displayName]), view.scope.accountId, 'All accounts');
  if (isMonthPeriod(view.scope.month)) lastMonth = view.scope.month;
  // The select only stores the period; the period bar is its visible control.
  const periods = view.scope.month && !view.months.includes(view.scope.month) ? [view.scope.month, ...view.months] : view.months;
  addOptions($('month-filter'), periods.map(period => [period, periodLabel(period)]), view.scope.month, 'Lifetime');
  $('qualification').textContent = view.qualifications.join(' ');
  $('coverage-summary').textContent = `${view.coverage.importCount} import runs cover this period. Latest imported activity, any period: ${view.coverage.latestActivityDate || 'unavailable'}. Imported dates alone do not prove complete history.`;
  // Home uses account/month scope, independently of the Activity search,
  // review filter and page. Retain only the current Home scope so its read does
  // not evict the Activity reader's latest filtered result on every render.
  if (!homeView || homeView.scope.accountId !== view.scope.accountId || homeView.scope.month !== view.scope.month) {
    homeView = viewReader.view({accountId:view.scope.accountId, month:view.scope.month, pageSize:4});
  }
  for (const page of mountedPages()) if (page.render) safely(() => page.render(), `render-${page.name}`);
  safely(() => renderFirstRun(), 'render-first-run');
  const recent = homeView;
  homeButtons.clear(); $('recent-activities').replaceChildren();
  for (const row of recent.rows) {
    const button = node('button', undefined, 'recent-activity'); button.type = 'button';
    button.setAttribute('aria-label', `Inspect ${row.sourceDescription} on ${row.reportingDate || 'unknown date'}`);
    const copy = node('span', undefined, 'recent-copy');
    copy.append(node('strong', row.sourceDescription), node('small', `${row.accountName} · ${row.reportingDate || 'Unknown date'}`));
    const amount = node('span', undefined, 'recent-value');
    amount.append(node('strong', money(row.amountText, row.currency)), node('small', [postingLabel(row) || label(row.activityKind), row.needsReview ? 'Needs review' : ''].filter(Boolean).join(' · ')));
    button.append(copy, amount); button.addEventListener('click', () => detail.inspect(row.activityId));
    homeButtons.set(row.activityId, button); $('recent-activities').append(button);
  }
  if (!recent.rows.length) $('recent-activities').append(node('p', 'No activity in this account and period.', 'quiet-placeholder'));
  const reviewCount = view.review.activityCount + view.review.sourceCount;
  $('attention-count').textContent = String(reviewCount);
  $('attention-count').dataset.state = reviewCount ? 'due' : 'clear';
  $('transaction-count').textContent = String(listView.totalCount);
  safely(() => activityList.render(), 'render-activity');
  $('overview-review-title').textContent = reviewCount ? `${reviewCount === 1 ? 'record needs' : 'records need'} a decision in this account and period.` : 'Nothing to review here. Coverage still needs separate reconciliation.';
  $('review-summary').textContent = `${view.review.activityCount} activities need review in this account and period. ${view.review.sourceCount} source observations await a decision. Unknown investment activity remains excluded from known totals.`;
  $('review-queue').replaceChildren();
  safely(() => renderSourceReviews(), 'render-source-reviews');
  // Source rows waiting for match/keep/reject belong with the Needs review list.
  $('review-section').hidden = !$('review-only').checked || (view.review.sourceCount === 0 && reviewCount > 0);
  if (!reviewCount && !$('review-queue').children.length) {
    const empty = node('article', undefined, 'review-empty');
    const link = node('a', 'Check balances against your bank →', 'inline-action'); link.href = '#position';
    empty.append(node('h3', 'No decisions waiting'), node('p', 'Nothing is unresolved in this account and period. A balance check shows whether any transaction is missing.'), link);
    $('review-queue').append(empty);
  }
  safely(() => renderPosition(), 'render-position');
  const accountTitle = view.scope.accountId ? view.accounts.find(account => account.accountId === view.scope.accountId)?.displayName : 'All accounts';
  $('scope-period-title').textContent = accountTitle;
  $('scope-position-title').textContent = `${accountTitle} · As of ${$('position-date').value}`;
  safely(refresh, 'render-refresh');
  safely(() => activityList.applyFocus(), 'render-focus');
}
function resolveHoldings(card, account) {
  if (!account.holdings?.reasons.includes('conflicting-holdings')) return;
  card.append(node('p', 'Conflicting holdings statements: inspect each candidate before selecting one.'));
  const reason = node('input'); reason.type = 'text'; reason.setAttribute('aria-label', `Holdings selection reason for ${account.displayName}`); card.append(reason);
  const events = (session.ledger.positionEvents || []).filter(event => event.eventType === 'holdings-snapshot' && event.accountId === account.accountId && event.effectiveDate === account.holdings.effectiveDate);
  for (const event of events) {
    card.append(evidenceDetails(`Inspect holdings candidate: ${event.source.reference}`, () => event));
    const button = node('button', `Select holdings: ${event.source.reference}`); button.type = 'button'; positionButtons.push(button); card.append(button);
    button.addEventListener('click', () => {
      if (busy || !session.canEdit()) return;
      if (!reason.value.trim()) { announce('Explain why this holdings statement is supported.', 'error'); reason.focus(); return; }
      return run('Recording holdings evidence selection locally.', async () => {
        session.recordPosition({type:'holdings-resolution', accountId:account.accountId, effectiveDate:event.effectiveDate, selectedEventId:event.eventId, candidateEventIds:events.map(item => item.eventId), reason:reason.value.trim()});
        render(); announce('Holdings statement chosen. All candidate statements remain in the audit history.', 'success');
      }, null, 'select-holdings-evidence');
    });
  }
}
// Accounts: institution-grouped list on the left, one account's detail on the
// right (a pushed page on narrow screens). The list and the detail render only
// when their inputs change, so unfinished decisions survive search and filters.
function accountHistory(asOf) {
  if (coverageHistory?.ledger !== session.ledger || coverageHistory.asOf !== asOf) {
    coverageHistory = {ledger:session.ledger, asOf, ...buildCoverageHistory(session.ledger, {asOf})};
  }
  return coverageHistory;
}
function renderPosition() {
  if (!workspaceScope.positionDate) workspaceScope.positionDate = currentDate();
  const scopeKey = [workspaceScope.positionDate, view.scope.accountId, view.scope.month].join('|');
  if (positionRender?.ledger === session.ledger && positionRender.scopeKey === scopeKey) return;
  positionRender = {ledger:session.ledger, scopeKey};
  renderedPositionDate = workspaceScope.positionDate;
  const asOf = workspaceScope.positionDate;
  const position = viewReader.position({asOf, accountId:view.scope.accountId});
  const history = accountHistory(asOf);
  positionReport = position; positionGeneration++;
  // One line: known net worth per currency, then whether it is complete and why not.
  // The scope bar above already states the as-of date and account scope.
  $('position-scope').replaceChildren();
  position.currencies.forEach((subtotal, index) => {
    const scoped = position.accounts.filter(account => account.currency === subtotal.currency);
    const value = scoped.length && !scoped.some(account => account.balance !== null) ? null : subtotal.knownNetWorth;
    if (index) $('position-scope').append(node('span', ' · '));
    $('position-scope').append(node('span', `${subtotal.complete ? 'Net worth' : 'Known net worth'}${position.currencies.length > 1 ? ' ' + subtotal.currency : ''} `), node('strong', money(value, subtotal.currency)));
  });
  if (!position.currencies.length) $('position-scope').append(node('span', 'No accounts in scope'));
  else $('position-scope').append(node('span', position.complete ? ' · every balance current' : ` · partial: ${position.reasons.map(reason => POSITION_REASONS[reason] || label(reason)).join('; ')}`, position.complete ? 'position-summary-state' : 'position-summary-state warn-text'));
  $('position-warning').dataset.state = position.complete ? 'complete' : 'incomplete';
  $('position-warning').textContent = position.complete
    ? 'Every balance in scope is current within 35 days. Balances are dated observations, not live values.'
    : `Incomplete position: ${position.reasons.map(reason => POSITION_REASONS[reason] || label(reason)).join('; ')}. Known subtotals are not complete net worth.`;
  $('position-totals').replaceChildren();
  for (const subtotal of position.currencies) for (const [key, title] of [['knownAssets', 'Known assets'], ['knownLiabilities', 'Known liabilities'], ['knownNetWorth', 'Known net worth']]) {
    const card = node('article', undefined, 'metric-card');
    const scoped = position.accounts.filter(account => account.currency === subtotal.currency);
    const relevant = key === 'knownNetWorth' ? scoped : scoped.filter(account => account.role === (key === 'knownAssets' ? 'asset' : 'liability'));
    const value = relevant.length && !relevant.some(account => account.balance !== null) ? null : subtotal[key];
    card.append(node('p', `${title} · ${subtotal.currency}`, 'metric-label'), node('p', money(value, subtotal.currency), 'metric-value'), node('p', subtotal.complete ? '' : 'Partial subtotal', 'metric-note'));
    $('position-totals').append(card);
  }
  if (!position.currencies.length) $('position-totals').append(node('p', 'Position unavailable: no accounts in scope.'));
  // Institutions in a stable order; each header says how far its imports reach.
  const imports = institutionCoverage(session.ledger);
  $('position-accounts').replaceChildren(); accountRows.clear();
  for (const institutionId of [...new Set([...Object.keys(INSTITUTIONS), ...position.accounts.map(account => account.institutionId)])]) {
    const accounts = position.accounts.filter(account => session.ledger.accounts.find(item => item.accountId === account.accountId)?.institutionId === institutionId);
    if (!accounts.length) continue;
    const group = node('section', undefined, 'account-group'), head = node('div', undefined, 'account-group-head');
    const headingId = `institution-${institutionId}`, heading = node('h3', INSTITUTIONS[institutionId] || label(institutionId)); heading.id = headingId;
    group.setAttribute('aria-labelledby', headingId);
    const coverage = imports.get(institutionId), attention = accounts.filter(account => account.reasons.length).length;
    const meta = node('p', coverage ? `Imports through ${dateLabel(coverage.through)}` : 'No imports yet', 'account-group-meta');
    if (attention) { const flag = node('span', ` · ${attention} need${attention === 1 ? 's' : ''} attention`, 'warn-text'); meta.append(flag); }
    head.append(heading, meta); group.append(head);
    const list = node('ul', undefined, 'account-rows');
    for (const account of accounts) {
      const cells = history.byAccount.get(account.accountId) || [], fresh = freshness(account), counts = coverageCounts(cells);
      const item = node('li'), row = node('button', undefined, 'account-row'); row.type = 'button';
      const copy = node('span', undefined, 'account-row-copy');
      const qualifier = node('small', `${ACCOUNT_TYPES[account.accountType] || label(account.accountType)} · ${fresh.short ?? fresh.text}`, fresh.warn ? 'warn-text' : '');
      copy.append(node('strong', account.displayName), qualifier);
      const balance = node('span', money(account.balance, account.currency) + (account.role === 'liability' && account.balance !== null ? ' owed' : ''), 'account-row-balance');
      if (account.balance === null) balance.dataset.state = 'unavailable';
      row.append(copy, miniStrip(cells, node), balance, node('span', `Coverage: ${counts.reconciled} of ${counts.total} months checked${counts.fix ? `, ${counts.fix} need a fix` : ''}.`, 'visually-hidden'));
      row.addEventListener('click', () => selectAccount(account.accountId, {navigate:true}));
      accountRows.set(account.accountId, row); item.append(row); list.append(item);
    }
    group.append(list); $('position-accounts').append(group);
  }
  if (pendingAccountIntent === 'investment') {
    const investment = firstInvestment(position);
    if (investment) { selectedAccountId = investment.accountId; selectedCoverageMonth = null; }
    pendingAccountIntent = null;
  }
  // Keep the selection while it stays in scope; otherwise open the account that most needs attention.
  if (!position.accounts.some(account => account.accountId === selectedAccountId)) {
    selectedAccountId = (position.accounts.find(account => account.reasons.length) || position.accounts[0])?.accountId ?? null;
    selectedCoverageMonth = null;
  }
  pages.setAccountAvailable(selectedAccountId !== null);
  // With no account yet, the only next step on this page is adding one.
  if (!session.ledger.accounts.length) $('add-account').open = true;
  const options = session.ledger.accounts.map(account => [account.accountId, account.displayName]);
  addOptions($('balance-account'), options, $('balance-account').value || selectedAccountId || '', 'Choose account');
  addOptions($('reconcile-account'), session.ledger.accounts.filter(account => STATEMENT_TYPES.includes(account.accountType)).map(account => [account.accountId, account.displayName]), $('reconcile-account').value, 'Choose account');
  addOptions($('holdings-account'), session.ledger.accounts.filter(account => INVESTMENT.includes(account.accountType)).map(account => [account.accountId, account.displayName]), $('holdings-account').value, 'Choose investment account');
  editors.syncAccounts();
  renderAccountPane();
}
function selectStagedAccount(accountId) {
  if (!accountId || accountId === selectedAccountId) return;
  selectedAccountId = accountId; selectedCoverageMonth = null; paneKey = null;
}
function selectAccount(accountId, {navigate = false} = {}) {
  if (accountId !== selectedAccountId) {
    if (editors.unfinishedAccountEvidence() && !window.confirm('Switch account and clear the unfinished evidence form? Unsaved changes stay unchanged.')) return false;
    editors.clearAccountEvidence();
    selectedAccountId = accountId; selectedCoverageMonth = null;
    renderAccountPane();
  }
  if (navigate && narrowAccounts()) pages.openAccount();
  return true;
}
function renderAccountPane() {
  const account = positionReport?.accounts.find(item => item.accountId === selectedAccountId);
  for (const [id, row] of accountRows) { if (id === selectedAccountId) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current'); }
  const key = `${positionGeneration}|${selectedAccountId}`;
  if (paneKey === key) return;
  paneKey = key;
  positionButtons.length = 0;
  $('account-pane').hidden = !account;
  for (const id of ['account-observations','observation-months','account-coverage','coverage-months','account-gap','account-conflict','holdings-accounts','account-evidence']) $(id).replaceChildren();
  if (!account) return;
  const ledgerAccount = session.ledger.accounts.find(item => item.accountId === account.accountId);
  const history = accountHistory(positionReport.asOf), cells = history.byAccount.get(account.accountId) || [];
  const fresh = freshness(account), counts = coverageCounts(cells);
  $('account-meta').textContent = `${INSTITUTIONS[ledgerAccount.institutionId] || label(ledgerAccount.institutionId)} · ${ACCOUNT_TYPES[account.accountType] || label(account.accountType)} · ${account.role === 'liability' ? 'Liability' : account.role === 'asset' ? 'Asset' : 'Unknown scope'}`;
  $('account-title').textContent = account.displayName;
  $('account-balance').textContent = money(account.balance, account.currency);
  $('account-balance').dataset.state = account.balance === null ? 'unavailable' : 'known';
  // Always say how old the balance is on the as-of date; stale means more than 35 days.
  const age = account.balance === null || account.ageDays === null ? '' : account.ageDays === 0 ? ' · dated on the as-of day' : ` · ${plural(account.ageDays, 'day')} before the as-of date${account.stale ? ', stale after 35' : ''}`;
  $('account-freshness').textContent = `${account.role === 'liability' && account.balance !== null ? 'Amount owed · ' : ''}${fresh.text}${age}`;
  $('account-freshness').dataset.state = fresh.warn ? 'warn' : 'ok';
  // Observations and coverage share the same twelve month columns.
  const observations = balanceObservations(session.ledger, account.accountId, {from:history.months[0] + '-01', to:positionReport.asOf});
  selectedCoverageMonth = cells.some(cell => cell.month === selectedCoverageMonth) ? selectedCoverageMonth : mostUrgentMonth(cells);
  const known = observations.filter(item => item.amountText !== null);
  $('observations-range').textContent = !observations.length ? 'None in 12 months'
    : `${plural(observations.length, 'date')}${known.length > 1 ? ` · ${money(known.reduce((a, b) => compareDecimal(a.amountText, b.amountText) <= 0 ? a : b).amountText, account.currency)} to ${money(known.reduce((a, b) => compareDecimal(a.amountText, b.amountText) >= 0 ? a : b).amountText, account.currency)}` : ''}`;
  observationPlot($('account-observations'), observations, {node, months:history.months, money, currency:account.currency, selected:selectedCoverageMonth});
  stripLabels($('observation-months'), history.months, node);
  coverageStrip($('account-coverage'), cells, {node, selected:selectedCoverageMonth, onSelect:month => selectCoverageMonth(month)});
  stripLabels($('coverage-months'), history.months, node);
  $('coverage-summary-line').textContent = `${counts.reconciled} of ${counts.total} checked${counts.fix ? ` · ${counts.fix} need${counts.fix === 1 ? 's' : ''} a fix` : ''}`;
  renderCoverageGap(account, cells, observations);
  if (account.status === 'conflict') renderBalanceConflict(account);
  balanceCheckPage.render(ledgerAccount);
  const cashAccount = CASH_TYPES.includes(account.accountType);
  $('balance-backfill').hidden = !cashAccount;
  editors.keepPreviewFor(account.accountId);
  addOptions($('backfill-anchor'), cashAccount ? balanceEvents(session.ledger, account.accountId).filter(event => event.basis !== 'derived')
    .map(event => [event.eventId, `${dateLabel(event.effectiveDate)} · ${money(event.amountText, event.currency)}`]) : [], $('backfill-anchor').value, 'Choose a bank balance');
  const investment = INVESTMENT.includes(account.accountType);
  $('account-holdings').hidden = !investment; $('holdings-editor').hidden = !investment;
  if (investment) renderAccountHoldings(account);
  // Editors act on the selected account unless an unfinished form is already open for another account.
  if (!editors.unfinishedAccountEvidence()) {
    editors.chooseAccount('balance-account', account.accountId);
    if (investment) editors.chooseAccount('holdings-account', account.accountId);
  }
  const zeros = balanceEvents(session.ledger, account.accountId).filter(event => /^0(?:\.0+)?$/.test(event.amountText));
  addOptions($('closure-anchor'), zeros.map(event => [event.eventId, `${event.effectiveDate} · ${event.amountText} · ${event.source.reference}`]), $('closure-anchor').value, zeros.length ? 'Choose zero-balance evidence' : 'No zero balance recorded');
  const records = (session.ledger.positionEvents || []).filter(event => event.accountId === account.accountId);
  $('account-evidence').append(evidenceDetails(`Evidence records (${records.length})`, () => (session.ledger.positionEvents || []).filter(event => event.accountId === account.accountId)));
  refresh();
}
function selectCoverageMonth(month) {
  selectedCoverageMonth = month;
  const account = positionReport?.accounts.find(item => item.accountId === selectedAccountId);
  if (!account) return;
  const history = accountHistory(positionReport.asOf), cells = history.byAccount.get(account.accountId) || [];
  markSelected($('account-coverage'), month); markColumn($('account-observations'), history.months, month);
  renderCoverageGap(account, cells, balanceObservations(session.ledger, account.accountId, {from:history.months[0] + '-01', to:positionReport.asOf}));
}
// The selected month: what is true, why, and the next step that would close the gap.
function renderCoverageGap(account, cells, observations) {
  const cell = cells.find(item => item.month === selectedCoverageMonth), box = $('account-gap');
  box.replaceChildren();
  if (!cell) return;
  box.dataset.state = cell.state;
  const end = monthEnd(cell.month), before = new Date(cell.month + '-01T00:00:00Z'); before.setUTCDate(0);
  const opening = before.toISOString().slice(0, 10);
  box.append(node('h4', `${monthLong(cell.month)} · ${COVERAGE_STATES[cell.state]}${cell.partial ? ' so far' : ''}`));
  const notes = cell.state === 'reconciled' ? [CASH_TYPES.includes(account.accountType) ? 'Your imports add up exactly to the change in the bank’s balances around this month.' : 'The statement reconciles this month.']
    : cell.state === 'none' ? [observations.some(item => item.date.startsWith(cell.month))
      ? 'No import covers this month’s activity. The dated balance below is its only evidence; missing activity stays unknown, not zero.'
      : 'No import or balance covers this month. Missing months stay unknown, not zero.']
    : cell.reasons.map(reason => COVERAGE_REASONS[reason] || label(reason));
  if (cell.partial) notes.push(`The month is not over as of ${dateLabel(positionReport.asOf)}.`);
  const list = node('ul', undefined, 'gap-reasons');
  for (const note of [...new Set(notes)]) list.append(node('li', note));
  box.append(list);
  const inMonth = observations.filter(item => item.date.startsWith(cell.month));
  for (const item of inMonth) box.append(node('p', `Balance on ${dayLabel(item.date)}: ${item.conflict ? 'conflicting evidence, no value' : `${money(item.amountText, account.currency)} · ${item.basis === 'statement' ? 'statement' : item.basis === 'derived' ? 'estimate' : 'bank app or manual'}`}`, 'gap-observation'));
  if (cell.state === 'reconciled') return;
  // Next steps, most fundamental first: settle conflicting evidence, bring in the
  // month's activity (cash accounts import it), add bank balances on both sides
  // of the month, then review in Activity. Investments and loans use statements.
  const steps = [], dated = balanceEvents(session.ledger, account.accountId);
  const has = date => dated.some(event => event.effectiveDate === date);
  const cash = CASH_TYPES.includes(account.accountType);
  const independent = dated.filter(event => event.basis !== 'derived').map(event => event.effectiveDate);
  const needsImport = cash && cell.reasons.includes('missing-declared-coverage') && !cell.observed;
  if (account.status === 'conflict' && observations.some(item => item.conflict && item.date.startsWith(cell.month)))
    steps.push(['Choose the supported balance', () => $('account-conflict').querySelector?.('input')?.focus()]);
  if (needsImport) steps.push(['Import a CSV', () => pages.go('import')]);
  if (cash) {
    if (!independent.some(date => date <= opening)) steps.push([`Add the ${dayLabel(opening)} balance`, () => openBalanceEditor(opening)]);
    if (!cell.partial && !independent.some(date => date >= end)) steps.push([`Add the ${dayLabel(end)} balance`, () => openBalanceEditor(end)]);
    else if (!cell.partial && independent.some(date => date <= opening)) steps.push(['See the balance check', () => $('balance-check-heading').scrollIntoView?.({block:'start'})]);
  } else {
    if (!cell.partial && !has(end)) steps.push([`Add ${dayLabel(end)} closing balance`, () => openBalanceEditor(end)]);
    if (!has(opening)) steps.push([`Add ${dayLabel(opening)} opening balance`, () => openBalanceEditor(opening)]);
  }
  if (cell.reasons.some(reason => ['unresolved-source-observation','pending-activity','unresolved-activity-lifecycle','unknown-activity-amount','missing-refund-posted-date','unknown-source-date'].includes(reason)))
    steps.push([`Review ${monthShortName(cell.month)} in Activity`, () => openMonthInActivity(account.accountId, cell.month, 'transactions')]);
  if (!cash && !cell.partial && has(end) && has(opening) && (cell.reasons.includes('reconciliation-required') || cell.reasons.some(reason => ['balance-discrepancy','superseded-balance-anchors','conflicting-balance-anchors'].includes(reason))))
    steps.push([`Check the ${monthShortName(cell.month)} statement`, () => openMonthInActivity(account.accountId, cell.month, 'reconciliation')]);
  steps.splice(3);
  if (!steps.length) return;
  const actions = node('div', undefined, 'gap-actions');
  steps.forEach(([text, act], index) => {
    const button = node('button', text, index === 0 ? 'primary-button' : 'secondary-button'); button.type = 'button';
    button.addEventListener('click', () => { if (!busy) act(); });
    actions.append(button);
  });
  box.append(actions);
}
const monthShortName = month => new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', {month:'long', timeZone:'UTC'});
function openBalanceEditor(date) {
  const editor = $('balance-editor'); editor.open = true;
  editors.chooseAccount('balance-account', selectedAccountId);
  // Prefill the date unless the owner has already started typing this record.
  if (!$('balance-amount').value.trim() && !$('balance-source').value.trim()) $('balance-date').value = date;
  $('balance-basis').value = 'statement';
  refresh(); $('balance-amount').focus();
}
// Reconciliation and review stay in Activity; this sets that page's month and account.
function openMonthInActivity(accountId, month, destination) {
  const priorMonth = view?.scope.month || '';
  if (!Array.from($('month-filter').children).some(option => option.value === month)) {
    const option = node('option', monthLabel(month)); option.value = month; $('month-filter').append(option);
  }
  $('month-filter').value = month;
  if (!editors.changeScope('month-filter', priorMonth)) return;
  workspaceScope.month = month;
  if (destination === 'reconciliation') editors.chooseAccount('reconcile-account', accountId);
  // Review keeps the owner's account scope: it sets the period and the Needs review
  // filter only, so returning to Accounts shows the same accounts as before.
  else { $('review-only').checked = true; activityList.firstPage(); }
  render(); pages.go(destination);
  announce(destination === 'reconciliation' ? `Reconciling ${monthLabel(month)}. The activity period is now ${monthLabel(month)}.`
    : `Showing ${monthLabel(month)} activity that needs review. The account scope is unchanged.`, 'info');
}
function renderBalanceConflict(account) {
  const card = node('article', undefined, 'account-conflict-card');
  card.append(node('h4', 'Conflicting balances'), node('p', `Evidence for ${dateLabel(account.balanceDate)} disagrees, so this balance is excluded until you choose the supported record and say why.`));
  const rationale = node('input'); rationale.type = 'text'; rationale.setAttribute('aria-label', `Selection reason for ${account.displayName}`); rationale.maxLength = 300; rationale.placeholder = 'Why is this record supported?';
  card.append(rationale);
  // One row per candidate record: what it says, where it came from, and the choice.
  const list = node('ul', undefined, 'conflict-candidates'); card.append(list);
  for (const event of balanceEvents(session.ledger, account.accountId).filter(event => account.candidateEventIds.includes(event.eventId))) {
    const reference = event.source?.reference || 'No reference', amount = money(event.amountText, account.currency);
    const row = node('li', undefined, 'conflict-candidate'), copy = node('span', undefined, 'conflict-candidate-copy');
    copy.append(node('strong', amount), node('small', `${event.basis === 'statement' ? 'Statement' : event.basis === 'derived' ? 'Estimate' : 'Bank app or manual'} · ${reference}`));
    const button = node('button', 'Use this balance', 'secondary-button'); button.type = 'button'; positionButtons.push(button);
    button.setAttribute('aria-label', `Use ${amount} from ${reference}`);
    row.append(copy, button, evidenceDetails('Inspect source', () => event));
    list.append(row);
    button.addEventListener('click', () => {
      if (busy || !session.canEdit()) return;
      if (!rationale.value.trim()) { announce('Explain why this balance evidence is supported.', 'error'); rationale.focus(); return; }
      return run('Recording an auditable balance selection.', async () => {
        session.recordPosition({type:'balance-resolution', accountId:account.accountId, effectiveDate:event.effectiveDate, selectedEventId:event.eventId, candidateEventIds:account.candidateEventIds, reason:rationale.value.trim()});
        render(); announce('Balance chosen. The other balance stays in the history. Save changes to keep it.', 'success');
      }, null, 'select-balance-evidence');
    });
  }
  $('account-conflict').append(card);
}
function renderAccountHoldings(account) {
  const card = node('article', undefined, 'holdings-card');
  card.append(node('h4', `${account.displayName} holdings`, 'visually-hidden'));
  const holdings = account.holdings;
  $('holdings-meta').textContent = holdings ? `${holdings.scope === 'complete' ? 'Complete' : 'Partial'} statement, ${dateLabel(holdings.effectiveDate)}${holdings.stale ? ' · stale' : ''}` : '';
  if (!holdings) card.append(node('p', 'No dated holdings evidence. Transaction rows are not holdings.', 'quiet-placeholder'));
  else {
    const list = node('ul', undefined, 'holding-rows');
    for (const holding of holdings.holdings) {
      const item = node('li'), copy = node('span');
      copy.append(node('strong', holding.symbol), node('small', `${label(holding.assetType)} · ${holding.quantity} units`));
      item.append(copy, node('span', money(holding.valueText, account.currency), 'holding-value'));
      list.append(item);
    }
    card.append(list);
    const reasons = holdings.reasons.filter(reason => reason !== 'partial-holdings');
    card.append(node('p', reasons.length ? reasons.map(reason => COVERAGE_REASONS[reason] || label(reason)).join(' ') : 'Supports the account balance. Never added to it again.', reasons.length ? 'holdings-note warn-text' : 'holdings-note'));
    card.append(evidenceDetails('Inspect dated holdings and valuation', () => account.holdings));
  }
  resolveHoldings(card, account);
  $('holdings-accounts').append(card);
}
// Source review is part of the same in-memory draft and explicit-save path.
// Pagination bounds DOM work without hiding the remaining source evidence.
// Needs review offers Match transfers when any row has a suggested other side.
function renderSourceReviews() {
  sourceReviewUpdates.length = 0;
  const scope = JSON.stringify([view.scope.accountId, view.scope.month]);
  if (sourceReviewScope !== scope) { sourceReviewPage = 0; sourceReviewScope = scope; }
  const unresolved = view.sourceReviews.map(row => session.ledger.observations.find(o => o.observationId === row.observationId));
  const latest = new Map();
  for (const decision of session.ledger.reviewDecisions) latest.set(decision.observationId, decision);
  const resolved = session.ledger.observations.filter(o => o.resolved && latest.has(o.observationId) &&
    (!view.scope.accountId || o.accountId === view.scope.accountId) &&
    (!view.scope.month || !o.candidate.effectiveDate || (o.candidate.effectiveDate >= view.scope.start && o.candidate.effectiveDate <= view.scope.end)));
  const entries = [...unresolved, ...resolved];
  if (!entries.length) return;
  const pagesCount = Math.ceil(entries.length / 10);
  sourceReviewPage = Math.min(sourceReviewPage, pagesCount - 1);
  const status = node('p', `Source decisions: page ${sourceReviewPage + 1} of ${pagesCount}. ${unresolved.length} unresolved and ${resolved.length} resolved. Search does not filter this queue.`);
  $('review-queue').append(status);
  const navigation = node('div', undefined, 'storage-actions');
  for (const [text, delta] of [['Previous source page', -1], ['Next source page', 1]]) {
    const button = node('button', text); button.type = 'button';
    const update = () => { button.disabled = busy || sourceReviewPage + delta < 0 || sourceReviewPage + delta >= pagesCount; };
    sourceReviewUpdates.push(update); update();
    button.addEventListener('click', () => { if (!button.disabled) { sourceReviewPage += delta; render(); } });
    navigation.append(button);
  }
  $('review-queue').append(navigation);
  const effective = getEffectiveActivities(session.ledger);
  for (const observation of entries.slice(sourceReviewPage * 10, sourceReviewPage * 10 + 10)) {
    const item = node('article', undefined, 'review-item');
    item.dataset.observationId = observation.observationId;
    const candidate = observation.candidate;
    item.append(node('h3', candidate.sourceDescription || 'Source observation', 'review-title'),
      node('p', `Row ${observation.rowOrdinal} · ${candidate.effectiveDate || 'Unknown date'} · ${label(observation.reasonCode)} · ${observation.resolved ? 'Resolved' : 'Needs review'}`, 'review-meta'),
      evidenceDetails('Inspect retained source evidence', () => ({sourceFields: observation.sourceFields, candidate})));
    const draft = sourceReviewDrafts.get(observation.observationId) ?? {rationale:'', currency:'', targetId:''};
    const saveDraft = () => {
      if (draft.rationale || draft.currency || draft.targetId) sourceReviewDrafts.set(observation.observationId, draft);
      else sourceReviewDrafts.delete(observation.observationId);
    };
    const rationaleLabel = node('label', 'Reason for this decision');
    const rationale = node('textarea'); rationale.value = draft.rationale; rationaleLabel.append(rationale); item.append(rationaleLabel);
    const help = node('p', '', 'field-help'); item.append(help);
    const actions = node('div', undefined, 'storage-actions');
    const controls = [];
    const act = (text, callback, available = () => true) => {
      const button = node('button', text); button.type = 'button';
      const update = () => { button.disabled = busy || !session.canEdit() || !rationale.value.trim() || !available(); };
      controls.push(update); sourceReviewUpdates.push(update); update();
      button.addEventListener('click', () => {
        if (button.disabled) return;
        return run('Applying the decision.', () => {
          callback(rationale.value.trim()); sourceReviewDrafts.delete(observation.observationId); render(); refresh();
          announce('Decision applied. Save changes to keep it.', 'success');
        });
      });
      actions.append(button);
    };
    if (observation.resolved) {
      const decision = latest.get(observation.observationId);
      item.append(evidenceDetails('Inspect latest review decision', () => decision));
      act('Reverse source decision', reason => session.reverseSourceReview({reviewDecisionId: decision.reviewDecisionId, rationale: reason}));
      help.textContent = 'Enter a reason to reverse this decision. Later dependent changes may prevent reversal; they are never discarded.';
    } else {
      const valid = candidate.valid !== false && isCalendarDate(candidate.effectiveDate);
      const missingCurrency = candidate.errorCode === 'missing-currency' && ['missing-currency','review-decision-reversed'].includes(observation.reasonCode);
      const currency = node('input'); currency.type = 'text'; currency.maxLength = 3; currency.value = draft.currency;
      if (missingCurrency) {
        const currencyLabel = node('label', 'Confirmed currency from source evidence (three-letter code)');
        currencyLabel.append(currency); item.append(currencyLabel);
        currency.addEventListener('input', () => { draft.currency = currency.value; saveDraft(); controls.forEach(update => update()); });
        sourceReviewUpdates.push(() => {currency.disabled = busy || !session.canEdit();});
      }
      const targetLabel = node('label', 'Existing activity to match (same account and currency)');
      const target = node('select'); addOptions(target, effective.filter(a => a.active && a.accountId === observation.accountId && a.currency === candidate.currency)
        .map(a => [a.activityId, `${a.effectiveDate || 'Unknown date'} · ${a.sourceDescription} · ${exactSignedDecimal(a) ?? 'Unknown amount'}`]), draft.targetId, 'Choose a matching activity');
      targetLabel.append(target); item.append(targetLabel);
      act('Keep as a separate activity', reason => session.reviewSource({observationId: observation.observationId, action:'keep-separate', rationale:reason, currency:missingCurrency ? currency.value.trim() : null}), () => valid || (missingCurrency && /^[A-Z]{3}$/.test(currency.value.trim()) && isCalendarDate(candidate.effectiveDate)));
      act('Match selected activity', reason => session.reviewSource({observationId:observation.observationId, action:'match', activityId:target.value, rationale:reason}), () => valid && Boolean(target.value));
      act('Reject source row', reason => session.reviewSource({observationId:observation.observationId, action:'reject', rationale:reason}));
      target.addEventListener('change', () => { draft.targetId = target.value; saveDraft(); controls.forEach(update => update()); });
      sourceReviewUpdates.push(() => {target.disabled = busy || !session.canEdit();});
      help.textContent = missingCurrency ? 'Inspect source evidence, enter its explicit currency and a reason before keeping this row. No currency is inferred.' : valid ? 'Enter a reason. Matching also requires a target; incompatible amounts are rejected without changing the draft.' : 'Malformed rows cannot be accepted or matched. Inspect the retained evidence, then explicitly reject the row with a reason or import a corrected export.';
    }
    const decisionHelp = help.textContent;
    sourceReviewUpdates.push(() => { help.textContent = busy ? 'Wait for the current operation to finish.' : !session.canEdit() ? 'Reopen or recover an editable session before making a decision. ' + decisionHelp : decisionHelp; });
    rationale.addEventListener('input', () => { draft.rationale = rationale.value; saveDraft(); controls.forEach(update => update()); });
    sourceReviewUpdates.push(() => {rationale.disabled = busy || !session.canEdit();});
    item.append(actions); $('review-queue').append(item);
  }
}

function evidenceDetails(title, read) {
  const details = node('details'), summary = node('summary', title);
  details.append(summary);
  let loaded = false;
  details.addEventListener('toggle', () => {
    if (!details.open || loaded) return;
    details.append(node('pre', JSON.stringify(read(), null, 2))); loaded = true;
  });
  return details;
}
$('position-date').addEventListener('change', () => { if (!busy && session.ledger) { if (!isCalendarDate($('position-date').value)) { $('position-date').value = renderedPositionDate; announce('Choose a valid position date.', 'error'); return; } render(); } });
// The folder title chooses the class (owner decision, 2026-11-27). A folder whose
// title contains "synthetic" gets the invented 2025 year; any other new folder is
// an empty private database, never seeded with invented data.
action('create-ledger', 'Creating a copy in a new empty folder. Keep this tab open.', async () => {
  if ((session.dirty || detail.hasUnfinished() || hasUnfinishedEvidence()) && !window.confirm('Create a new folder and replace the records in this tab? Your unsaved changes are discarded only after the new copy is verified.')) return;
  const navigationRevision = pages.revision;
  await persistence.createNewCopy(async dataClass => dataClass === 'synthetic'
    ? freshYearLedger ?? (await createSyntheticFinancialYear()).ledger
    : createLedger({dataClass:'production'}));
  render({ reset: true }); if (pages.revision === navigationRevision) pages.go('overview');
  if (!isPrivate()) { announce('Synthetic folder created with the invented 2025 year and independently verified. Use invented data only in it.', 'success'); return true; }
  announce('Private database created in the new folder and independently verified. Add accounts and import supported CSV files, then save.', 'success'); return true;
});
action('open-ledger', 'Opening and verifying your saved copy. This can take time while retained history is checked.', async () => {
  if (!confirmReplace()) return;
  const navigationRevision = pages.revision;
  await persistence.open(); render({ reset: true }); if (pages.revision === navigationRevision) pages.go('overview'); announce('Saved canonical records opened and verified. Browse locally; nothing is saved until you choose Save changes.', 'success'); return true;
});
async function saveWorkspaceChanges() {
  const reviewedLedger = session.ledger, lifecycle = persistence.lifecycle, folderId = lifecycle?.folderId;
  await persistence.save();
  if (lifecycle && lifecycle === persistence.lifecycle && lifecycle.folderId === folderId) {
    historicalSummaryWorkflow?.adoptVerifiedSave(reviewedLedger,session.ledger);
  }
}
action('save-ledger', 'Saving changes and independently verifying the saved records. Keep this tab open.', async () => {
  await saveWorkspaceChanges(); render(); announce('Changes saved and independently verified. You can keep browsing or close the storage session.', 'success'); return true;
});
function recoveryMessage() {
  return ({checking:'Checking what reached Drive. Your draft remains in this tab; keep it open.',saved:'Your draft was found saved and verified. No retry is needed.', 'not-saved':'The save was conclusively not published. Your draft is preserved. Retry only with the explicit confirmation below.',different:'Drive contains different saved records. Your draft is preserved. Do not retry blindly; review the saved copy first.',unverifiable:'The save outcome could not be verified. Your draft is preserved. Recheck when connected; do not retry blindly.'})[session.recoveryOutcome] || 'Save unverified. Your draft remains in this tab. Verify the save outcome before retrying.';
}
async function downloadBackup({excludeStaged=false,saveFirst=false}={}) {
  try {
    const encrypted=$('backup-encrypt').checked, password=encrypted?$('backup-password').value:undefined;
    if (encrypted && !password) fail('backup-password-required');
    if (encrypted && password !== $('backup-password-confirm').value) fail('backup-password-mismatch');
    if (isPrivate() && !encrypted) fail('backup-password-required');
    if (!encrypted && !window.confirm('Download an unencrypted backup? This file contains readable synthetic financial data. Keep it private.')) { announce('Backup cancelled. No file was downloaded.'); return; }
    if (saveFirst) await saveWorkspaceChanges();
    const bytes=await persistence.exportBackup({password,excludeStaged});
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));
    const link=node('a');link.href=url;link.download=isPrivate()?'finance-tracker-private-backup.json':'finance-tracker-synthetic-backup.json';
    document.body.append(link);
    try {link.click();} finally {link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    announce('Backup download requested. Check your downloads and keep the file safe.'+(excludeStaged?' Unsaved changes were left out; they are still in this tab.':''),'success');return true;
  } finally {$('backup-password').value='';$('backup-password-confirm').value='';}
}
$('backup-encrypt').addEventListener('change',()=>{if (!$('backup-encrypt').checked) {$('backup-password').value='';$('backup-password-confirm').value='';}refresh();});
$('backup-file').addEventListener('change',()=>{refresh();});
if (productionReleased) $('release-classes').textContent = 'This release can open a private database · Only the approved build, account and folder may hold real data';
action('export-backup','Verifying the saved copy and preparing a local backup.',()=>downloadBackup());
action('backup-saved-only','Verifying the saved copy. Unsaved changes will be left out.',()=>downloadBackup({excludeStaged:true}));
action('backup-save-first','Saving changes before preparing a verified backup. Keep this tab open.',()=>downloadBackup({saveFirst:true}));
action('stage-backup','Checking the local backup. No folder is selected or written.',async()=>{
  try {
    if (!confirmReplace('Replace this tab’s local draft with the validated backup preview? Unsaved edits will be discarded only after validation succeeds. Saved folders will not change.')) return;
    const file=$('backup-file').files?.[0];if (!file) return;
    if (!Number.isSafeInteger(file.size)||file.size<1||file.size>FULL_SNAPSHOT_BACKUP_LIMITS.archiveBytes) fail('byte-limit');
    const bytes=new Uint8Array(await file.arrayBuffer());
    await persistence.importBackup(bytes,{password:$('restore-password').value || undefined});
    $('backup-file').value='';render({reset:true});
    announce('Backup checked and opened as a preview. Review the preview, then choose Restore backup to new empty folder. No Drive write has occurred.','success');return true;
  } finally {$('restore-password').value='';}
});
action('restore-backup','Restoring the validated preview to a new empty folder and verifying it. Keep this tab open.',async()=>{
  if (!detail.confirmDiscard()) return;
  await persistence.restoreBackupToNewCopy();render({reset:true});
  announce(`Backup restored to a new ${isPrivate() ? 'private' : 'synthetic'} copy and independently verified. The original folder was not changed.`, 'success'); return true;
});
action('verify-save-outcome','Checking what reached Drive. Your draft stays in this tab.',async()=>{
  await persistence.resolveUncertainSave();render();
  // Surface why a recheck could not verify (report-safe code, kept in Recent problems).
  if(session.recoveryOutcome==='unverifiable'&&session.recoveryCause)fail(session.recoveryCause);
  announce(recoveryMessage(),session.recoveryOutcome==='saved'?'success':'info');
});
action('retry-save','Preparing an explicitly confirmed retry of the verified unsaved draft.',async()=>{
  if (!window.confirm('Drive verification found that this draft was not saved. Retry saving this exact draft now?')) {announce('Retry cancelled. Your draft is unchanged.');return;}
  await persistence.retryUncertainSave({confirm:true});render();announce(recoveryMessage(),session.recoveryOutcome==='saved'?'success':'info');
});
action('reopen-ledger', 'Reopening and verifying saved records. No new financial commit is made.', async () => {
  if (!confirmReplace()) return;
  await persistence.reopen(); render({ reset: true }); announce('Saved records reopened and verified.', 'success'); return true;
});
// With unsaved changes the save bar opens their list. In a recovery state it
// leads straight to the recovery actions.
function refreshDraftChanges() {
  const listable = $('draft-bar').dataset.state === 'dirty' && session.stagedHistory.length > 0;
  if (!listable) draftChangesOpen = false;
  const link = $('draft-status-link');
  if (listable) { link.setAttribute('role', 'button'); link.setAttribute('aria-expanded', String(draftChangesOpen)); }
  else { link.removeAttribute('role'); link.removeAttribute('aria-expanded'); }
  $('draft-changes-hint').hidden = !listable;
  $('draft-changes-hint').textContent = draftChangesOpen ? 'Hide' : 'Show';
  $('draft-changes').hidden = !draftChangesOpen;
  // Describe only when the list is open and the ledger changed since it was drawn.
  if (!draftChangesOpen || draftChangesFor === session.ledger) return;
  draftChangesFor = session.ledger;
  const list = $('draft-changes-list'); list.replaceChildren();
  for (const step of session.stagedChanges()) {
    const item = node('li', undefined, 'draft-change');
    item.append(node('strong', step.title));
    if (step.details.length) {
      const details = node('ul');
      for (const line of step.details) details.append(node('li', line));
      item.append(details);
    }
    list.append(item);
  }
}
$('draft-status-link').addEventListener('click', event => {
  if ($('draft-bar').dataset.state === 'dirty' && session.stagedHistory.length) {
    event.preventDefault?.(); draftChangesOpen = !draftChangesOpen; draftChangesFor = null; refreshDraftChanges(); return;
  }
  if (!['unverified', 'recovery'].includes($('draft-bar').dataset.state)) return;
  event.preventDefault?.(); pages.go('storage'); $('recovery-tools').open = true;
  $('recovery-tools').scrollIntoView?.({block:'start'});
  if (!$('verify-save-outcome').disabled) $('verify-save-outcome').focus();
});
action('release-ledger', 'Closing this folder in this tab.', async () => {
  if ((session.dirty || detail.hasUnfinished() || hasUnfinishedEvidence()) && !window.confirm('Close this folder without saving? After verified closure, loaded records and unsaved edits will be cleared from this tab. Saved Drive records are unchanged.')) { announce('Cancelled. Your unsaved changes and the open folder are unchanged.'); return; }
  await persistence.release(); clearLoadedWorkspace(); announce('Folder closed. Loaded records, unsaved edits and this tab’s access token were cleared. This does not erase browser or device traces.', 'success');
});
action('recover-ledger', 'Recovering the interrupted transaction. Your local draft stays in this tab.', async () => {
  await persistence.recover(); announce('Recovery finished. Reopen saved records to verify what was saved before making another change.');
});
action('recover-stale', 'Checking stale-session recovery.', async () => {
  if (!window.confirm(`Confirm every prior tab and device using this ${isPrivate() ? 'private' : 'synthetic'} folder has stopped. Recover this stale session?`)) { announce('Recovery cancelled. The stopped session has not been recovered.'); return; }
  await persistence.recover({ stale: true }); announce('Session recovered. Reopen saved records before editing.');
});
async function undoLastChange() {
  session.undoLastStagedChange(); render();
  detail.reshow();
  announce('Last change undone. No saved records were changed.', 'success');
}
action('undo-last-change', 'Undoing the last change. No Drive write.', undoLastChange);
action('draft-undo', 'Undoing the last change. No Drive write.', undoLastChange);
action('revert-all-changes', 'Discarding all unsaved changes. No Drive write.', async () => {
  if (!window.confirm('Discard all unsaved changes and return to the last verified saved copy or original preview? Saved records will not change.')) {
    announce('Cancelled. Your unsaved changes are unchanged.'); return;
  }
  session.revertAllStagedChanges(); render();
  detail.reshow();
  announce('All unsaved changes discarded. No saved records were changed.', 'success');
});
window.addEventListener('beforeunload', event => { if (busy || session.dirty || detail.hasUnfinished() || hasUnfinishedEvidence()) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('offline', () => { providerImportWorkflow?.reset(); historicalSummaryWorkflow?.reset(); persistence.invalidate(); refresh(); announce('Offline. Loaded records remain visible; saved-copy edits and saves are blocked. Reconnect and reopen after returning online.'); });
window.addEventListener('online', refresh);
providerImportWorkflow = mountProviderImportWorkflow({
  root: $('provider-import-workflow'),
  getLedger: () => session.ledger,
  canStage: () => !busy && session.canEdit(),
  getUnavailableReason: () => {
    if (busy || session.busy) return 'Wait for the current workspace or storage action to finish.';
    if (!session.ledger) return 'Open or create a folder before importing.';
    if (navigator.onLine === false) return 'Reconnect before changing a saved ledger.';
    if (session.needsReopen) return 'Reopen the saved ledger before importing another file.';
    if (session.unverified) return 'Verify or recover the saved ledger before importing.';
    if (!session.canEdit()) return 'The current workspace session is read-only. Reopen or recover it before making changes.';
    return null;
  },
  stageImport: proposal => session.stageCanonicalImport(proposal),
  onStaged: () => {
    render();
    refresh();
    const filed = session.lastImportFiledCount ? ` Rules filed ${plural(session.lastImportFiledCount, 'transaction')}.` : '';
    const posted = session.lastImportPostedCount ? ` ${plural(session.lastImportPostedCount, 'Fidelity row')} confirmed as posted on ${session.lastImportPostedCount === 1 ? 'its' : 'their'} Run Date.` : '';
    announce(`Transactions imported.${filed}${posted} Review flagged rows, then choose Save when ready.`, 'success');
  }
});
historicalSummaryWorkflow = mountHistoricalMonthlySummaryWorkflow({
  root: $('historical-summary-workflow'),
  getLedger: () => session.ledger,
  isActive: () => pages.current === 'storage',
  getUnavailableReason: () => {
    if (busy || session.busy) return 'Wait for the current workspace or storage action to finish.';
    if (!session.ledger) return 'Open your saved data before adding history.';
    if (session.unverified) return 'Verify the save outcome before adding history.';
    if (session.needsReopen) return 'Reconnect and reopen the verified ledger before adding history.';
    if (!session.canEdit()) return 'This ledger is read-only. Reopen it before adding history.';
    return null;
  },
  getFileReviewUnavailableReason: () => isPrivate() ? 'File review is for invented test data only. Use History migration to add history to your private database.' : null,
  stageSummaries: proposal => session.stageHistoricalSummaries(proposal),
  stageReconciliation: proposal => session.stageHistoricalReconciliation(proposal),
  onStaged: message => { render(); refresh(); announce(message,'success'); },
  migration: {
    root: $('history-migration'), homeLink: $('home-migration-link'),
    getSavedLedger: () => session.baselineLedger,
    isActive: () => pages.current === 'migration'
  }
});
planningPage = mountPlanning({document, root: $('planning-root'), homeRoot: $('home-budget'), money, monthLabel,
  isActive: () => pages.current === 'planning',
  getUnavailableReason: () => {
    if (busy || session.busy) return 'Wait for the current workspace or storage action to finish.';
    if (!session.ledger) return 'Open your saved data before changing budgets.';
    if (navigator.onLine === false) return 'Reconnect before changing a saved ledger.';
    if (session.unverified) return 'Verify the save outcome before changing budgets.';
    if (session.needsReopen) return 'Reconnect and reopen the verified ledger before changing budgets.';
    if (!session.canEdit()) return 'This ledger is read-only. Reopen it before making changes.';
    return null;
  },
  stage: (commands, message) => { session.recordPlanning(commands); render(); refresh(); announce(message, 'success'); },
  onChooseMonth: month => choosePeriod(month),
  // A projection gap opens that account's month in Accounts, where its next steps are.
  onOpenAccount: (accountId, month) => openAccountIssue(accountId, month)});
// Opens one account in Accounts, at a month when the issue names one.
function openAccountIssue(accountId, month, {openBalanceEditor = false} = {}) {
  pages.go('position');
  if (!positionReport?.accounts.some(account => account.accountId === accountId)) {
    if (!session.ledger?.accounts.some(account => account.accountId === accountId)) return;
    workspaceScope.accountId = '';
    render();
  }
  if (!selectAccount(accountId, {navigate:true})) return;
  if (month) { selectedCoverageMonth = month; paneKey = null; renderAccountPane(); }
  if (openBalanceEditor) {
    $('balance-editor').open = true;
    editors.chooseAccount('balance-account', accountId);
    refresh();
    $('balance-amount').focus?.();
  }
}
function stageInsight(finding, dismissed) {
  if (busy || !session.canEdit()) return;
  void run(dismissed ? 'Dismissing the finding.' : 'Showing the finding again.', () => {
    session.recordPlanning({type:'insight-dismissal', insightKey:finding.key, fingerprint:finding.fingerprint, dismissed});
    render();
    announce((dismissed ? 'Finding moved to Dismissed. It returns if its inputs change.' : 'Finding shown again.') + UNDO_OR_SAVE, 'success');
  }, null, dismissed ? 'insight-dismiss' : 'insight-restore');
}
insightsPage = mountInsightsPage({$, node, money, monthLabel, dateLabel,
  onDismiss: finding => stageInsight(finding, true),
  onRestore: finding => stageInsight(finding, false),
  onOpenCategory: (categoryId, month) => {
    if (busy || !session.ledger) return;
    if (!choosePeriod(month)) return;
    activityList.showCategory(categoryId); workspaceScope.accountId = '';
    render(); pages.go('transactions');
  },
  onOpenActivity: activityId => detail.inspect(activityId),
  onOpenMonth: month => { if (!choosePeriod(month, 'transactions')) return; workspaceScope.accountId = ''; render(); },
  onOpenPlanning: () => pages.go('planning')});
qualityPage = mountDataQuality({$, node, money, monthLabel, dateLabel,
  onOpenAccount: openAccountIssue,
  onImport: () => pages.go('import')});
// Prepare only invented data ahead of the click so OAuth starts within the
// user's create-button gesture, without awaiting fixture generation first.
createSyntheticFinancialYear().then(recipe => { freshYearLedger = recipe.ledger; refresh(); }).catch(error => {
  $('connection-status').textContent = showDiagnostic(error, {surface: 'workspace', target: $('connection-status'), page: pages.current});
});
// A failed load is retried when the browser reports it is back online or the page is shown again.
let preparing = false;
function prepareStorage() {
  // pageshow also fires on first load, so one failure must not be reported twice.
  if (configured || preparing) return;
  preparing = true;
  persistence.prepare().then(() => { configured = true; refresh(); }).catch(error => {
    configured = false;
    $('connection-status').textContent = showDiagnostic(error, {surface: 'workspace', target: $('connection-status'), page: pages.current});
    refresh();
  }).finally(() => { preparing = false; });
}
prepareStorage();
window.addEventListener('online', prepareStorage);
window.addEventListener('pageshow', prepareStorage);
detail.showFields(); refresh();
