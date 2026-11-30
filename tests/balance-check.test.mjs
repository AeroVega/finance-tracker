import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPositionEvent, buildAccountMonthCoverage, buildFinancialPosition, planCashBalanceBackfill} from '../js/financial-position.mjs';
import {buildBalanceChecks, coverageIntervals, uncoveredRanges} from '../js/balance-check.mjs';
import {planningLedger} from './helpers/planning-fixture.mjs';

// Invented checking account imported January through April 2026, one month per file.
const months = ['2026-01', '2026-02', '2026-03', '2026-04'];
const ends = {'2026-01':'2026-01-31', '2026-02':'2026-02-28', '2026-03':'2026-03-31', '2026-04':'2026-04-30'};
function checking({coverage = ends, extra = []} = {}) {
  const rows = months.flatMap(month => [
    {account:'checking', date:`${month}-05`, amount:'2000.00', kind:'income', description:`INVENTED PAYROLL ${month}`},
    {account:'checking', date:`${month}-12`, amount:'-750.25', kind:'spending', category:'housing', description:`INVENTED RENT ${month}`}
  ]).concat(extra);
  return planningLedger({accounts:[{key:'checking', type:'checking'}], coverage:{checking:coverage}, rows});
}
let n = 0;
function record(fixture, command) {
  fixture.ledger = applyPositionEvent(fixture.ledger, {commandId:`check-${++n}`, accountId:fixture.ids.checking, ...command},
    {now:() => '2026-11-29T12:00:00.000Z', idFactory:() => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`});
  return fixture.ledger.positionEvents.at(-1);
}
const balance = (fixture, effectiveDate, amountText, basis = 'statement') => record(fixture, {type:'balance-snapshot', effectiveDate, amountText, basis,
  source:{kind:basis === 'statement' ? 'statement' : 'manual', reference:'Invented bank balance'}});
const state = (fixture, month) => buildAccountMonthCoverage(fixture.ledger, {month, accountIds:[fixture.ids.checking]}).accounts[0];

test('two bank balances months apart check every month between them', () => {
  const fixture = checking();
  balance(fixture, '2025-12-31', '1000.00');
  // Four months of +2,000.00 and -750.25 each.
  balance(fixture, '2026-04-30', '5999.00');
  const {checks} = buildBalanceChecks(fixture.ledger, fixture.ids.checking);
  assert.deepEqual(checks.map(check => [check.start, check.end, check.status, check.difference]), [['2026-01-01', '2026-04-30', 'matches', '0.00']]);
  for (const month of months) {
    const item = state(fixture, month);
    assert.equal(item.complete, true, month);
    assert.equal(item.checkedBy, 'balance-check');
  }
  assert.equal(state(fixture, '2025-12').complete, false);
});

test('a mismatch reports the difference and checks nothing', () => {
  const fixture = checking();
  balance(fixture, '2025-12-31', '1000.00');
  balance(fixture, '2026-04-30', '6011.34');
  const [check] = buildBalanceChecks(fixture.ledger, fixture.ids.checking).checks;
  assert.equal(check.status, 'off');
  assert.equal(check.difference, '-12.34');
  assert.equal(state(fixture, '2026-02').complete, false);
  assert.ok(state(fixture, '2026-02').reasons.includes('reconciliation-required'));
});

test('a balance in the middle narrows a mismatch to the stretch that holds it', () => {
  const fixture = checking();
  balance(fixture, '2025-12-31', '1000.00');
  balance(fixture, '2026-02-28', '3499.50');
  balance(fixture, '2026-04-30', '6011.34');
  assert.deepEqual(buildBalanceChecks(fixture.ledger, fixture.ids.checking).checks.map(check => check.status), ['matches', 'off']);
  assert.equal(state(fixture, '2026-02').complete, true);
  assert.equal(state(fixture, '2026-03').complete, false);
});

test('an uncovered day blocks the check until a quiet period covers it', () => {
  // February's file declared only through February 25.
  const fixture = checking({coverage:{...ends, '2026-02':'2026-02-25'}});
  balance(fixture, '2025-12-31', '1000.00');
  balance(fixture, '2026-04-30', '5999.00');
  let [check] = buildBalanceChecks(fixture.ledger, fixture.ids.checking).checks;
  assert.equal(check.status, 'blocked');
  assert.deepEqual(check.gaps, [{start:'2026-02-26', end:'2026-02-28'}]);
  assert.equal(check.difference, '0.00');
  const quiet = record(fixture, {type:'quiet-period', start:'2026-02-26', end:'2026-02-28', source:{kind:'manual', reference:'No transactions on these days'}});
  [check] = buildBalanceChecks(fixture.ledger, fixture.ids.checking).checks;
  assert.equal(check.status, 'matches');
  assert.equal(state(fixture, '2026-02').complete, true);
  assert.deepEqual(uncoveredRanges(coverageIntervals(fixture.ledger, fixture.ids.checking), '2026-01-01', '2026-04-30'), []);
  // A withdrawal removes the quiet period, and the gap returns.
  record(fixture, {type:'quiet-period-withdrawal', quietPeriodEventId:quiet.eventId, reason:'Invented: the bank showed a transaction'});
  assert.equal(buildBalanceChecks(fixture.ledger, fixture.ids.checking).checks[0].status, 'blocked');
  assert.throws(() => record(fixture, {type:'quiet-period-withdrawal', quietPeriodEventId:quiet.eventId, reason:'Invented twice'}), /invalid-quiet-period-withdrawal/);
});

test('a quiet period that overlaps a transaction blocks the check', () => {
  const fixture = checking();
  balance(fixture, '2025-12-31', '1000.00');
  balance(fixture, '2026-04-30', '5999.00');
  record(fixture, {type:'quiet-period', start:'2026-03-10', end:'2026-03-15', source:{kind:'manual', reference:'Invented wrong claim'}});
  const [check] = buildBalanceChecks(fixture.ledger, fixture.ids.checking).checks;
  assert.equal(check.status, 'blocked');
  assert.deepEqual(check.reasons, ['quiet-period-contradicted']);
});

test('a quiet period needs real dates in order and cannot cite an import', () => {
  const fixture = checking();
  assert.throws(() => record(fixture, {type:'quiet-period', start:'2026-03-15', end:'2026-03-10', source:{kind:'manual', reference:'Invented'}}), /invalid-quiet-period/);
  assert.throws(() => record(fixture, {type:'quiet-period', start:'2026-03-10', end:'2026-03-15'}), /position-source-required/);
});

test('credit card statement cycles check the calendar months they fully cover', () => {
  const rows = ['2026-01', '2026-02', '2026-03'].flatMap(month => [
    {account:'card', date:`${month}-03`, amount:'-120.00', kind:'spending', category:'dining', description:`INVENTED CAFE ${month}`},
    {account:'card', date:`${month}-20`, amount:'-80.00', kind:'spending', category:'groceries', description:`INVENTED GROCER ${month}`}
  ]);
  const fixture = planningLedger({accounts:[{key:'card', type:'credit-card'}],
    coverage:{card:{'2026-01':'2026-01-31', '2026-02':'2026-02-28', '2026-03':'2026-03-31'}}, rows});
  fixture.ids.checking = fixture.ids.card;
  // Amounts owed on each statement closing date: purchases raise them.
  balance(fixture, '2026-01-15', '320.00');
  balance(fixture, '2026-02-15', '520.00');
  balance(fixture, '2026-03-15', '720.00');
  assert.deepEqual(buildBalanceChecks(fixture.ledger, fixture.ids.card).checks.map(check => check.status), ['matches', 'matches']);
  assert.equal(state(fixture, '2026-02').complete, true);
  assert.equal(state(fixture, '2026-01').complete, false);
  assert.equal(state(fixture, '2026-03').complete, false);
});

test('a derived estimate never counts as a bank balance', () => {
  const fixture = checking();
  const anchor = balance(fixture, '2026-04-30', '5999.00');
  const plan = planCashBalanceBackfill(fixture.ledger, {accountId:fixture.ids.checking, anchorEventId:anchor.eventId, idFactory:() => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`});
  assert.ok(plan.commands.length > 0);
  for (const command of plan.commands) fixture.ledger = applyPositionEvent(fixture.ledger, command, {now:() => '2026-11-29T12:00:00.000Z'});
  const {balances, checks} = buildBalanceChecks(fixture.ledger, fixture.ids.checking);
  assert.deepEqual(balances.map(item => item.date), ['2026-04-30']);
  assert.deepEqual(checks, []);
  assert.equal(state(fixture, '2026-03').complete, false);
});

test('pending activity stays out of the movement and keeps its month unchecked', () => {
  const fixture = checking();
  balance(fixture, '2025-12-31', '1000.00');
  balance(fixture, '2026-04-30', '5999.00');
  const activityId = [...fixture.activityFor.entries()].find(([row]) => row.description === 'INVENTED RENT 2026-03')[1];
  const pending = structuredClone(fixture.ledger);
  const activity = pending.activities.find(item => item.activityId === activityId);
  // A pending row has no posted movement yet; the bank's posted balance would not include it either.
  activity.lifecycleStatus = 'pending';
  const [check] = buildBalanceChecks(pending, fixture.ids.checking).checks;
  assert.equal(check.pendingCount, 1);
  assert.equal(check.status, 'off');
  assert.equal(check.difference, '750.25');
});

test('investment accounts have no balance checks', () => {
  const fixture = planningLedger({accounts:[{key:'brokerage', type:'brokerage'}], coverage:{brokerage:{'2026-01':'2026-01-31'}}, rows:[]});
  fixture.ids.checking = fixture.ids.brokerage;
  balance(fixture, '2025-12-31', '1000.00');
  balance(fixture, '2026-01-31', '1000.00');
  const result = buildBalanceChecks(fixture.ledger, fixture.ids.brokerage);
  assert.equal(result.supported, false);
  assert.deepEqual(result.checks, []);
});

test('saved reconciliation cannot complete a month using contradictory quiet evidence', () => {
  const fixture = checking({coverage:{...ends, '2026-02':'2026-02-25'}});
  const opening = balance(fixture, '2026-01-31', '1000.00');
  const closing = balance(fixture, '2026-02-28', '2249.75');
  record(fixture, {type:'reconciliation', month:'2026-02', openingBalanceEventId:opening.eventId,
    closingBalanceEventId:closing.eventId, source:{kind:'statement', reference:'Invented statement'}});
  assert.equal(state(fixture, '2026-02').complete, false);
  const wrong = record(fixture, {type:'quiet-period', start:'2026-02-12', end:'2026-02-28', source:{kind:'manual', reference:'Invented claim'}});
  assert.equal(state(fixture, '2026-02').complete, false);
  assert.ok(state(fixture, '2026-02').reasons.includes('quiet-period-contradicted'));
  assert.equal(planCashBalanceBackfill(fixture.ledger, {accountId:fixture.ids.checking,anchorEventId:opening.eventId}).reason,
    'backfill-quiet-period-contradicted');
  record(fixture, {type:'quiet-period-withdrawal', quietPeriodEventId:wrong.eventId, reason:'Invented correction'});
  record(fixture, {type:'quiet-period', start:'2026-02-26', end:'2026-02-28', source:{kind:'manual', reference:'Invented claim'}});
  assert.equal(state(fixture, '2026-02').checkedBy, 'reconciliation');
});

test('withdrawing quiet coverage stales only estimates that lose required coverage', () => {
  const fixture = checking({coverage:{...ends, '2026-02':'2026-02-25'}});
  const quiet = record(fixture, {type:'quiet-period', start:'2026-02-26', end:'2026-02-28', source:{kind:'manual', reference:'Invented claim'}});
  const redundant = record(fixture, {type:'quiet-period', start:'2026-03-20', end:'2026-03-21', source:{kind:'manual', reference:'Invented redundant claim'}});
  const anchor = balance(fixture, '2026-03-15', '10000.00');
  const plan = planCashBalanceBackfill(fixture.ledger, {accountId:fixture.ids.checking, anchorEventId:anchor.eventId, idFactory:() => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`});
  for (const command of plan.commands) fixture.ledger = applyPositionEvent(fixture.ledger, command, fixture.options);
  const reasonsAt = asOf => buildFinancialPosition(fixture.ledger, {asOf}).accounts[0].reasons;
  assert.ok(reasonsAt('2026-01-31').includes('provisional-balance'));
  record(fixture, {type:'quiet-period-withdrawal', quietPeriodEventId:redundant.eventId, reason:'Invented correction'});
  assert.ok(reasonsAt('2026-01-31').includes('provisional-balance'));
  record(fixture, {type:'quiet-period-withdrawal', quietPeriodEventId:quiet.eventId, reason:'Invented correction'});
  assert.ok(reasonsAt('2026-01-31').includes('stale-derived-balance'));
  assert.ok(reasonsAt('2026-04-30').includes('provisional-balance'));
});

test('an independent check can complete a month without deleting obsolete estimate reconciliation', () => {
  const fixture = planningLedger({accounts:[{key:'checking', type:'checking'}], coverage:{checking:ends}, rows:[]});
  const anchor = balance(fixture, '2026-01-15', '2200.00');
  const plan = planCashBalanceBackfill(fixture.ledger, {accountId:fixture.ids.checking, anchorEventId:anchor.eventId, idFactory:() => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`});
  for (const command of plan.commands) fixture.ledger = applyPositionEvent(fixture.ledger, command, fixture.options);
  const [opening, closing] = ['2026-02-28', '2026-03-31'].map(date => plan.commands.find(command => command.effectiveDate === date));
  const old = record(fixture, {type:'reconciliation', month:'2026-03', openingBalanceEventId:opening.eventId,
    closingBalanceEventId:closing.eventId, source:{kind:'statement', reference:'Invented reconciliation'}});
  assert.equal(state(fixture, '2026-03').complete, false);
  balance(fixture, '2026-02-28', '2200.00');
  balance(fixture, '2026-03-31', '2200.00');
  assert.equal(state(fixture, '2026-03').checkedBy, 'balance-check');
  assert.ok(fixture.ledger.positionEvents.some(event => event.eventId === old.eventId));
  balance(fixture, '2026-03-31', '2300.00');
  assert.equal(state(fixture, '2026-03').complete, false);
});
