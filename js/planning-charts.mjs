// @ts-check
/* Pure data mappers and hand-drawn SVG renderers for Planning charts:
   1. Cash projection line (checked start + 3 month-end estimates, straight segments)
   2. Budget against spent (grouped horizontal bars, never stacked)
   3. Monthly spending histogram (or dot plot under 6 complete months)

   Every value comes directly from the existing read models (cash-projection.mjs,
   budget-report.mjs, home-period-report.mjs). Nothing here recomputes totals or
   touches storage, session, backup, restore, or import code. */

import {SOURCES, sourceTag, addExact, subtractExact, signOf, negateExact,
  evidenceBasis, periodBounds, monthRange, resolveMonth} from './home-period-report.mjs';
import {scale as exactScale} from './budget-report.mjs';
import {niceScale, niceBinEdges, formatAxisAmount, svgEl, htmlEl,
  buildChartLegend, createChartReadout, wireChartMarks} from './svg-charts.mjs';

export const COMPLETE_SPENDING_SOURCES = Object.freeze(new Set([
  SOURCES.reconciled,
  SOURCES.checked,
  SOURCES.workbook,
  SOURCES.manual
]));

export const HISTOGRAM_MIN_MONTHS = 6;

const clampText = (text, max) => text.length > max ? `${text.slice(0, max - 1)}…` : text;
const integerTicks = maxCount => {
  const top = Math.max(1, Math.ceil(maxCount));
  if (top <= 4) return Array.from({length: top + 1}, (_, i) => i);
  const step = Math.ceil(top / 4);
  const ticks = [];
  for (let v = 0; v < top; v += step) ticks.push(v);
  ticks.push(Math.ceil(top / step) * step);
  return ticks;
};

/* ---------- 1. Cash projection line ---------- */

/**
 * Map a buildCashProjection() result into chart points and y-axis scale.
 * Returns {available: false} whenever the checked-month gate fails.
 */
/** @returns {any} */
export function mapCashProjectionChart(result) {
  if (!result || result.status !== 'ready') {
    return {available: false, currency: result?.currency ?? null, points: [], scale: null, hasNegative: false, crossesZero: false};
  }
  /** @type {any[]} */
  const points = [{
    index: 0,
    kind: 'checked',
    label: 'Checked',
    date: result.startDate,
    month: result.months.at(-1),
    balanceText: result.startBalance,
    value: Number(result.startBalance),
    changeText: null,
    negative: signOf(result.startBalance) < 0
  }];
  let previous = result.startBalance;
  result.projection.forEach((item, i) => {
    const changeText = subtractExact(item.balance, previous);
    previous = item.balance;
    points.push({
      index: i + 1,
      kind: 'estimate',
      label: 'Estimate',
      date: item.date,
      month: item.month,
      balanceText: item.balance,
      value: Number(item.balance),
      changeText,
      negative: signOf(item.balance) < 0
    });
  });
  const values = points.map(p => p.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const hasNegative = points.some(p => p.negative);
  const scale = niceScale(rawMin, rawMax, {targetTicks: 5, includeZero: hasNegative});
  const crossesZero = scale.min < 0 && scale.max > 0;
  return {available: true, currency: result.currency, points, scale, hasNegative, crossesZero};
}

/** Render the cash projection line chart above the projection table. */
export function renderCashProjectionChart({document, result, money, dateLabel, shortMonth}) {
  const model = mapCashProjectionChart(result);
  if (!model.available) return null;

  const wrap = htmlEl(document, 'figure', undefined, 'chart-card planning-chart', {'data-chart': 'cash-projection'});
  const legendItems = [
    {label: 'Checked balance', swatchClass: 'chart-swatch-solid'},
    {label: 'Estimated month-end', swatchClass: 'chart-swatch-hollow'}
  ];
  if (model.hasNegative) legendItems.push({label: 'Below zero', swatchClass: 'chart-swatch-warning'});
  wrap.append(buildChartLegend(document, legendItems));

  const readout = createChartReadout(document, {id: 'projection-chart-readout'});
  const plot = svgEl(document, 'svg', {
    class: 'chart-svg',
    viewBox: '0 0 440 216',
    role: 'img',
    'aria-label': `Cash projection from ${dateLabel(model.points[0].date)} to ${dateLabel(model.points[model.points.length - 1].date)}`
  });

  if (plot) {
    const pad = {top: 34, right: 26, bottom: 36, left: 64};
    const width = 440 - pad.left - pad.right;
    const height = 216 - pad.top - pad.bottom;
    const {scale, points, currency} = model;
    const xAt = index => pad.left + (points.length > 1 ? (index / (points.length - 1)) * width : width / 2);
    const ySpan = scale.max - scale.min || 1;
    const yAt = value => pad.top + height - ((value - scale.min) / ySpan) * height;

    // Y-axis gridlines and round tick labels.
    for (const tick of scale.ticks) {
      const y = yAt(tick);
      const isZero = tick === 0 && model.crossesZero;
      plot.append(svgEl(document, 'line', {
        x1: pad.left, y1: y, x2: pad.left + width, y2: y,
        class: isZero ? 'chart-zero-line' : 'chart-grid-line'
      }));
      const label = svgEl(document, 'text', {
        x: pad.left - 8, y: y + 4,
        class: isZero ? 'chart-axis-label chart-zero-label' : 'chart-axis-label',
        'text-anchor': 'end'
      });
      label.textContent = formatAxisAmount(tick, currency);
      plot.append(label);
    }

    // Straight segments joining consecutive points (no curves).
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      plot.append(svgEl(document, 'line', {
        x1: xAt(i), y1: yAt(a.value),
        x2: xAt(i + 1), y2: yAt(b.value),
        class: `chart-line-segment chart-line-estimate${b.negative ? ' is-warning' : ''}`
      }));
    }

    // X-axis labels and interactive point marks.
    const marks = [];
    points.forEach((point, i) => {
      const cx = xAt(i), cy = yAt(point.value);
      const xLabel = svgEl(document, 'text', {
        x: cx, y: 216 - 12,
        class: 'chart-axis-label',
        'text-anchor': i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'
      });
      xLabel.textContent = shortMonth(point.month);
      plot.append(xLabel);

      const changePart = point.changeText === null
        ? ''
        : `, ${signOf(point.changeText) > 0 ? '+' : ''}${money(point.changeText, currency)} from prior month`;
      const ariaLabel = `${dateLabel(point.date)}, ${point.kind === 'checked' ? 'checked balance' : 'estimated balance'}, ${money(point.balanceText, currency)}${changePart}${point.negative ? ', below zero' : ''}`;

      const group = svgEl(document, 'g', {class: 'chart-mark', 'aria-label': ariaLabel});
      group.append(svgEl(document, 'circle', {cx, cy, r: 22, class: 'chart-hit'}));
      group.append(svgEl(document, 'circle', {
        cx, cy, r: 6,
        class: `chart-point ${point.kind === 'checked' ? 'chart-point-checked' : 'chart-point-estimate'}${point.negative ? ' is-warning' : ''}`
      }));

      const tagY = cy - 12 < 18 ? cy + 20 : cy - 12;
      const tag = svgEl(document, 'text', {
        x: cx, y: tagY,
        class: `chart-point-tag${point.negative ? ' is-warning' : ''}`,
        'text-anchor': i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'
      });
      tag.textContent = point.kind === 'checked' ? 'checked' : 'estimate';
      group.append(tag);

      plot.append(group);
      marks.push(group);
    });

    const updateReadout = index => {
      const point = points[index];
      readout.replaceChildren();
      const head = htmlEl(document, 'p', undefined, 'chart-readout-main');
      head.append(
        htmlEl(document, 'strong', `${dateLabel(point.date)} · ${point.label}`),
        htmlEl(document, 'span', money(point.balanceText, currency), `amount${point.negative ? ' chart-text-warning' : ''}`)
      );
      const parts = [];
      if (point.changeText !== null) {
        parts.push(`${signOf(point.changeText) > 0 ? '+' : ''}${money(point.changeText, currency)} vs previous month-end`);
      } else {
        parts.push('Starting balance checked against bank balances');
      }
      if (point.negative) parts.push('Below zero');
      readout.append(head, htmlEl(document, 'p', parts.join(' · '), 'chart-readout-detail'));
    };

    wireChartMarks(marks, {initialIndex: 0, onSelect: updateReadout});
    wrap.append(plot);
  }

  wrap.append(readout);
  return wrap;
}

/* ---------- 2. Budget against spent ---------- */

/**
 * Map a buildBudgetReport() result into grouped Target vs Spent bar items.
 * Budgeted categories only. Missing actual spending stays null (never zero).
 */
/** @returns {any} */
export function mapBudgetComparisonChart(report) {
  if (!report || !report.available || !report.rows?.length) {
    return {available: false, currency: report?.currency ?? null, items: [], scale: null, hasOver: false, hasSpending: false};
  }
  const items = report.rows.map(row => ({
    key: row.key,
    label: row.label,
    targetText: row.target,
    targetValue: Number(row.target),
    spentText: row.actual,
    spentValue: row.actual === null ? null : Number(row.actual),
    remainingText: row.remaining,
    over: Boolean(row.over),
    estimateText: row.estimate?.amount ?? null
  }));
  const numericValues = [];
  for (const item of items) {
    numericValues.push(item.targetValue);
    if (item.spentValue !== null) numericValues.push(item.spentValue);
  }
  const rawMin = Math.min(0, ...numericValues);
  const rawMax = Math.max(0, ...numericValues);
  const scale = niceScale(rawMin, rawMax, {targetTicks: 4, includeZero: true});
  return {
    available: true,
    currency: report.currency,
    items,
    scale,
    hasOver: items.some(item => item.over),
    hasSpending: items.some(item => item.spentValue !== null)
  };
}

/** Render the Budget against spent horizontal grouped bar chart above the budget rows. */
export function renderBudgetComparisonChart({document, report, money}) {
  const model = mapBudgetComparisonChart(report);
  if (!model.available) return null;

  const wrap = htmlEl(document, 'figure', undefined, 'chart-card planning-chart', {'data-chart': 'budget-comparison'});
  const legendItems = [
    {label: 'Target', swatchClass: 'chart-swatch-target'},
    {label: 'Spent', swatchClass: 'chart-swatch-out'}
  ];
  if (model.hasOver) legendItems.push({label: 'Over target', swatchClass: 'chart-swatch-warning'});
  wrap.append(buildChartLegend(document, legendItems));

  const readout = createChartReadout(document, {id: 'budget-chart-readout'});
  const rowHeight = 48;
  const pad = {top: 10, right: 44, bottom: 30, left: 112};
  const svgWidth = 440;
  const plotWidth = svgWidth - pad.left - pad.right;
  const plotHeight = model.items.length * rowHeight;
  const svgHeight = pad.top + plotHeight + pad.bottom;

  const plot = svgEl(document, 'svg', {
    class: 'chart-svg',
    viewBox: `0 0 ${svgWidth} ${svgHeight}`,
    role: 'img',
    'aria-label': `Budget target compared with spending for ${model.items.length} ${model.items.length === 1 ? 'category' : 'categories'}`
  });

  if (plot) {
    const {scale, items, currency} = model;
    const xSpan = scale.max - scale.min || 1;
    const xAt = value => pad.left + ((value - scale.min) / xSpan) * plotWidth;
    const xZero = xAt(0);

    // Vertical gridlines and round x-axis ticks.
    for (const tick of scale.ticks) {
      const x = xAt(tick);
      plot.append(svgEl(document, 'line', {
        x1: x, y1: pad.top, x2: x, y2: pad.top + plotHeight,
        class: tick === 0 ? 'chart-zero-line' : 'chart-grid-line'
      }));
      const label = svgEl(document, 'text', {
        x, y: svgHeight - 8,
        class: 'chart-axis-label',
        'text-anchor': tick === scale.min ? 'start' : tick === scale.max ? 'end' : 'middle'
      });
      label.textContent = formatAxisAmount(tick, currency);
      plot.append(label);
    }

    const marks = [];
    items.forEach((item, i) => {
      const rowY = pad.top + i * rowHeight;
      const spentDesc = item.spentText === null
        ? 'no spending recorded yet'
        : `${money(item.spentText, currency)} spent${item.over ? `, ${money(negateExact(item.remainingText), currency)} over target` : `, ${money(item.remainingText, currency)} left`}`;
      const ariaLabel = `${item.label}: target ${money(item.targetText, currency)}, ${spentDesc}`;

      const group = svgEl(document, 'g', {class: 'chart-mark', 'aria-label': ariaLabel});
      group.append(svgEl(document, 'rect', {x: 0, y: rowY, width: svgWidth, height: rowHeight, rx: 6, class: 'chart-hit-row'}));

      // Category label.
      const name = svgEl(document, 'text', {
        x: pad.left - 8, y: rowY + rowHeight / 2 + 4,
        class: 'chart-cat-label',
        'text-anchor': 'end'
      });
      name.textContent = clampText(item.label, 15);
      group.append(name);

      // Bar 1: Target (top bar of the pair).
      const targetX = Math.min(xZero, xAt(item.targetValue));
      const targetW = Math.max(2, Math.abs(xAt(item.targetValue) - xZero));
      group.append(svgEl(document, 'rect', {
        x: targetX, y: rowY + 9, width: targetW, height: 12, rx: 2,
        class: 'chart-bar-target'
      }));

      // Bar 2: Spent (bottom bar of the pair). Omitted when spent is null (missing != zero).
      if (item.spentValue !== null) {
        const spentEnd = xAt(item.spentValue);
        const spentX = Math.min(xZero, spentEnd);
        const spentW = item.spentValue === 0 ? 2 : Math.max(2, Math.abs(spentEnd - xZero));
        group.append(svgEl(document, 'rect', {
          x: spentX, y: rowY + 25, width: spentW, height: 12, rx: 2,
          class: `chart-bar-spent${item.over ? ' is-over' : ''}${item.spentValue < 0 ? ' is-negative' : ''}`
        }));
        if (item.over) {
          const rightEdge = spentX + spentW + 6;
          const fitsRight = rightEdge + 28 <= svgWidth;
          const overLabel = svgEl(document, 'text', {
            x: fitsRight ? rightEdge : Math.max(spentX + spentW - 4, spentX + 2),
            y: rowY + 35,
            class: 'chart-over-label',
            'text-anchor': fitsRight ? 'start' : 'end'
          });
          overLabel.textContent = 'over';
          group.append(overLabel);
        }
      }

      plot.append(group);
      marks.push(group);
    });

    const updateReadout = index => {
      const item = items[index];
      readout.replaceChildren();
      const head = htmlEl(document, 'p', undefined, 'chart-readout-main');
      head.append(htmlEl(document, 'strong', item.label));
      if (item.over) {
        head.append(htmlEl(document, 'span', `${money(negateExact(item.remainingText), currency)} over`, 'amount chart-text-warning'));
      } else if (item.remainingText !== null) {
        head.append(htmlEl(document, 'span', `${money(item.remainingText, currency)} left`, 'amount'));
      } else {
        head.append(htmlEl(document, 'span', 'No spending recorded yet', 'chart-readout-muted'));
      }
      const detailParts = [`Target ${money(item.targetText, currency)}`];
      if (item.spentText !== null) detailParts.push(`Spent ${money(item.spentText, currency)}`);
      else detailParts.push('Spent unavailable (not $0)');
      if (item.estimateText !== null) detailParts.push(`Est. month-end ${money(item.estimateText, currency)}`);
      readout.append(head, htmlEl(document, 'p', detailParts.join(' · '), 'chart-readout-detail'));
    };

    const initialIndex = Math.max(0, items.findIndex(item => item.over));
    wireChartMarks(marks, {initialIndex, onSelect: updateReadout});
    wrap.append(plot);
  }

  wrap.append(readout);
  return wrap;
}

/* ---------- 3. Monthly spending histogram ---------- */

/**
 * Collect the complete-month spending population at the current account scope,
 * using the exact same monthly spending totals and source rules as Home.
 */
export function buildMonthlySpendingPopulation({history, view, reader, today, checkedMonth = null}) {
  const basis = evidenceBasis({history, view, checkedMonth});
  const account = view.scope.accountId ? view.accounts.find(a => a.accountId === view.scope.accountId) : null;
  const accountLabel = account ? account.displayName : 'All accounts';
  if (!basis.currency) {
    return {
      available: false,
      reason: view.accounts.length ? 'mixed-currency' : 'no-accounts',
      currency: null,
      accountLabel,
      context: basis.context,
      months: [],
      excluded: {partial: 0, noData: 0, incomparable: 0, total: 0},
      byMonth: new Map()
    };
  }
  const bounds = periodBounds({basis, view, today});
  const allMonths = monthRange(bounds.first, bounds.last);
  const months = [];
  const excluded = {partial: 0, noData: 0, incomparable: 0, total: 0};
  const byMonth = new Map();

  for (const month of allMonths) {
    const row = resolveMonth({basis, reader}, month);
    const entry = {
      month,
      spendingText: row.spending,
      value: row.spending === null ? null : Number(row.spending),
      source: row.source,
      sourceTag: sourceTag(row.source),
      eligible: COMPLETE_SPENDING_SOURCES.has(row.source) && row.spending !== null
    };
    byMonth.set(month, entry);
    if (entry.eligible) {
      months.push(entry);
    } else {
      excluded.total++;
      if (row.source === SOURCES.partial) excluded.partial++;
      else if (row.source === SOURCES.incomparable) excluded.incomparable++;
      else excluded.noData++;
    }
  }
  return {
    available: true,
    reason: null,
    currency: basis.currency,
    accountLabel,
    context: basis.context,
    months,
    excluded,
    byMonth
  };
}

/** Exact decimal median of sorted eligible month entries. */
function exactMedian(sorted) {
  const n = sorted.length;
  if (!n) return {value: null, text: null};
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) {
    return {value: sorted[mid].value, text: sorted[mid].spendingText};
  }
  const text = exactScale(addExact(sorted[mid - 1].spendingText, sorted[mid].spendingText), 1, 2);
  return {value: Number(text), text};
}

/**
 * Map a monthly spending population into either:
 * - mode 'empty' (0 complete months)
 * - mode 'dots' (1 to 5 complete months: one dot per month on a single axis)
 * - mode 'bins' (6+ complete months: 6 to 10 equal-width bins with round edges)
 */
export function mapSpendingHistogram(population, {chosenMonth = null} = {}) {
  if (!population || !population.available) {
    return {
      available: false,
      reason: population?.reason ?? 'no-accounts',
      currency: null,
      accountLabel: population?.accountLabel ?? 'All accounts',
      mode: 'unavailable',
      sampleSize: 0,
      excluded: population?.excluded ?? {partial: 0, noData: 0, incomparable: 0, total: 0}
    };
  }
  const {months, currency, accountLabel, excluded, byMonth} = population;
  const sampleSize = months.length;
  const chosenRecord = chosenMonth ? byMonth?.get(chosenMonth) ?? null : null;
  const chosen = months.find(m => m.month === chosenMonth) ?? null;
  const chosenStatus = !chosenMonth ? 'none'
    : chosen ? 'included'
    : !chosenRecord ? 'missing'
    : chosenRecord.source === SOURCES.partial ? 'partial'
    : chosenRecord.source === SOURCES.incomparable ? 'incomparable'
    : 'no-data';

  if (sampleSize === 0) {
    return {
      available: true, reason: null, currency, accountLabel, mode: 'empty',
      sampleSize: 0, excluded, median: null, medianText: null, chosen: null, chosenMonth, chosenStatus,
      bins: [], dots: [], scale: null
    };
  }

  const sorted = [...months].sort((a, b) => a.value - b.value || a.month.localeCompare(b.month));
  const median = exactMedian(sorted);

  if (sampleSize < HISTOGRAM_MIN_MONTHS) {
    const values = sorted.map(m => m.value);
    const scale = niceScale(Math.min(...values), Math.max(...values), {targetTicks: 5, includeZero: false});
    const dots = sorted.map((m, index) => ({
      index,
      month: m.month,
      spendingText: m.spendingText,
      value: m.value,
      source: m.source,
      sourceTag: m.sourceTag,
      isChosen: m.month === chosenMonth
    }));
    return {
      available: true, reason: null, currency, accountLabel, mode: 'dots',
      sampleSize, excluded, median: median.value, medianText: median.text,
      chosen, chosenMonth, chosenStatus,
      dots, bins: [], scale, crossesZero: scale.min < 0 && scale.max > 0
    };
  }

  const values = sorted.map(m => m.value);
  const edges = niceBinEdges(values, {minBins: 6, maxBins: 10});
  const binCount = edges.length - 1;
  const bins = Array.from({length: binCount}, (_, i) => ({
    index: i,
    low: edges[i],
    high: edges[i + 1],
    inclusiveHigh: i === binCount - 1,
    /** @type {any[]} */
    months: [],
    count: 0,
    containsChosen: false
  }));

  for (const item of months) {
    let idx = binCount - 1;
    for (let i = 0; i < binCount; i++) {
      const inBin = i === binCount - 1
        ? item.value >= bins[i].low - 1e-9 && item.value <= bins[i].high + 1e-9
        : item.value >= bins[i].low - 1e-9 && item.value < bins[i].high - 1e-9;
      if (inBin) { idx = i; break; }
    }
    bins[idx].months.push(item);
  }
  for (const bin of bins) {
    bin.months.sort((a, b) => b.month.localeCompare(a.month));
    bin.count = bin.months.length;
    bin.containsChosen = Boolean(chosenMonth && bin.months.some(m => m.month === chosenMonth));
  }

  const minEdge = edges[0], maxEdge = /** @type {number} */ (edges.at(-1));
  return {
    available: true, reason: null, currency, accountLabel, mode: 'bins',
    sampleSize, excluded, median: median.value, medianText: median.text,
    chosen, chosenMonth, chosenStatus,
    edges, minEdge, maxEdge, bins, dots: [],
    maxCount: Math.max(...bins.map(b => b.count), 1),
    crossesZero: minEdge < 0 && maxEdge > 0
  };
}

function excludedSummaryText(excluded) {
  if (!excluded?.total) return '';
  const parts = [];
  if (excluded.partial) parts.push(`${excluded.partial} partial ${excluded.partial === 1 ? 'month' : 'months'}`);
  if (excluded.noData) parts.push(`${excluded.noData} ${excluded.noData === 1 ? 'month' : 'months'} with no data`);
  if (excluded.incomparable) parts.push(`${excluded.incomparable} not comparable ${excluded.incomparable === 1 ? 'month' : 'months'}`);
  if (!parts.length) return '';
  const joined = parts.length === 1 ? parts[0]
    : parts.length === 2 ? `${parts[0]} and ${parts[1]}`
    : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;
  return `${joined} left out because incomplete periods are not counted as complete spending.`;
}

/** Render the monthly spending histogram (or dot plot when sampleSize < 6). */
export function renderSpendingHistogram({document, histogram, money, monthLabel, shortMonth}) {
  if (!histogram) return null;
  if (!histogram.available) {
    const message = histogram.reason === 'mixed-currency'
      ? 'Choose one account to see the monthly spending distribution. Different currencies are not combined.'
      : 'No accounts yet. Monthly spending distribution appears after your first import.';
    return htmlEl(document, 'p', message, 'quiet-placeholder');
  }

  const container = htmlEl(document, 'div', undefined, 'histogram-wrap');
  const excludedLine = excludedSummaryText(histogram.excluded);

  if (histogram.mode === 'empty') {
    container.append(htmlEl(document, 'p', 'No complete months to plot yet. Reconciled, checked, reported, and manual months appear here.', 'quiet-placeholder'));
    if (excludedLine) container.append(htmlEl(document, 'p', excludedLine, 'chart-footnote'));
    return container;
  }

  const {currency, sampleSize, median, medianText, chosen, chosenMonth, chosenStatus} = histogram;
  const wrap = htmlEl(document, 'figure', undefined, 'chart-card planning-chart', {'data-chart': 'spending-histogram', 'data-mode': histogram.mode});

  const sampleParts = [
    `${sampleSize} complete ${sampleSize === 1 ? 'month' : 'months'}`,
    histogram.accountLabel
  ];
  if (sampleSize < HISTOGRAM_MIN_MONTHS) sampleParts.push('shown as individual months');
  else if (sampleSize <= 12) sampleParts.push('small sample');
  wrap.append(htmlEl(document, 'p', sampleParts.join(' · '), 'chart-sample-note'));

  const legendItems = [
    {label: histogram.mode === 'bins' ? 'Complete months' : 'Month', swatchClass: 'chart-swatch-out'},
    {label: `Median (${money(medianText, currency)})`, swatchClass: 'chart-swatch-median'}
  ];
  if (chosen) {
    legendItems.push({label: `${shortMonth(chosen.month)} (${money(chosen.spendingText, currency)})`, swatchClass: 'chart-swatch-accent'});
  }
  wrap.append(buildChartLegend(document, legendItems));

  const readout = createChartReadout(document, {id: 'histogram-chart-readout'});

  if (histogram.mode === 'dots') {
    const svgWidth = 440, svgHeight = 148;
    const pad = {top: 34, right: 24, bottom: 34, left: 24};
    const plotWidth = svgWidth - pad.left - pad.right;
    const axisY = svgHeight - pad.bottom;
    const {scale, dots} = histogram;
    const xSpan = scale.max - scale.min || 1;
    const xAt = value => pad.left + ((value - scale.min) / xSpan) * plotWidth;

    const plot = svgEl(document, 'svg', {
      class: 'chart-svg',
      viewBox: `0 0 ${svgWidth} ${svgHeight}`,
      role: 'img',
      'aria-label': `Monthly spending for ${sampleSize} complete ${sampleSize === 1 ? 'month' : 'months'}`
    });

    if (plot) {
      // Axis line and round ticks.
      plot.append(svgEl(document, 'line', {x1: pad.left, y1: axisY, x2: pad.left + plotWidth, y2: axisY, class: 'chart-zero-line'}));
      for (const tick of scale.ticks) {
        const x = xAt(tick);
        plot.append(svgEl(document, 'line', {x1: x, y1: axisY, x2: x, y2: axisY + 5, class: 'chart-grid-line'}));
        const label = svgEl(document, 'text', {
          x, y: svgHeight - 8,
          class: 'chart-axis-label',
          'text-anchor': tick === scale.min ? 'start' : tick === scale.max ? 'end' : 'middle'
        });
        label.textContent = formatAxisAmount(tick, currency);
        plot.append(label);
      }
      if (histogram.crossesZero) {
        const zx = xAt(0);
        plot.append(svgEl(document, 'line', {x1: zx, y1: pad.top, x2: zx, y2: axisY, class: 'chart-zero-line'}));
      }

      // Median marker.
      const medX = xAt(median);
      plot.append(svgEl(document, 'line', {x1: medX, y1: pad.top - 8, x2: medX, y2: axisY, class: 'chart-ref-median'}));
      const medLabel = svgEl(document, 'text', {
        x: medX, y: pad.top - 14,
        class: 'chart-ref-label',
        'text-anchor': medX < pad.left + 44 ? 'start' : medX > svgWidth - pad.right - 44 ? 'end' : 'middle'
      });
      medLabel.textContent = 'Median';
      plot.append(medLabel);

      // Stack nearby dots vertically so overlapping months stay selectable.
      const placed = [];
      const marks = [];
      dots.forEach(dot => {
        const cx = xAt(dot.value);
        let stack = 0;
        for (const prev of placed) {
          if (Math.abs(prev.cx - cx) < 16 && prev.stack === stack) stack++;
        }
        placed.push({cx, stack});
        const cy = axisY - 16 - stack * 16;

        const ariaLabel = `${monthLabel(dot.month)}: ${money(dot.spendingText, currency)}, ${dot.sourceTag}${dot.isChosen ? ', chosen Planning month' : ''}`;
        const group = svgEl(document, 'g', {class: 'chart-mark', 'aria-label': ariaLabel});
        group.append(svgEl(document, 'circle', {cx, cy, r: 22, class: 'chart-hit'}));
        group.append(svgEl(document, 'circle', {
          cx, cy, r: dot.isChosen ? 7 : 6,
          class: `chart-dot${dot.isChosen ? ' is-chosen' : ''}`
        }));
        plot.append(group);
        marks.push(group);
      });

      const updateReadout = index => {
        const dot = dots[index];
        readout.replaceChildren();
        const head = htmlEl(document, 'p', undefined, 'chart-readout-main');
        head.append(
          htmlEl(document, 'strong', monthLabel(dot.month)),
          htmlEl(document, 'span', money(dot.spendingText, currency), 'amount')
        );
        const detail = [dot.sourceTag, dot.isChosen ? 'Chosen Planning month' : ''].filter(Boolean).join(' · ');
        readout.append(head, htmlEl(document, 'p', detail, 'chart-readout-detail'));
      };

      const initialIndex = Math.max(0, dots.findIndex(d => d.isChosen));
      wireChartMarks(marks, {initialIndex, onSelect: updateReadout});
      wrap.append(plot);
    }
  } else {
    // Bins mode (6 to 10 equal-width bins with round edges).
    const svgWidth = 440, svgHeight = 204;
    const pad = {top: 34, right: 20, bottom: 34, left: 36};
    const plotWidth = svgWidth - pad.left - pad.right;
    const plotHeight = svgHeight - pad.top - pad.bottom;
    const {bins, edges, minEdge, maxEdge, maxCount} = histogram;
    const yTicks = integerTicks(maxCount);
    const yMax = Math.max(1, /** @type {number} */ (yTicks.at(-1)) || 1);
    const xSpan = maxEdge - minEdge || 1;
    const xAt = value => pad.left + ((value - minEdge) / xSpan) * plotWidth;
    const yAt = count => pad.top + plotHeight - (count / yMax) * plotHeight;

    const plot = svgEl(document, 'svg', {
      class: 'chart-svg',
      viewBox: `0 0 ${svgWidth} ${svgHeight}`,
      role: 'img',
      'aria-label': `Monthly spending histogram across ${sampleSize} complete months in ${bins.length} bins`
    });

    if (plot) {
      // Y-axis gridlines and whole-number month counts.
      for (const tick of yTicks) {
        const y = yAt(tick);
        plot.append(svgEl(document, 'line', {
          x1: pad.left, y1: y, x2: pad.left + plotWidth, y2: y,
          class: tick === 0 ? 'chart-zero-line' : 'chart-grid-line'
        }));
        const label = svgEl(document, 'text', {
          x: pad.left - 8, y: y + 4,
          class: 'chart-axis-label',
          'text-anchor': 'end'
        });
        label.textContent = String(tick);
        plot.append(label);
      }

      // X-axis round edge labels (stride so labels never overlap at 390px).
      const labelStep = edges.length > 7 ? 2 : 1;
      edges.forEach((edge, i) => {
        const isLast = i === edges.length - 1;
        if (i % labelStep !== 0 && !isLast) return;
        if (isLast && (edges.length - 1) % labelStep === 1 && edges.length > 7) return;
        const x = xAt(edge);
        const label = svgEl(document, 'text', {
          x, y: svgHeight - 8,
          class: 'chart-axis-label',
          'text-anchor': i === 0 ? 'start' : isLast ? 'end' : 'middle'
        });
        label.textContent = formatAxisAmount(edge, currency);
        plot.append(label);
      });

      if (histogram.crossesZero) {
        const zx = xAt(0);
        plot.append(svgEl(document, 'line', {x1: zx, y1: pad.top, x2: zx, y2: pad.top + plotHeight, class: 'chart-zero-line'}));
      }

      // Histogram bars; non-empty bins are focusable/selectable marks.
      const marks = [];
      const interactiveBins = [];
      for (const bin of bins) {
        const x1 = xAt(bin.low);
        const x2 = xAt(bin.high);
        const barW = Math.max(4, x2 - x1 - 3);
        const barX = x1 + 1.5;
        if (!bin.count) continue;
        const barY = yAt(bin.count);
        const barH = Math.max(3, pad.top + plotHeight - barY);
        const rangeText = `${formatAxisAmount(bin.low, currency)} to ${formatAxisAmount(bin.high, currency)}`;
        const ariaLabel = `${rangeText}: ${bin.count} ${bin.count === 1 ? 'month' : 'months'}${bin.containsChosen ? ', includes chosen Planning month' : ''}`;

        const group = svgEl(document, 'g', {class: 'chart-mark', 'aria-label': ariaLabel});
        // Full-column hit target so short 1-month bars remain easy to tap on touchscreens.
        group.append(svgEl(document, 'rect', {
          x: x1, y: pad.top, width: Math.max(24, x2 - x1), height: plotHeight,
          class: 'chart-hit'
        }));
        group.append(svgEl(document, 'rect', {
          x: barX, y: barY, width: barW, height: barH, rx: 3,
          class: `chart-hist-bar${bin.containsChosen ? ' is-chosen' : ''}`
        }));
        plot.append(group);
        marks.push(group);
        interactiveBins.push(bin);
      }

      // Median reference line.
      const medX = xAt(median);
      plot.append(svgEl(document, 'line', {x1: medX, y1: pad.top - 8, x2: medX, y2: pad.top + plotHeight, class: 'chart-ref-median'}));
      const medLabel = svgEl(document, 'text', {
        x: medX, y: pad.top - 14,
        class: 'chart-ref-label',
        'text-anchor': medX < pad.left + 44 ? 'start' : medX > svgWidth - pad.right - 44 ? 'end' : 'middle'
      });
      medLabel.textContent = 'Median';
      plot.append(medLabel);

      // Chosen Planning month marker line (only when in the complete population).
      if (chosen) {
        const chosenX = xAt(chosen.value);
        plot.append(svgEl(document, 'line', {x1: chosenX, y1: pad.top - 8, x2: chosenX, y2: pad.top + plotHeight, class: 'chart-ref-chosen'}));
        const nearMedian = Math.abs(chosenX - medX) < 52;
        const chosenLabel = svgEl(document, 'text', {
          x: chosenX, y: nearMedian ? pad.top - 2 : pad.top - 14,
          class: 'chart-ref-label is-chosen',
          'text-anchor': chosenX < pad.left + 44 ? 'start' : chosenX > svgWidth - pad.right - 44 ? 'end' : 'middle'
        });
        chosenLabel.textContent = shortMonth(chosen.month);
        plot.append(chosenLabel);
      }

      const updateReadout = index => {
        const bin = interactiveBins[index];
        if (!bin) return;
        readout.replaceChildren();
        const rangeText = `${formatAxisAmount(bin.low, currency)} to ${formatAxisAmount(bin.high, currency)}`;
        const head = htmlEl(document, 'p', undefined, 'chart-readout-main');
        head.append(
          htmlEl(document, 'strong', rangeText),
          htmlEl(document, 'span', `${bin.count} ${bin.count === 1 ? 'month' : 'months'}`, 'chart-readout-count')
        );
        const list = htmlEl(document, 'ul', undefined, 'chart-bin-months');
        for (const m of bin.months) {
          const item = htmlEl(document, 'li');
          if (m.month === chosenMonth) item.dataset.chosen = 'true';
          item.append(
            htmlEl(document, 'span', `${monthLabel(m.month)}${m.month === chosenMonth ? ' (chosen)' : ''}`),
            htmlEl(document, 'span', `${money(m.spendingText, currency)} · ${m.sourceTag}`, 'amount')
          );
          list.append(item);
        }
        readout.append(head, list);
      };

      const initialIndex = Math.max(0, interactiveBins.findIndex(b => b.containsChosen));
      wireChartMarks(marks, {initialIndex, onSelect: updateReadout});
      wrap.append(plot);
    }
  }

  wrap.append(readout);
  container.append(wrap);

  if (chosenMonth && chosenStatus !== 'included' && chosenStatus !== 'none') {
    const reason = chosenStatus === 'partial' ? 'is partial'
      : chosenStatus === 'incomparable' ? 'is not comparable'
      : 'has no complete spending data';
    container.append(htmlEl(document, 'p', `${monthLabel(chosenMonth)} ${reason}, so it is not marked on the distribution.`, 'chart-footnote'));
  }
  if (excludedLine) {
    container.append(htmlEl(document, 'p', excludedLine, 'chart-footnote'));
  }
  return container;
}
