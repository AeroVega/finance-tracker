/* Balance check: does the imported activity explain the change between two
   balances the bank reported?

   Every pair of consecutive independent balances (statement, provider or
   manual, never a derived estimate) for a checking, savings or credit card
   account forms one check. A check matches when declared coverage reaches every
   day after the first balance through the second, nothing in that stretch is
   unresolved, and the posted movement equals the change exactly. Each day
   inside a matching check is checked; see docs/FINANCIAL_POSITION.md.

   Quiet periods are the owner's statement that an account had no transactions
   on certain days. They count as declared coverage, like an import run, and a
   later withdrawal removes them. Pure functions over the canonical ledger; no
   storage or DOM. */
import {getEffectiveActivities} from './canonical-import.mjs';
import {isCalendarDate, exactSignedDecimal} from './import-reconciliation.mjs';
import {addExact, negateExact, equalExact, selectBalance} from './financial-position-contract.mjs';

export const CASH_CHECK_TYPES = Object.freeze(['checking', 'savings', 'credit-card']);
// Posted evidence owns balance movement; refund activity dates cannot substitute
// for missing posting evidence. Other source-effective dates remain the fallback.
export const movementDate = activity => activity.activityKind === 'refund' ? activity.postedDate : activity.postedDate ?? activity.effectiveDate;
export function shiftDay(date, days) {
  const value = new Date(date + 'T00:00:00.000Z'); value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
const eventsFor = ledger => ledger.positionEvents ?? [];

/** Quiet periods for one account that no later withdrawal removed. */
export function quietPeriods(ledger, accountId) {
  const events = eventsFor(ledger);
  const withdrawn = new Set(events.filter(event => event.eventType === 'quiet-period-withdrawal').map(event => event.quietPeriodEventId));
  return events.filter(event => event.eventType === 'quiet-period' && event.accountId === accountId && !withdrawn.has(event.eventId));
}

/** Active declarations contradicted by an effective or posting date. */
export function contradictedQuietPeriods(ledger, accountId, activities) {
  return quietPeriods(ledger, accountId).filter(period => activities.some(activity =>
    [activity.effectiveDate, movementDate(activity)].some(date => date && date >= period.start && date <= period.end)));
}

/** Declared coverage for one account, from import runs and quiet periods, merged into sorted disjoint intervals. */
export function coverageIntervals(ledger, accountId) {
  const intervals = [
    ...ledger.imports.filter(run => run.accountId === accountId).map(run => run.declaredCoverage),
    ...quietPeriods(ledger, accountId).map(event => ({start:event.start, end:event.end}))
  ].sort((a, b) => a.start.localeCompare(b.start));
  const merged = [];
  for (const interval of intervals) {
    const prior = merged.at(-1);
    if (!prior || interval.start > shiftDay(prior.end, 1)) merged.push({start:interval.start, end:interval.end});
    else if (interval.end > prior.end) prior.end = interval.end;
  }
  return merged;
}

/** The days from start through end that no interval covers, as inclusive ranges. */
export function uncoveredRanges(intervals, start, end) {
  const gaps = [];
  let next = start;
  for (const interval of intervals) {
    if (interval.end < next) continue;
    if (interval.start > end) break;
    if (interval.start > next) gaps.push({start:next, end:shiftDay(interval.start, -1) < end ? shiftDay(interval.start, -1) : end});
    if (interval.end >= end) return gaps;
    next = shiftDay(interval.end, 1);
  }
  if (next <= end) gaps.push({start:next, end});
  return gaps;
}

// One independent balance per date. A same-date conflict is kept as a conflict
// anchor so the checks on both sides of it stay blocked until it is resolved.
function independentBalances(ledger, accountId) {
  const events = eventsFor(ledger);
  const dates = [...new Set(events.filter(event => event.eventType === 'balance-snapshot' && event.accountId === accountId && event.basis !== 'derived')
    .map(event => event.effectiveDate))].sort();
  const result = [];
  for (const date of dates) {
    const selection = selectBalance(events, accountId, date);
    if (selection.conflict) { result.push({date, conflict:true, amountText:null, eventId:null, basis:null, reference:null}); continue; }
    const chosen = selection.candidates.find(event => event.basis !== 'derived' && equalExact(event.amountText, selection.selected.amountText));
    if (!chosen) continue;
    result.push({date, conflict:false, amountText:chosen.amountText, eventId:chosen.eventId, basis:chosen.basis, reference:chosen.source?.reference ?? null});
  }
  return result;
}

const cache = new WeakMap();
/**
 * The balance checks for one account, oldest first.
 * Each check: {from, to, start, end, status: 'matches' | 'off' | 'blocked', difference, movement, gaps, reasons, pendingCount}.
 * `difference` is the first balance plus posted movement minus the second balance, or null when it cannot be calculated.
 */
export function buildBalanceChecks(ledger, accountId) {
  let perLedger = cache.get(ledger);
  if (!perLedger) { perLedger = new Map(); cache.set(ledger, perLedger); }
  if (perLedger.has(accountId)) return perLedger.get(accountId);
  const account = ledger.accounts.find(item => item.accountId === accountId);
  const supported = Boolean(account) && CASH_CHECK_TYPES.includes(account.accountType);
  const balances = supported ? independentBalances(ledger, accountId) : [];
  const intervals = supported ? coverageIntervals(ledger, accountId) : [];
  const activities = supported ? getEffectiveActivities(ledger).filter(activity => activity.accountId === accountId && activity.active) : [];
  const contradicted = supported ? contradictedQuietPeriods(ledger, accountId, activities) : [];
  const observations = supported ? ledger.observations.filter(observation => observation.accountId === accountId) : [];
  const unknownSourceDate = observations.some(observation => !isCalendarDate(observation.candidate.effectiveDate) ||
    (observation.candidate.postedDate != null && !isCalendarDate(observation.candidate.postedDate)));
  const undatedRefund = activities.some(activity => movementDate(activity) === null);
  const inRange = (date, start, end) => isCalendarDate(date) && date >= start && date <= end;
  const checks = [];
  for (let index = 1; index < balances.length; index++) {
    const from = balances[index - 1], to = balances[index];
    const start = shiftDay(from.date, 1), end = to.date, reasons = [];
    if (from.conflict || to.conflict) reasons.push('conflicting-balance');
    const gaps = uncoveredRanges(intervals, start, end);
    if (gaps.length) reasons.push('coverage-gap');
    if (unknownSourceDate) reasons.push('unknown-source-date');
    if (undatedRefund) reasons.push('missing-refund-posted-date');
    if (observations.some(observation => !observation.resolved && ['review', 'rejected'].includes(observation.disposition) &&
      [observation.candidate.effectiveDate, observation.candidate.postedDate].some(date => inRange(date, start, end)))) reasons.push('unresolved-source-observation');
    const moving = activities.filter(activity => inRange(movementDate(activity), start, end));
    if (moving.some(activity => ['unknown', 'reversed'].includes(activity.lifecycleStatus))) reasons.push('unresolved-activity-lifecycle');
    const pendingCount = moving.filter(activity => activity.lifecycleStatus === 'pending').length;
    let movement = '0';
    for (const activity of moving) {
      if (!['posted', 'corrected'].includes(activity.lifecycleStatus)) continue;
      const value = exactSignedDecimal(activity);
      if (value === null || activity.currency !== account.currency) { reasons.push('unknown-activity-amount'); continue; }
      movement = addExact(movement, account.accountType === 'credit-card' ? negateExact(value) : value);
    }
    if (contradicted.some(period => period.start <= end && period.end >= start)) reasons.push('quiet-period-contradicted');
    const unique = [...new Set(reasons)];
    const difference = from.conflict || to.conflict || unique.includes('unknown-activity-amount') ? null
      : addExact(addExact(from.amountText, movement), negateExact(to.amountText));
    const status = unique.length ? 'blocked' : equalExact(difference, '0') ? 'matches' : 'off';
    checks.push({from, to, start, end, status, difference, movement, gaps, reasons:unique, pendingCount});
  }
  const result = {accountId, supported, balances, checks};
  perLedger.set(accountId, result);
  return result;
}

/** True when matching checks cover every day from start through end. */
export function checkedThrough(checks, start, end) {
  const matching = checks.filter(check => check.status === 'matches').map(check => ({start:check.start, end:check.end}));
  return uncoveredRanges(matching, start, end).length === 0;
}

/**
 * The exact balance at the end of `date`: a bank balance on that date, or one
 * calculated inside a matching check from its first balance plus posted movement.
 * Inside a matching check the calculation is exact, because the imports explain
 * the whole stretch. Null anywhere else; a balance is never rolled forward
 * outside a check.
 */
export function balanceOnDate(ledger, accountId, date) {
  const {balances, checks} = buildBalanceChecks(ledger, accountId);
  const exact = balances.find(balance => balance.date === date);
  if (exact) return exact.conflict ? null : exact.amountText;
  const check = checks.find(item => item.status === 'matches' && item.from.date < date && date < item.to.date);
  if (!check) return null;
  const account = ledger.accounts.find(item => item.accountId === accountId);
  let amount = check.from.amountText;
  for (const activity of getEffectiveActivities(ledger)) {
    if (activity.accountId !== accountId || !activity.active || !['posted', 'corrected'].includes(activity.lifecycleStatus)) continue;
    const moved = movementDate(activity);
    if (!isCalendarDate(moved) || moved < check.start || moved > date) continue;
    const value = exactSignedDecimal(activity);
    amount = addExact(amount, account.accountType === 'credit-card' ? negateExact(value) : value);
  }
  return amount;
}
