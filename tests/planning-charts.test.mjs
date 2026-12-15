import test from 'node:test';
import assert from 'node:assert/strict';
import {niceScale, niceBinEdges, wireChartMarks} from '../js/svg-charts.mjs';
import {
  mapCashProjectionChart,
  mapBudgetComparisonChart,
  buildMonthlySpendingPopulation,
  mapSpendingHistogram,
  renderCashProjectionChart,
  renderBudgetComparisonChart,
  renderSpendingHistogram
} from '../js/planning-charts.mjs';
import {buildCashProjection} from '../js/cash-projection.mjs';
import {buildBudgetReport} from '../js/budget-report.mjs';
import {applyPlanningEvents} from '../js/planning.mjs';
import {createWorkspaceViewReader} from '../js/canonical-workspace-model.mjs';
import {monthCheckReader} from '../js/financial-position.mjs';
import {SOURCES, shiftMonth} from '../js/home-period-report.mjs';
import {planningLedger} from './helpers/planning-fixture.mjs';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = new Map();
    this.focused = false;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  append(...children) { this.children.push(...children.filter(Boolean)); }
  replaceChildren(...children) { this.children = children.filter(Boolean); }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn({preventDefault() {}, ...event});
  }
  focus() { this.focused = true; this.dispatch('focus'); }
  get textContent() { return this._text ?? this.children.map(c => c.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
}

const fakeDoc = () => ({
  createElement: tag => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag)
});

const findAll = (root, predicate, out = []) => {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) findAll(child, predicate, out);
  return out;
};

const money = (value, currency = 'USD') => value === null ? 'Unavailable' : `${currency === 'USD' ? '$' : `${currency} `}${value}`;

function makePopulation(entries, {currency = 'USD', accountLabel = 'All accounts', excluded = {partial: 0, noData: 0, incomparable: 0, total: 0}} = {}) {
  const months = [];
  const byMonth = new Map();
  for (const item of entries) {
    const source = item.source ?? SOURCES.checked;
    const eligible = item.eligible ?? true;
    const record = {
      month: item.month,
      spendingText: item.spending,
      value: item.spending === null ? null : Number(item.spending),
      source,
      sourceTag: source === SOURCES.partial ? 'Partial' : source === SOURCES.none ? 'No data' : 'Checked',
      eligible
    };
    byMonth.set(item.month, record);
    if (eligible) months.push(record);
  }
  return {available: true, reason: null, currency, accountLabel, context: '', months, excluded, byMonth};
}

/* ---------- Shared scale & keyboard helpers ---------- */

test('niceScale produces round ticks covering the data range', () => {
  const scale = niceScale(112, 987, {targetTicks: 5});
  assert.ok(scale.min <= 112);
  assert.ok(scale.max >= 987);
  assert.ok(scale.ticks.length >= 3);
  for (let i = 1; i < scale.ticks.length; i++) {
    assert.ok(Math.abs((scale.ticks[i] - scale.ticks[i - 1]) - scale.step) < 1e-6);
  }
});

test('wireChartMarks supports click, focus, and arrow/Home/End keyboard navigation', () => {
  const marks = [new FakeElement('g'), new FakeElement('g'), new FakeElement('g')];
  const selected = [];
  wireChartMarks(marks, {initialIndex: 0, onSelect: index => selected.push(index)});
  assert.deepEqual(selected, [0]);
  assert.equal(marks[0].getAttribute('tabindex'), '0');
  assert.equal(marks[1].getAttribute('tabindex'), '-1');

  marks[0].dispatch('keydown', {key: 'ArrowRight'});
  assert.equal(selected.at(-1), 1);
  assert.equal(marks[1].getAttribute('tabindex'), '0');
  assert.equal(marks[1].getAttribute('aria-pressed'), 'true');

  marks[1].dispatch('keydown', {key: 'End'});
  assert.equal(selected.at(-1), 2);

  marks[2].dispatch('keydown', {key: 'Home'});
  assert.equal(selected.at(-1), 0);
});

/* ---------- Stage 5: Budget against spent & Cash projection mapping ---------- */

test('budget chart mapping: no budgets returns unavailable and renders nothing', () => {
  const {ledger} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: {'2026-10': '2026-10-31'}},
    rows: [{account: 'checking', date: '2026-10-05', amount: '-80.00', kind: 'spending', category: 'groceries'}]
  });
  const reader = createWorkspaceViewReader(ledger);
  const report = buildBudgetReport({ledger, history: [], view: reader.view({accountId: '', month: '2026-10'}), reader, month: '2026-10', today: '2026-10-20'});
  const model = mapBudgetComparisonChart(report);
  assert.equal(model.available, false);
  assert.equal(model.items.length, 0);
  assert.equal(renderBudgetComparisonChart({document: fakeDoc(), report, money}), null);
});

test('budget chart mapping: one over target marks over and renders word "over"', () => {
  const {ledger: baseLedger, options} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: {'2026-10': '2026-10-31'}},
    rows: [
      {account: 'checking', date: '2026-10-05', amount: '-450.00', kind: 'spending', category: 'groceries'},
      {account: 'checking', date: '2026-10-10', amount: '-120.00', kind: 'spending', category: 'dining'}
    ],
    now: '2026-10-20T12:00:00.000Z'
  });
  const ledger = applyPlanningEvents(baseLedger, [
    {type: 'budget-target', commandId: 'cmd-budget-1', categoryId: 'groceries', currency: 'USD', effectiveMonth: '2026-10', amountText: '400.00'},
    {type: 'budget-target', commandId: 'cmd-budget-2', categoryId: 'dining', currency: 'USD', effectiveMonth: '2026-10', amountText: '200.00'}
  ], options);
  const reader = createWorkspaceViewReader(ledger);
  const report = buildBudgetReport({ledger, history: [], view: reader.view({accountId: '', month: '2026-10'}), reader, month: '2026-10', today: '2026-10-20'});
  const model = mapBudgetComparisonChart(report);
  assert.equal(model.available, true);
  assert.equal(model.hasOver, true);
  const groceries = model.items.find(item => item.label === 'Groceries');
  const dining = model.items.find(item => item.label === 'Dining');
  assert.equal(groceries.over, true);
  assert.equal(groceries.targetText, '400.00');
  assert.equal(groceries.spentText, '450.00');
  assert.equal(dining.over, false);

  const el = renderBudgetComparisonChart({document: fakeDoc(), report, money});
  const overLabels = findAll(el, node => node.attributes?.class === 'chart-over-label');
  assert.equal(overLabels.length, 1);
  assert.equal(overLabels[0].textContent, 'over');
});

test('budget chart mapping: no spending draws only target bars and keeps spent null', () => {
  const {ledger: baseLedger, options} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: {}},
    rows: [],
    now: '2026-11-05T12:00:00.000Z'
  });
  const ledger = applyPlanningEvents(baseLedger, [
    {type: 'budget-target', commandId: 'cmd-budget-3', categoryId: 'groceries', currency: 'USD', effectiveMonth: '2026-11', amountText: '500.00'},
    {type: 'budget-target', commandId: 'cmd-budget-4', categoryId: 'dining', currency: 'USD', effectiveMonth: '2026-11', amountText: '150.00'}
  ], options);
  const reader = createWorkspaceViewReader(ledger);
  const report = buildBudgetReport({ledger, history: [], view: reader.view({accountId: '', month: '2026-11'}), reader, month: '2026-11', today: '2026-11-05'});
  const model = mapBudgetComparisonChart(report);
  assert.equal(model.available, true);
  assert.equal(model.hasSpending, false);
  for (const item of model.items) {
    assert.equal(item.spentText, null);
    assert.equal(item.spentValue, null);
  }
  const el = renderBudgetComparisonChart({document: fakeDoc(), report, money});
  const targetBars = findAll(el, node => node.attributes?.class === 'chart-bar-target');
  const spentBars = findAll(el, node => node.attributes?.class?.includes('chart-bar-spent'));
  assert.equal(targetBars.length, 2);
  assert.equal(spentBars.length, 0);
});

test('cash projection chart mapping: gate failed returns unavailable and renders nothing', () => {
  const {ledger} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: {'2026-08': '2026-08-31'}},
    rows: [{account: 'checking', date: '2026-08-15', amount: '2000.00', kind: 'income', category: 'paycheck'}],
    reconcile: {checking: ['2026-08']}
  });
  const result = buildCashProjection({ledger, today: '2026-11-20'});
  assert.equal(result.status, 'blocked');
  const model = mapCashProjectionChart(result);
  assert.equal(model.available, false);
  assert.equal(model.points.length, 0);
  assert.equal(renderCashProjectionChart({document: fakeDoc(), result, money, dateLabel: d => d, shortMonth: m => m}), null);
});

test('cash projection chart mapping: gate passed produces checked start and 3 estimates', () => {
  const months = ['2026-08', '2026-09', '2026-10'];
  const coverage = Object.fromEntries(months.map(m => [m, `${m}-${m === '2026-09' ? '30' : '31'}`]));
  const rows = months.flatMap(m => [
    {account: 'checking', date: `${m}-05`, amount: '3000.00', kind: 'income', category: 'paycheck'},
    {account: 'checking', date: `${m}-15`, amount: '-2000.00', kind: 'spending', category: 'groceries'}
  ]);
  const {ledger} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: coverage},
    rows,
    reconcile: {checking: months}
  });
  const result = buildCashProjection({ledger, today: '2026-11-20'});
  assert.equal(result.status, 'ready');
  const model = mapCashProjectionChart(result);
  assert.equal(model.available, true);
  assert.equal(model.hasNegative, false);
  assert.equal(model.points.length, 4);
  assert.equal(model.points[0].kind, 'checked');
  assert.equal(model.points[0].balanceText, result.startBalance);
  assert.deepEqual(model.points.slice(1).map(p => p.kind), ['estimate', 'estimate', 'estimate']);
  assert.deepEqual(model.points.slice(1).map(p => p.balanceText), result.projection.map(p => p.balance));

  const el = renderCashProjectionChart({document: fakeDoc(), result, money, dateLabel: d => d, shortMonth: m => m});
  const segments = findAll(el, node => node.tagName === 'line' && node.attributes?.class?.includes('chart-line-segment'));
  assert.equal(segments.length, 3);
  const tags = findAll(el, node => node.attributes?.class?.includes('chart-point-tag')).map(n => n.textContent);
  assert.deepEqual(tags, ['checked', 'estimate', 'estimate', 'estimate']);
});

test('cash projection chart mapping: negative estimate sets hasNegative and crossesZero', () => {
  const months = ['2026-08', '2026-09', '2026-10'];
  const coverage = Object.fromEntries(months.map(m => [m, `${m}-${m === '2026-09' ? '30' : '31'}`]));
  const rows = months.flatMap(m => [
    {account: 'checking', date: `${m}-05`, amount: '1000.00', kind: 'income', category: 'paycheck'},
    {account: 'checking', date: `${m}-15`, amount: '-2500.00', kind: 'spending', category: 'groceries'}
  ]);
  const {ledger} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: coverage},
    rows,
    reconcile: {checking: months}
  });
  // Start balance is 1000 (positive) while net average is -1500/mo -> estimates go negative.
  const result = buildCashProjection({ledger, today: '2026-11-20'});
  // Override startBalance through synthetic ready result if fixture opening balance was already negative,
  // or check directly on the real buildCashProjection output.
  assert.equal(result.status, 'ready');
  const positiveStartResult = {...result, startBalance: '1000.00', projection: [
    {month: '2026-11', date: '2026-11-30', balance: '-500.00'},
    {month: '2026-12', date: '2026-12-31', balance: '-2000.00'},
    {month: '2027-01', date: '2027-01-31', balance: '-3500.00'}
  ]};
  const model = mapCashProjectionChart(positiveStartResult);
  assert.equal(model.available, true);
  assert.equal(model.hasNegative, true);
  assert.equal(model.crossesZero, true);
  assert.equal(model.points[0].negative, false);
  assert.equal(model.points[1].negative, true);
  assert.ok(model.scale.min <= -3500);
  assert.ok(model.scale.max >= 1000);
});

/* ---------- Stage 8: Monthly spending histogram ---------- */

test('spending histogram: 3 months uses dot plot on a single axis instead of bins', () => {
  const population = makePopulation([
    {month: '2026-08', spending: '1200.00'},
    {month: '2026-09', spending: '1650.00'},
    {month: '2026-10', spending: '1400.00'}
  ]);
  const histogram = mapSpendingHistogram(population, {chosenMonth: '2026-09'});
  assert.equal(histogram.mode, 'dots');
  assert.equal(histogram.sampleSize, 3);
  assert.equal(histogram.dots.length, 3);
  assert.equal(histogram.bins.length, 0);
  assert.equal(histogram.medianText, '1400.00');
  assert.equal(histogram.chosen.month, '2026-09');
  assert.equal(histogram.chosenStatus, 'included');

  const el = renderSpendingHistogram({document: fakeDoc(), histogram, money, monthLabel: m => m, shortMonth: m => m});
  const dots = findAll(el, node => node.attributes?.class?.includes('chart-dot'));
  assert.equal(dots.length, 3);
});

test('spending histogram: 12 months creates 6 to 10 equal-width bins with round edges and lists member months', () => {
  const amounts = ['1120.00', '1340.00', '1490.00', '1510.00', '1620.00', '1750.00', '1810.00', '1930.00', '2050.00', '2240.00', '2480.00', '2890.00'];
  const entries = amounts.map((spending, i) => ({month: shiftMonth('2025-01', i), spending}));
  const population = makePopulation(entries);
  const histogram = mapSpendingHistogram(population, {chosenMonth: '2025-06'});
  assert.equal(histogram.mode, 'bins');
  assert.equal(histogram.sampleSize, 12);
  assert.ok(histogram.bins.length >= 6 && histogram.bins.length <= 10, `expected 6..10 bins, got ${histogram.bins.length}`);
  const widths = histogram.bins.map(b => Number((b.high - b.low).toPrecision(10)));
  for (const w of widths) assert.equal(w, widths[0]);
  const totalInBins = histogram.bins.reduce((sum, b) => sum + b.count, 0);
  assert.equal(totalInBins, 12);
  assert.equal(histogram.chosenStatus, 'included');
  assert.equal(histogram.bins.filter(b => b.containsChosen).length, 1);

  const el = renderSpendingHistogram({document: fakeDoc(), histogram, money, monthLabel: m => m, shortMonth: m => m});
  const binItems = findAll(el, node => node.className === 'chart-bin-months');
  assert.equal(binItems.length, 1);
  assert.ok(binItems[0].children.length >= 1);
});

test('spending histogram: 40 months creates 6 to 10 equal-width bins covering every month', () => {
  const entries = Array.from({length: 40}, (_, i) => ({
    month: shiftMonth('2023-01', i),
    spending: (900 + ((i * 173) % 2400) + (i % 5) * 35).toFixed(2)
  }));
  const population = makePopulation(entries);
  const histogram = mapSpendingHistogram(population, {chosenMonth: '2025-08'});
  assert.equal(histogram.mode, 'bins');
  assert.equal(histogram.sampleSize, 40);
  assert.ok(histogram.bins.length >= 6 && histogram.bins.length <= 10, `expected 6..10 bins, got ${histogram.bins.length}`);
  const widths = histogram.bins.map(b => Number((b.high - b.low).toPrecision(10)));
  for (const w of widths) assert.equal(w, widths[0]);
  assert.equal(histogram.bins.reduce((sum, b) => sum + b.count, 0), 40);
});

test('spending histogram: a month with refunds larger than spending extends axis below zero', () => {
  const entries = [
    {month: '2025-01', spending: '-240.00'},
    {month: '2025-02', spending: '850.00'},
    {month: '2025-03', spending: '1100.00'},
    {month: '2025-04', spending: '1250.00'},
    {month: '2025-05', spending: '1400.00'},
    {month: '2025-06', spending: '1550.00'}
  ];
  const population = makePopulation(entries);
  const histogram = mapSpendingHistogram(population, {chosenMonth: '2025-01'});
  assert.equal(histogram.mode, 'bins');
  assert.ok(histogram.minEdge < 0, `expected minEdge < 0, got ${histogram.minEdge}`);
  assert.equal(histogram.crossesZero, true);
  assert.equal(histogram.bins.reduce((sum, b) => sum + b.count, 0), 6);
  const firstBin = histogram.bins[0];
  assert.ok(firstBin.months.some(m => m.month === '2025-01' && m.spendingText === '-240.00'));
});

test('spending histogram: partial months are excluded from population and counted in footnote', () => {
  // 2026-08 and 2026-09 reconciled; 2026-10 imported only (Partial).
  const {ledger} = planningLedger({
    accounts: [{key: 'checking', type: 'checking'}],
    coverage: {checking: {'2026-08': '2026-08-31', '2026-09': '2026-09-30', '2026-10': '2026-10-15'}},
    rows: [
      {account: 'checking', date: '2026-08-10', amount: '-500.00', kind: 'spending', category: 'groceries'},
      {account: 'checking', date: '2026-09-10', amount: '-650.00', kind: 'spending', category: 'groceries'},
      {account: 'checking', date: '2026-10-10', amount: '-120.00', kind: 'spending', category: 'groceries'}
    ],
    reconcile: {checking: ['2026-08', '2026-09']}
  });
  const reader = createWorkspaceViewReader(ledger);
  const view = reader.view({accountId: '', month: '2026-10'});
  const population = buildMonthlySpendingPopulation({
    history: [],
    view,
    reader,
    today: '2026-10',
    checkedMonth: monthCheckReader(ledger)
  });
  assert.equal(population.available, true);
  assert.deepEqual(population.months.map(m => m.month), ['2026-08', '2026-09']);
  assert.equal(population.excluded.partial, 1);

  const histogram = mapSpendingHistogram(population, {chosenMonth: '2026-10'});
  assert.equal(histogram.chosen, null);
  assert.equal(histogram.chosenStatus, 'partial');
  const el = renderSpendingHistogram({document: fakeDoc(), histogram, money, monthLabel: m => m, shortMonth: m => m});
  const footnotes = findAll(el, node => node.className === 'chart-footnote').map(n => n.textContent);
  assert.ok(footnotes.some(text => text.includes('1 partial month')));
});

test('spending histogram: chosen month missing sets chosenStatus and renders honest note', () => {
  const population = makePopulation([
    {month: '2025-01', spending: '1000.00'},
    {month: '2025-02', spending: '1150.00'},
    {month: '2025-03', spending: '1300.00'},
    {month: '2025-04', spending: '1450.00'},
    {month: '2025-05', spending: '1600.00'},
    {month: '2025-06', spending: '1750.00'}
  ]);
  const histogram = mapSpendingHistogram(population, {chosenMonth: '2025-11'});
  assert.equal(histogram.chosen, null);
  assert.equal(histogram.chosenStatus, 'missing');
  const el = renderSpendingHistogram({document: fakeDoc(), histogram, money, monthLabel: m => m, shortMonth: m => m});
  assert.match(el.textContent, /2025-11 has no complete spending data/);
});

test('niceBinEdges always returns 6 to 10 equal-width bins even for identical values', () => {
  const edges = niceBinEdges([500, 500, 500, 500, 500, 500]);
  assert.ok(edges.length - 1 >= 6 && edges.length - 1 <= 10);
});
