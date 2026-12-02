/* Insights read model: the four owner-confirmed finding types (Q47 to Q51), with
   fixed thresholds. Pure functions over the validated ledger, the workspace
   reader and the reviewed historical summaries; nothing here reads storage or
   the DOM. See docs/DESIGN.md#insights.

   Every comparison reviews the last completed calendar month against the three
   months before it, using Home's one-source-per-month figures. A month without
   data withholds the finding instead of counting as zero. Findings are ranked by
   dollar impact and the page shows at most five that are not dismissed. A
   dismissal names the finding's inputs, so a finding whose inputs change shows
   again. */
import {getEffectiveActivities, reportActivityContribution} from './canonical-import.mjs';
import {insightDismissals} from './planning-contract.mjs';
import {buildCashProjection} from './cash-projection.mjs';
import {averageOf, scale} from './budget-report.mjs';
import {evidenceBasis, resolveMonth, hasData, savingsRate, shiftMonth, addExact, subtractExact, signOf,
  NOT_BROKEN_DOWN} from './home-period-report.mjs';

export const INSIGHT_LIMIT = 5;
export const COMPARED_MONTHS = 3;
// Fixed thresholds (Q51). A category moves by at least a quarter of its average
// and by at least 50 currency units. A savings rate moves by at least 5 points.
export const CATEGORY_SHARE_DIVISOR = 4;
export const CATEGORY_MINIMUM = '50';
export const SAVINGS_POINTS = 5;
// The projection's one-off rule: at least a quarter of the usual monthly flow.
export const LARGE_DIVISOR = 4;
const POSTED = new Set(['posted', 'corrected']);
const absolute = value => value.startsWith('-') ? value.slice(1) : value;
const atLeast = (value, floor) => signOf(subtractExact(value, floor)) >= 0;
const times = (value, count) => Array.from({length:count}).reduce(sum => addExact(sum, value), '0');
const descriptionKey = activity => String(activity.normalizedDescription ?? activity.sourceDescription ?? '').trim().toLowerCase();
const sum = values => values.reduce((total, value) => addExact(total, value), '0');

function categoryFindings({month, row, prior}) {
  const findings = [];
  const keys = new Map();
  for (const item of [row, ...prior].flatMap(value => value.categories)) {
    if (item.key.startsWith('\u0000')) continue;
    const known = keys.get(item.key);
    if (!known || (known.categoryId === undefined && item.categoryId !== undefined)) keys.set(item.key, item);
  }
  const amountIn = (value, key) => value.categories.find(item => item.key === key)?.spending ?? '0';
  for (const [key, item] of keys) {
    const now = amountIn(row, key), months = prior.map(value => ({month:value.month, spending:amountIn(value, key), source:value.source}));
    const average = averageOf(months.map(value => value.spending), COMPARED_MONTHS);
    const change = subtractExact(now, average), size = absolute(change);
    if (!signOf(change) || !atLeast(size, CATEGORY_MINIMUM) || !atLeast(times(size, CATEGORY_SHARE_DIVISOR), average)) continue;
    findings.push({type:'category', key:`category|${month}|${key}`, fingerprint:`${now}|${average}`, impact:size,
      month, label:item.label, categoryId:item.categoryId ?? null, now, average, change, months, source:row.source});
  }
  return findings;
}

function savingsFinding({month, row, prior}) {
  const rate = savingsRate(row.income, row.spending);
  const income = sum(prior.map(value => value.income)), spending = sum(prior.map(value => value.spending));
  const usual = savingsRate(income, spending);
  if (rate.state !== 'rate' || usual.state !== 'rate') return {withheld:'savings-not-applicable'};
  const points = rate.tenths - usual.tenths;
  if (Math.abs(points) < SAVINGS_POINTS * 10) return {};
  // Dollar impact: what this month saved against saving at the usual rate.
  const expected = scale(row.income, usual.tenths, 1000);
  const impact = absolute(subtractExact(subtractExact(row.income, row.spending), expected));
  return {finding:{type:'savings', key:`savings|${month}`, fingerprint:`${row.income}|${row.spending}|${income}|${spending}`, impact,
    month, rate:rate.tenths, usual:usual.tenths, points, income:row.income, spending:row.spending,
    months:prior.map(value => ({month:value.month, income:value.income, spending:value.spending, source:value.source})), source:row.source}};
}

function largeFindings({ledger, basis, month, prior}) {
  const accounts = new Map(ledger.accounts.map(account => [account.accountId, account]));
  const effective = getEffectiveActivities(ledger).filter(activity => activity.active && POSTED.has(activity.lifecycleStatus) &&
    ['income', 'spending'].includes(activity.activityKind) && (!basis.accountId || activity.accountId === basis.accountId));
  const usual = {income:averageOf(prior.map(value => value.income), COMPARED_MONTHS), spending:averageOf(prior.map(value => value.spending), COMPARED_MONTHS)};
  const earlier = new Set(prior.map(value => value.month));
  // A description in every one of the three earlier months is a regular payment, not unusual.
  const seen = new Map();
  for (const activity of effective) {
    const at = activity.effectiveDate?.slice(0, 7);
    if (!earlier.has(at)) continue;
    const key = descriptionKey(activity);
    if (key) seen.set(key, (seen.get(key) ?? new Set()).add(at));
  }
  const findings = [];
  for (const activity of effective) {
    if (activity.effectiveDate?.slice(0, 7) !== month) continue;
    const contribution = reportActivityContribution(activity, accounts.get(activity.accountId), basis.currency);
    if (contribution.reason) continue;
    const direction = activity.activityKind === 'income' ? 'income' : 'spending';
    const amount = absolute(contribution[direction]), average = usual[direction];
    if (signOf(average) <= 0 || !atLeast(times(amount, LARGE_DIVISOR), average)) continue;
    if ((seen.get(descriptionKey(activity))?.size ?? 0) >= COMPARED_MONTHS) continue;
    findings.push({type:'large', key:`large|${activity.activityId}`, fingerprint:`${amount}|${average}`, impact:amount,
      month, direction, activityId:activity.activityId, accountId:activity.accountId, date:activity.effectiveDate,
      description:activity.sourceDescription ?? '', amount, average,
      months:prior.map(value => ({month:value.month, amount:value[direction], source:value.source}))});
  }
  return findings;
}

function cashRiskFinding({ledger, today}) {
  const projection = buildCashProjection({ledger, today});
  if (projection.status !== 'ready') return {withheld:'projection-blocked'};
  if (!projection.negative) return {};
  const {lowest, negative} = projection;
  return {finding:{type:'cash-risk', key:'cash-risk', fingerprint:`${projection.startDate}|${projection.startBalance}|${projection.average.net}`,
    impact:absolute(lowest.balance), currency:projection.currency, startDate:projection.startDate, startBalance:projection.startBalance,
    averageNet:projection.average.net, months:projection.months, firstNegative:negative, lowest,
    // A falling average makes the shortfall sustained; otherwise it is temporary.
    sustained:signOf(projection.average.net) < 0, projection:projection.projection}};
}

/** Compare impacts: larger first, then a stable order by key. */
const byImpact = (a, b) => signOf(subtractExact(b.impact, a.impact)) || a.key.localeCompare(b.key);

/**
 * All findings for the last completed month before `today` (YYYY-MM-DD), with
 * the shown five, the dismissed ones and the reasons any type was withheld.
 */
export function buildInsights({ledger, history, view, reader, today, checkedMonth = null}) {
  const month = shiftMonth(today.slice(0, 7), -1);
  const earlier = Array.from({length:COMPARED_MONTHS}, (_, i) => shiftMonth(month, i - COMPARED_MONTHS));
  const basis = evidenceBasis({history, view:{...view, scope:{...view.scope, accountId:''}}, checkedMonth});
  const withheld = [];
  const findings = [];
  if (!ledger.accounts.length) withheld.push({type:'all', reason:'no-accounts'});
  else if (!basis.currency) withheld.push({type:'all', reason:'currency'});
  else {
    const row = resolveMonth({basis, reader}, month), prior = earlier.map(value => resolveMonth({basis, reader}, value));
    const missing = [row, ...prior].filter(value => !hasData(value) || value.income === null || value.spending === null).map(value => value.month);
    if (missing.length) withheld.push({type:'comparison', reason:'missing-months', months:missing});
    else {
      if ([row, ...prior].some(value => value.categories.some(item => item.key === NOT_BROKEN_DOWN))) withheld.push({type:'category', reason:'not-broken-down'});
      else findings.push(...categoryFindings({month, row, prior}));
      const savings = savingsFinding({month, row, prior});
      if (savings.withheld) withheld.push({type:'savings', reason:savings.withheld});
      if (savings.finding) findings.push(savings.finding);
      findings.push(...largeFindings({ledger, basis, month, prior}));
    }
  }
  const risk = cashRiskFinding({ledger, today});
  if (risk.withheld) withheld.push({type:'cash-risk', reason:risk.withheld});
  if (risk.finding) findings.push(risk.finding);
  for (const finding of findings) finding.currency ??= basis.currency;
  findings.sort(byImpact);
  const dismissedKeys = insightDismissals(ledger);
  const isDismissed = finding => dismissedKeys.get(finding.key) === finding.fingerprint;
  const open = findings.filter(finding => !isDismissed(finding));
  return {month, months:earlier, currency:basis.currency, findings, shown:open.slice(0, INSIGHT_LIMIT), more:Math.max(open.length - INSIGHT_LIMIT, 0),
    dismissed:findings.filter(isDismissed), withheld};
}
