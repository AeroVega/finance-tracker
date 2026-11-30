/* Data quality across accounts: net worth with its completeness, and one list of
   stale balances, stale or missing imports, coverage gaps and months that need a
   fix. Pure functions over the validated ledger and the existing position and
   coverage rules; nothing here reads storage or the DOM. See docs/DESIGN.md#home.

   A missing balance is never counted as zero. A stale balance is counted at its
   last dated value and named. Net worth is a complete total only when the
   position report has no reason to withhold it (Q53). */
import {buildFinancialPosition} from './financial-position.mjs';
import {buildCoverageHistory} from './account-history.mjs';
import {coverageIntervals, CASH_CHECK_TYPES} from './balance-check.mjs';
import {INVESTMENT_TYPES} from './financial-position-contract.mjs';

export const STALE_DAYS = 35;
// Accounts that a supported CSV import feeds. Loans and other accounts have manual balances only.
const IMPORTED_TYPES = new Set([...CASH_CHECK_TYPES, ...INVESTMENT_TYPES]);
const KIND_ORDER = ['balance', 'import', 'coverage', 'reconciliation'];
const days = (later, earlier) => Math.round((Date.parse(later) - Date.parse(earlier)) / 86400000);

/** How one account enters net worth, in words a reader can check. */
function netWorthEntry(account) {
  if (account.balance === null) return {counted:false, state:account.status === 'conflict' ? 'conflict' : 'missing'};
  if (account.stale) return {counted:true, state:'stale'};
  if (account.reasons.length) return {counted:true, state:'qualified'};
  return {counted:true, state:'current'};
}

export function buildDataQuality(ledger, {today}) {
  const position = buildFinancialPosition(ledger, {asOf:today});
  const open = position.accounts.filter(account => account.status !== 'closed');
  const netWorth = position.currencies.map(item => ({
    // With no dated balance at all there is no subtotal to show: unavailable, never $0.
    currency:item.currency, complete:item.complete,
    amount:item.complete ? item.netWorth : open.some(account => account.currency === item.currency && account.balance !== null) ? item.knownNetWorth : null,
    knownAssets:item.knownAssets, knownLiabilities:item.knownLiabilities,
    accounts:open.filter(account => account.currency === item.currency && account.reasons.length)
      .map(account => ({accountId:account.accountId, name:account.displayName, balanceDate:account.balanceDate,
        ageDays:account.ageDays, reasons:[...account.reasons], ...netWorthEntry(account)}))
  }));

  const issues = [];
  for (const account of open) {
    const base = {accountId:account.accountId, accountName:account.displayName, accountType:account.accountType};
    if (account.balance === null) issues.push({...base, kind:'balance', state:account.status === 'conflict' ? 'conflict' : 'missing',
      balanceDate:account.balanceDate, fix:'balance'});
    else if (account.stale) issues.push({...base, kind:'balance', state:'stale', balanceDate:account.balanceDate, ageDays:account.ageDays, fix:'balance'});
    else if (account.reasons.includes('stale-derived-balance')) issues.push({...base, kind:'balance', state:'estimate-outdated', balanceDate:account.balanceDate, fix:'balance'});
  }

  const history = buildCoverageHistory(ledger, {asOf:today});
  for (const account of open) {
    if (!IMPORTED_TYPES.has(account.accountType)) continue;
    const base = {accountId:account.accountId, accountName:account.displayName, accountType:account.accountType};
    const intervals = coverageIntervals(ledger, account.accountId);
    const end = intervals.at(-1)?.end ?? null;
    if (!end) issues.push({...base, kind:'import', state:'none', fix:'import'});
    else if (days(today, end) > STALE_DAYS) issues.push({...base, kind:'import', state:'stale', through:end, ageDays:days(today, end), fix:'import'});
    const cells = history.byAccount.get(account.accountId) ?? [];
    // A gap sits between covered months. Months after the last coverage are the
    // import-freshness question above.
    const first = cells.findIndex(cell => cell.state !== 'none'), last = cells.findLastIndex(cell => cell.state !== 'none');
    const gaps = first < 0 ? [] : cells.slice(first, last + 1).filter(cell => cell.state === 'none').map(cell => cell.month);
    if (gaps.length) issues.push({...base, kind:'coverage', months:gaps, month:gaps.at(-1), fix:'account'});
  }
  for (const account of open) {
    const cells = history.byAccount.get(account.accountId) ?? [];
    // One issue per account: the months that need a fix, latest first, and their reasons.
    const broken = cells.filter(cell => cell.state === 'needs-fix').reverse();
    if (broken.length) issues.push({accountId:account.accountId, accountName:account.displayName, accountType:account.accountType,
      kind:'reconciliation', months:broken.map(cell => cell.month), month:broken[0].month,
      reasons:[...new Set(broken.flatMap(cell => cell.reasons))].filter(reason => !['reconciliation-required', 'missing-declared-coverage'].includes(reason)),
      fix:'account'});
  }
  issues.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.accountName.localeCompare(b.accountName, 'en')
    || String(b.month ?? '').localeCompare(String(a.month ?? '')));
  return {asOf:today, netWorth, issues, empty:!position.accounts.length};
}
