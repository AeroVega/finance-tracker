import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPlanningEvent} from '../js/planning.mjs';
import {createWorkspaceViewReader} from '../js/canonical-workspace-model.mjs';
import {buildInsights, INSIGHT_LIMIT} from '../js/insights.mjs';
import {insightDismissals} from '../js/planning-contract.mjs';
import {planningLedger, monthEnd} from './helpers/planning-fixture.mjs';

// Invented months: July to September 2026 are the usual months; October is reviewed.
const TODAY = '2026-11-20';
const usual = ['2026-07', '2026-08', '2026-09'];
const all = [...usual, '2026-10'];
function fixture({extra = [], months = all, opening = '1000.00', income = '3000.00', reconcile = []} = {}) {
  const rows = [];
  for (const month of months) {
    rows.push({account:'checking', date:`${month}-15`, amount:income, kind:'income', description:'INVENTED PAYROLL'});
    rows.push({account:'checking', date:`${month}-01`, amount:'-1500.00', kind:'spending', category:'housing', description:'INVENTED RENT'});
    rows.push({account:'checking', date:`${month}-05`, amount:month === '2026-10' ? '-600.00' : '-300.00', kind:'spending', category:'groceries', description:'INVENTED GROCER'});
  }
  rows.push(...extra);
  return planningLedger({accounts:[{key:'checking', type:'checking', opening}],
    coverage:{checking:Object.fromEntries(months.map(month => [month, monthEnd(month)]))}, rows, reconcile:{checking:reconcile}});
}
function insights(ledger, today = TODAY) {
  const reader = createWorkspaceViewReader(ledger);
  return buildInsights({ledger, history:[], view:reader.view({}), reader, today});
}
let n = 0;
const dismiss = (ledger, finding, dismissed = true) => applyPlanningEvent(ledger,
  {type:'insight-dismissal', commandId:`d-${++n}`, insightKey:finding.key, fingerprint:finding.fingerprint, dismissed},
  {now:'2026-11-20T12:00:00.000Z', idFactory:() => `00000000-0000-4000-b000-${String(n).padStart(12, '0')}`});

test('the last full month is compared with the three months before it', () => {
  const result = insights(fixture().ledger);
  assert.equal(result.month, '2026-10');
  assert.deepEqual(result.months, usual);
});

test('a category above a quarter and 50 over its average fires; one that stays usual does not', () => {
  const {findings} = insights(fixture().ledger);
  const groceries = findings.find(finding => finding.type === 'category' && finding.categoryId === 'groceries');
  assert.ok(groceries);
  assert.deepEqual([groceries.now, groceries.average, groceries.change, groceries.impact], ['600.00', '300.00', '300.00', '300.00']);
  assert.deepEqual(groceries.months.map(month => [month.month, month.spending]), usual.map(month => [month, '300.00']));
  assert.ok(!findings.some(finding => finding.type === 'category' && finding.categoryId === 'housing'), 'rent did not move');
});

test('savings rate compares the month with the combined rate of the three months before', () => {
  const savings = insights(fixture().ledger).findings.find(finding => finding.type === 'savings');
  // October: (3000 - 2100) / 3000 = 30.0%. Usual: (9000 - 5400) / 9000 = 40.0%.
  assert.deepEqual([savings.rate, savings.usual, savings.points], [300, 400, -100]);
  // Saved 900 against 1200 at the usual rate.
  assert.equal(savings.impact, '300.00');
});

test('a large one-off fires; a regular payment of the same size does not', () => {
  const laptop = {account:'checking', date:'2026-10-09', amount:'-1000.00', kind:'spending', category:'shopping', description:'INVENTED LAPTOP'};
  const {findings} = insights(fixture({extra:[laptop]}).ledger);
  const large = findings.filter(finding => finding.type === 'large');
  assert.deepEqual(large.map(finding => [finding.description, finding.amount, finding.average]), [['INVENTED LAPTOP', '1000.00', '1800.00']]);
  assert.ok(!large.some(finding => finding.description === 'INVENTED RENT'), 'rent is in every earlier month');
});

test('a month without data withholds the comparisons instead of counting as zero', () => {
  const result = insights(fixture({months:['2026-07', '2026-09', '2026-10']}).ledger);
  assert.deepEqual(result.withheld.find(item => item.type === 'comparison'), {type:'comparison', reason:'missing-months', months:['2026-08']});
  assert.ok(!result.findings.some(finding => ['category', 'savings', 'large'].includes(finding.type)));
});

test('zero income makes the savings check not applicable', () => {
  const result = insights(fixture({income:'0.00'}).ledger);
  assert.ok(result.withheld.some(item => item.type === 'savings' && item.reason === 'savings-not-applicable'));
  assert.ok(!result.findings.some(finding => finding.type === 'savings'));
});

test('cash-flow risk appears only when the projection is ready and goes below zero', () => {
  const blocked = insights(fixture().ledger);
  assert.ok(blocked.withheld.some(item => item.type === 'cash-risk' && item.reason === 'projection-blocked'));
  // Each month spends 1,800 or 2,100 of 1,000 income, so a checked 4,600 opening runs out.
  const ready = insights(fixture({income:'1000.00', opening:'4600.00', reconcile:all}).ledger);
  const risk = ready.findings.find(finding => finding.type === 'cash-risk');
  assert.ok(risk, JSON.stringify(ready.withheld));
  assert.equal(risk.sustained, true);
  assert.ok(risk.firstNegative.balance.startsWith('-'));
});

test('at most five findings show, largest dollar impact first', () => {
  const categories = ['dining', 'utilities', 'entertainment', 'travel', 'subscriptions', 'insurance'];
  const extra = categories.flatMap((category, i) => all.map(month => ({account:'checking', date:`${month}-2${i}`,
    amount:month === '2026-10' ? `-${400 + i * 10}.00` : '-100.00', kind:'spending', category, description:`INVENTED ${category} ${month}`})));
  const result = insights(fixture({extra}).ledger);
  assert.ok(result.findings.length > INSIGHT_LIMIT);
  assert.equal(result.shown.length, INSIGHT_LIMIT);
  assert.equal(result.more, result.findings.length - INSIGHT_LIMIT);
  const impacts = result.shown.map(finding => Number(finding.impact));
  assert.deepEqual(impacts, [...impacts].sort((a, b) => b - a));
});

test('a dismissal is an append-only record; the finding returns when its inputs change or it is restored', () => {
  const {ledger} = fixture();
  const groceries = insights(ledger).shown.find(finding => finding.categoryId === 'groceries');
  const dismissed = dismiss(ledger, groceries);
  assert.equal(dismissed.planningEvents.length, (ledger.planningEvents ?? []).length + 1);
  const after = insights(dismissed);
  assert.ok(!after.shown.some(finding => finding.key === groceries.key));
  assert.deepEqual(after.dismissed.map(finding => finding.key), [groceries.key]);
  assert.throws(() => dismiss(dismissed, groceries), {code:'invalid-insight-dismissal'});
  // Replaying the ledger gives the same dismissed state.
  assert.deepEqual([...insightDismissals(structuredClone(dismissed))], [[groceries.key, groceries.fingerprint]]);
  // Restoring needs the same finding dismissed.
  const restored = dismiss(dismissed, groceries, false);
  assert.ok(insights(restored).shown.some(finding => finding.key === groceries.key));
  assert.throws(() => dismiss(restored, groceries, false), {code:'invalid-insight-dismissal'});
  // A changed amount gives a new fingerprint, so the dismissed finding shows again.
  const changed = dismiss(ledger, {...groceries, fingerprint:'650.00|300.00'});
  assert.ok(insights(changed).shown.some(finding => finding.key === groceries.key));
});
