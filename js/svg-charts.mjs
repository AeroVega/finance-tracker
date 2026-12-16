// @ts-check
/* Shared helpers for hand-drawn SVG charts: round-tick linear scales, round-edge
   histogram bins, compact axis tick labels, legends, in-place readouts, and
   roving keyboard focus across interactive marks. Zero dependencies. */

export const SVG_NS = 'http://www.w3.org/2000/svg';

const NICE_MULTIPLIERS = [1, 2, 2.5, 5];
const FALLBACK_MULTIPLIERS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8];

/** Round floating-point noise from decimal step arithmetic (e.g. 0.30000000000000004). */
function cleanFloat(value) {
  if (!Number.isFinite(value) || Object.is(value, -0) || Math.abs(value) < 1e-12) return 0;
  return Number(value.toPrecision(12));
}

/** Pick a round step >= rawStep from the given 1-2-2.5-5 (or fallback) ladder. */
export function niceStep(rawStep, multipliers = NICE_MULTIPLIERS) {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const exponent = Math.floor(Math.log10(rawStep));
  const base = 10 ** exponent;
  const fraction = rawStep / base;
  for (const m of multipliers) {
    if (m >= fraction - 1e-9) return cleanFloat(m * base);
  }
  return cleanFloat(10 * base);
}

/**
 * Linear scale with round tick values covering [rawMin, rawMax].
 * Always returns at least two ticks and a positive span (max > min).
 */
/** @returns {{min: number, max: number, step: number, ticks: number[]}} */
export function niceScale(rawMin, rawMax, {targetTicks = 5, includeZero = false} = {}) {
  let lo = Number.isFinite(rawMin) ? rawMin : 0;
  let hi = Number.isFinite(rawMax) ? rawMax : 0;
  if (lo > hi) [lo, hi] = [hi, lo];
  if (includeZero) {
    if (lo > 0) lo = 0;
    if (hi < 0) hi = 0;
  }
  if (hi - lo <= Math.max(1e-9, Math.abs(lo) * 1e-12)) {
    if (lo === 0) {
      return {min: 0, max: 100, step: 25, ticks: [0, 25, 50, 75, 100]};
    }
    const pad = niceStep(Math.max(Math.abs(lo) * 0.25, 1));
    lo = includeZero && lo > 0 ? 0 : cleanFloat(lo - pad);
    hi = includeZero && hi < 0 ? 0 : cleanFloat(hi + pad);
  }
  const count = Math.max(2, targetTicks);
  const rawStep = (hi - lo) / (count - 1);
  let step = niceStep(rawStep);
  if (!Number.isFinite(step) || step <= 0) step = 1;
  let min = cleanFloat(Math.floor(lo / step + 1e-9) * step);
  let max = cleanFloat(Math.ceil(hi / step - 1e-9) * step);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    min = cleanFloat(lo);
    max = cleanFloat(hi > lo ? hi : lo + step);
  }
  let steps = Math.max(1, Math.round((max - min) / step));
  if (!Number.isFinite(steps) || steps > 100) {
    step = niceStep((max - min) / (count - 1));
    if (!Number.isFinite(step) || step <= 0) step = (max - min) / (count - 1) || 1;
    steps = Math.min(100, Math.max(1, Math.round((max - min) / step)));
  }
  /** @type {number[]} */
  const ticks = [];
  for (let i = 0; i <= steps; i++) {
    ticks.push(cleanFloat(min + i * step));
  }
  return {min, max: /** @type {number} */ (ticks.at(-1)), step, ticks};
}

/**
 * Compute equal-width histogram bins with round edges.
 * Guarantees bin count in [minBins, maxBins] (default 6 to 10).
 */
export function niceBinEdges(values, {minBins = 6, maxBins = 10} = {}) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of finite) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const target = Math.min(maxBins, Math.max(minBins, Math.round(Math.sqrt(finite.length) * 1.5)));
  if (hi - lo <= Math.max(1e-9, Math.abs(lo) * 1e-12)) {
    const baseWidth = niceStep(Math.max(Math.abs(lo) * 0.1, 50));
    const half = Math.floor(minBins / 2);
    const start = cleanFloat(Math.floor(lo / baseWidth) * baseWidth - half * baseWidth);
    return Array.from({length: minBins + 1}, (_, i) => cleanFloat(start + i * baseWidth));
  }

  const buildForWidth = width => {
    let start = cleanFloat(Math.floor(lo / width + 1e-9) * width);
    let end = cleanFloat(Math.ceil(hi / width - 1e-9) * width);
    if (end <= start) end = cleanFloat(start + width);
    const count = Math.round((end - start) / width);
    return {width, start, end, count};
  };

  const search = multipliers => {
    const raw = (hi - lo) / target;
    const baseExp = Math.floor(Math.log10(raw));
    const candidates = [];
    for (let exp = baseExp - 1; exp <= baseExp + 1; exp++) {
      const pow = 10 ** exp;
      for (const m of multipliers) {
        const w = cleanFloat(m * pow);
        if (w <= 0) continue;
        const result = buildForWidth(w);
        if (result.count >= minBins && result.count <= maxBins) {
          candidates.push(result);
        }
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => Math.abs(a.count - target) - Math.abs(b.count - target) || a.width - b.width);
    return candidates[0];
  };

  const chosen = search(NICE_MULTIPLIERS) ?? search(FALLBACK_MULTIPLIERS);
  if (chosen) {
    return Array.from({length: chosen.count + 1}, (_, i) => cleanFloat(chosen.start + i * chosen.width));
  }
  // Last-resort fallback: exact equal width over [lo, hi] using minBins.
  const step = cleanFloat((hi - lo) / minBins);
  return Array.from({length: minBins + 1}, (_, i) => cleanFloat(lo + i * step));
}

/** Compact currency tick label for axes (e.g. "$1.5k", "-$500"). Exact values stay in readouts. */
export function formatAxisAmount(value, currency = 'USD') {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  const compact = abs >= 1000;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact ? (abs % 1000 === 0 ? 0 : 1) : (Number.isInteger(value) ? 0 : 2)
    }).format(value === 0 ? 0 : value);
  } catch {
    const sign = value < 0 ? '-' : '';
    const text = compact ? `${cleanFloat(abs / 1000)}k` : String(cleanFloat(abs));
    return `${sign}${currency ? `${currency} ` : ''}${text}`;
  }
}

/** Create an SVG element with attributes, or null when the DOM lacks createElementNS. */
export function svgEl(document, tag, attrs = {}) {
  if (!document?.createElementNS) return null;
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
  return node;
}

/** Create an HTML element with optional text, class name and attributes. */
export function htmlEl(document, tag, text, className, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
  return node;
}

/** Build an accessible legend list matching the app's existing legend style. */
export function buildChartLegend(document, items) {
  const list = htmlEl(document, 'ul', undefined, 'chart-legend');
  for (const item of items) {
    const li = htmlEl(document, 'li');
    const swatch = htmlEl(document, 'span', undefined, `chart-swatch ${item.swatchClass ?? ''}`.trim(), {'aria-hidden': 'true'});
    li.append(swatch, htmlEl(document, 'span', item.label));
    list.append(li);
  }
  return list;
}

/** Create an in-place readout region updated on tap, click, or keyboard focus. */
/** @param {any} document @param {{id?: string, className?: string}} [options] */
export function createChartReadout(document, {id, className = 'chart-readout'} = /** @type {{id?: string, className?: string}} */ ({})) {
  return htmlEl(document, 'div', undefined, className, {id, 'aria-live': 'polite'});
}

/**
 * Wire tap, click, focus, and roving keyboard navigation (Arrow keys, Home, End)
 * across interactive chart marks. Selecting or focusing a mark updates the
 * readout in place without requiring hover.
 */
/** @param {any[]} marks @param {{initialIndex?: number, onSelect?: (index: number, mark: any) => void}} [options] */
export function wireChartMarks(marks, {initialIndex = 0, onSelect = () => {}} = {}) {
  if (!marks.length) return {select(/** @type {number} */ _index) {}, getIndex: () => -1};
  let activeIndex = Math.max(0, Math.min(initialIndex, marks.length - 1));

  const applySelection = (index, {moveFocus = false} = {}) => {
    if (index < 0 || index >= marks.length) return;
    activeIndex = index;
    marks.forEach((mark, i) => {
      const selected = i === activeIndex;
      mark.setAttribute('tabindex', selected ? '0' : '-1');
      mark.setAttribute('aria-pressed', String(selected));
      if (mark.dataset) mark.dataset.selected = String(selected);
    });
    onSelect(activeIndex, marks[activeIndex]);
    if (moveFocus) marks[activeIndex].focus?.();
  };

  marks.forEach((mark, index) => {
    mark.setAttribute('role', 'button');
    mark.setAttribute('tabindex', index === activeIndex ? '0' : '-1');
    mark.setAttribute('aria-pressed', String(index === activeIndex));
    if (mark.dataset) mark.dataset.selected = String(index === activeIndex);

    mark.addEventListener('click', () => applySelection(index));
    mark.addEventListener('focus', () => applySelection(index));
    mark.addEventListener('keydown', event => {
      /** @type {number | null} */
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % marks.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + marks.length) % marks.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = marks.length - 1;
      else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        applySelection(index);
        return;
      }
      if (next !== null) {
        event.preventDefault();
        applySelection(next, {moveFocus: true});
      }
    });
  });

  onSelect(activeIndex, marks[activeIndex]);
  return {
    select: index => applySelection(index),
    getIndex: () => activeIndex
  };
}
