import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPositionEvent} from '../js/financial-position.mjs';
import {buildDataQuality, STALE_DAYS} from '../js/data-quality.mjs';
import {createLedger} from '../js/canonical-import.mjs';
import {planningLedger, monthEnd} from './helpers/planning-fixture.mjs';

// Invented checking, savings and card accounts, imported and checked for 2026-08 to 2026-10.
const months = ['2026-08', '2026-09', '2026-10'];
function fixture({savingsMonths = months, reconcile = months} = {}) {
  const rows = months.flatMap(month => [
    {account:'checking', date:`${month}-15`, amount:'2000.00', kind:'income', description:'INVENTED PAYROLL'},
    {account:'checking', date:`${month}-03`, amount:'-900.00', kind:'spending', category:'housing', description:'INVENTED RENT'}]);
  return planningLedger({accounts:[{key:'checking', type:'checking', opening:'1000.00'}, {key:'savings', type:'savings', opening:'500.00'}],
    coverage:{checking:Object.fromEntries(months.map(m => [m, monthEnd(m)])), savings:Object.fromEntries(savingsMonths.map(m => [m, monthEnd(m)]))},
    rows, reconcile:{checking:reconcile, savings:reconcile.filter(month => savingsMonths.includes(month))}});
}

test('net worth is a complete total only when every balance is from the last 35 days', () => {
  const {ledger} = fixture();
  const fresh = buildDataQuality(ledger, {today:'2026-11-20'});
  assert.deepEqual(fresh.netWorth.map(item => [item.currency, item.complete, item.amount]), [['USD', true, '4800.00']]);
  assert.deepEqual(fresh.issues, []);
  const later = buildDataQuality(ledger, {today:'2026-12-06'});
  assert.equal(later.netWorth[0].complete, false);
  assert.equal(later.netWorth[0].amount, '4800.00', 'a stale balance is counted at its last value and named');
  assert.deepEqual(later.netWorth[0].accounts.map(account => [account.name, account.state, account.ageDays]),
    [['Invented checking', 'stale', STALE_DAYS + 1], ['Invented savings', 'stale', STALE_DAYS + 1]]);
  assert.deepEqual(later.issues.map(issue => [issue.kind, issue.accountName, issue.state]),
    [['balance', 'Invented checking', 'stale'], ['balance', 'Invented savings', 'stale'],
      ['import', 'Invented checking', 'stale'], ['import', 'Invented savings', 'stale']]);
});

test('a missing balance is not counted as zero and is named', () => {
  const {ledger} = planningLedger({accounts:[{key:'checking', type:'checking'}, {key:'card', type:'credit-card'}],
    coverage:{checking:{'2026-10':'2026-10-31'}}, rows:[{account:'checking', date:'2026-10-15', amount:'100.00', kind:'income'}], reconcile:{checking:['2026-10']}});
  const quality = buildDataQuality(ledger, {today:'2026-11-20'});
  assert.deepEqual(quality.netWorth.map(item => [item.complete, item.amount]), [[false, '1100.00']]);
  assert.deepEqual(quality.netWorth[0].accounts.map(account => [account.name, account.counted, account.state]), [['Invented card', false, 'missing']]);
  assert.deepEqual(quality.issues.map(issue => [issue.kind, issue.accountName, issue.state]), [['balance', 'Invented card', 'missing'], ['import', 'Invented card', 'none']]);
  assert.equal(buildDataQuality(createLedger(), {today:'2026-11-20'}).empty, true);
  // With no dated balance anywhere there is no subtotal: unavailable, not $0.
  const none = planningLedger({accounts:[{key:'card', type:'credit-card'}], coverage:{}, rows:[]}).ledger;
  assert.deepEqual(buildDataQuality(none, {today:'2026-11-20'}).netWorth.map(item => [item.complete, item.amount]), [[false, null]]);
});

test('a coverage gap and months that need a fix are listed once per account', () => {
  // Savings has no September import.
  const {ledger, ids} = fixture({savingsMonths:['2026-08', '2026-10'], reconcile:['2026-08', '2026-10']});
  const gap = buildDataQuality(ledger, {today:'2026-11-20'}).issues.find(issue => issue.kind === 'coverage');
  assert.deepEqual([gap.accountId, gap.months], [ids.savings, ['2026-09']]);
  // A second, different checking balance on September 30 conflicts with the first.
  const checked = fixture();
  const broken = applyPositionEvent(checked.ledger, {type:'balance-snapshot', commandId:'conflict', accountId:checked.ids.checking,
    effectiveDate:'2026-09-30', amountText:'1.00', basis:'statement', source:{kind:'statement', reference:'Invented statement'}}, checked.options);
  const issues = buildDataQuality(broken, {today:'2026-11-20'}).issues.filter(issue => issue.kind === 'reconciliation');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].accountName, 'Invented checking');
  assert.ok(issues[0].months.includes('2026-09'));
  assert.ok(issues[0].reasons.includes('conflicting-balance-anchors'), issues[0].reasons.join());
});
