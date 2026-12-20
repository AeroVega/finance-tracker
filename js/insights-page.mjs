/* Insights page and its Home card. Builds DOM from buildInsights results; every
   change is a staged planning record through onDismiss or onRestore, saved with
   the rest of the draft. See docs/DESIGN.md#insights. */
import {rateLabel, sourceTag, SOURCES} from './home-period-report.mjs';
import {INSIGHT_LIMIT} from './insights.mjs';

const points = tenths => `${(Math.abs(tenths) / 10).toFixed(1)} points`;
const FAILED = 'Insights could not be calculated. Your records are unchanged. More, Recovery and diagnostics, lists the report under Recent problems.';
const WITHHELD = {
  'no-accounts':() => 'Insights need an account with imported transactions. Add an account and import a file first.',
  currency:() => 'Insights need one currency. Your accounts use more than one, and currencies are never combined.',
  'missing-months':(item, monthLabel) => `Spending, savings and large-transaction checks need money in and out for every compared month. Missing: ${[...item.months].sort().map(monthLabel).join(', ')}. Missing data is not zero.`,
  'not-broken-down':() => 'Category checks need category detail for every compared month. Some history months are not broken down by category.',
  'savings-not-applicable':() => 'No savings-rate check: money in was zero or less in the month or the three months before.',
  'projection-blocked':() => 'No cash-flow check: the cash projection is blocked. Planning lists what it needs.'
};

export function mountInsightsPage({$, node, money, monthLabel, dateLabel, onDismiss, onRestore, onOpenCategory, onOpenActivity, onOpenMonth, onOpenPlanning}) {
  let result = null, editable = false, failed = false;
  const buttons = [];

  const headline = finding => {
    const m = value => money(value, finding.currency);
    if (finding.type === 'category') return `${finding.label} spending was ${m(finding.now)} in ${monthLabel(finding.month)}`;
    if (finding.type === 'savings') return `Savings rate was ${rateLabel(finding.rate)} in ${monthLabel(finding.month)}`;
    if (finding.type === 'large') return `${finding.direction === 'income' ? 'Unusually large deposit' : 'Unusually large purchase'}: ${m(finding.amount)}`;
    return `Cash may fall below zero by ${dateLabel(finding.firstNegative.date)}`;
  };
  function analysis(finding) {
    const m = value => money(value, finding.currency);
    if (finding.type === 'category') {
      const more = finding.change.startsWith('-') ? 'less' : 'more';
      return `${m(finding.change.replace(/^-/, ''))} ${more} than its average of ${m(finding.average)} over the three months before.`;
    }
    if (finding.type === 'savings') {
      const lower = finding.points < 0;
      return `${points(finding.points)} ${lower ? 'lower' : 'higher'} than the ${rateLabel(finding.usual)} rate of the three months before. That is ${m(finding.impact)} ${lower ? 'less' : 'more'} saved than at that rate.`;
    }
    if (finding.type === 'large') return `${finding.description || 'No description'} on ${dateLabel(finding.date)}. It is at least a quarter of the usual monthly ${finding.direction === 'income' ? 'money in' : 'money out'} of ${m(finding.average)}, and the description is not in every one of the three months before.`;
    const when = finding.sustained ? 'The average month lowers cash, so the shortfall continues unless something changes.'
      : 'The average month adds cash, so the shortfall is temporary at this pace.';
    return `The projection starts from ${m(finding.startBalance)} on ${dateLabel(finding.startDate)} and changes cash by ${m(finding.averageNet)} each month. Its lowest point is ${m(finding.lowest.balance)} on ${dateLabel(finding.lowest.date)}. ${when}`;
  }
  // Inputs: each compared month with its amount and source, so the reader can check the rule.
  function inputs(finding) {
    const list = node('ul', undefined, 'insight-inputs');
    const m = value => money(value, finding.currency);
    const item = (title, value, source) => {
      const li = node('li'); li.append(node('span', title), node('span', value, 'amount'));
      if (source) li.append(node('small', sourceTag(source)));
      list.append(li);
    };
    if (finding.type === 'category') {
      item(monthLabel(finding.month), m(finding.now), finding.source);
      for (const month of finding.months) item(monthLabel(month.month), m(month.spending), month.source);
    } else if (finding.type === 'savings') {
      item(`${monthLabel(finding.month)}: in ${m(finding.income)}, out ${m(finding.spending)}`, rateLabel(finding.rate), finding.source);
      for (const month of finding.months) item(monthLabel(month.month), `in ${m(month.income)}, out ${m(month.spending)}`, month.source);
    } else if (finding.type === 'large') {
      for (const month of finding.months) item(monthLabel(month.month), m(month.amount), month.source);
    } else {
      for (const point of finding.projection) item(`End of ${monthLabel(point.month)}`, m(point.balance));
    }
    return list;
  }
  const RULES = {
    category:'Shown when a category moves at least 25% and at least 50 from its average of the three months before.',
    savings:'Savings rate is (money in − money out) ÷ money in. Shown when it moves at least 5 points from the combined rate of the three months before.',
    large:'Shown when one transaction is at least a quarter of the usual monthly flow in its direction, the same rule the projection uses for one-offs.',
    'cash-risk':'Shown only when the projection is available and a projected month-end balance is below zero. It is a flat three-month average without seasonal bills.'
  };
  function link(finding) {
    const button = node('button', undefined, 'link-button'); button.type = 'button';
    if (finding.type === 'category' && finding.categoryId !== null) { button.textContent = `Show ${finding.label} in Activity`; button.addEventListener('click', () => onOpenCategory(finding.categoryId, finding.month)); }
    else if (finding.type === 'large') { button.textContent = 'Inspect the transaction'; button.addEventListener('click', () => onOpenActivity(finding.activityId)); }
    else if (finding.type === 'cash-risk') { button.textContent = 'Open the projection'; button.addEventListener('click', () => onOpenPlanning()); }
    else { button.textContent = `Open ${monthLabel(finding.month)} in Activity`; button.addEventListener('click', () => onOpenMonth(finding.month)); }
    return button;
  }
  function card(finding, dismissed) {
    const article = node('article', undefined, 'insight');
    article.dataset.type = finding.type;
    article.append(node('h3', headline(finding)), node('p', analysis(finding), 'insight-analysis'));
    const partial = (finding.months ?? []).some(month => month.source === SOURCES.partial) || finding.source === SOURCES.partial;
    if (partial) article.append(node('p', 'Some compared months are not checked against bank balances, so this can change after a balance check.', 'insight-qualifier'));
    const details = node('details', undefined, 'disclosure insight-details');
    const summary = node('summary', 'Inputs and rule'); const body = node('div', undefined, 'disclosure-body');
    body.append(inputs(finding), node('p', RULES[finding.type], 'field-help'));
    details.append(summary, body);
    const actions = node('div', undefined, 'insight-actions');
    actions.append(link(finding));
    const choice = node('button', dismissed ? 'Show again' : 'Got it', 'secondary-button'); choice.type = 'button';
    choice.disabled = !editable;
    choice.addEventListener('click', () => (dismissed ? onRestore : onDismiss)(finding));
    buttons.push(choice);
    actions.append(choice);
    article.append(details, actions);
    return article;
  }

  function drawHome() {
    const body = $('home-insights-body');
    body.replaceChildren();
    if (!result) { body.append(node('p', failed ? FAILED : 'Open a ledger to see what stands out.', 'block-meta')); return; }
    const count = result.shown.length;
    body.append(node('p', count ? `${count} ${count === 1 ? 'finding' : 'findings'} for ${monthLabel(result.month)}` : `Nothing stands out for ${monthLabel(result.month)}.`, 'block-meta'));
    if (count) body.append(node('p', headline(result.shown[0]), 'home-insight-lead'));
    else if (result.withheld.some(item => item.type !== 'cash-risk')) body.append(node('p', 'Some checks could not run. Insights says why.', 'block-meta'));
  }
  function drawPage() {
    buttons.length = 0;
    const list = $('insights-list'), dismissed = $('insights-dismissed-list'), notes = $('insights-withheld');
    list.replaceChildren(); dismissed.replaceChildren(); notes.replaceChildren();
    if (!result) { $('insights-meta').textContent = failed ? FAILED : 'Open a ledger to see insights.'; $('insights-dismissed').hidden = true; return; }
    const range = `${monthLabel(result.months[0])} to ${monthLabel(result.months.at(-1))}`;
    $('insights-meta').textContent = `${monthLabel(result.month)}, the last full month, compared with ${range}. At most ${INSIGHT_LIMIT} findings, largest dollar impact first.`;
    if (result.shown.length) for (const finding of result.shown) list.append(card(finding, false));
    else list.append(node('p', 'Nothing stands out. No finding meets its rule, or every finding is dismissed.', 'quiet-placeholder'));
    if (result.more) list.append(node('p', `${result.more} smaller ${result.more === 1 ? 'finding is' : 'findings are'} not shown. Dismiss one to see the next.`, 'field-help'));
    for (const item of result.withheld) notes.append(node('li', WITHHELD[item.reason](item, monthLabel)));
    $('insights-withheld-wrap').hidden = !result.withheld.length;
    $('insights-dismissed').hidden = !result.dismissed.length;
    $('insights-dismissed-count').textContent = String(result.dismissed.length);
    for (const finding of result.dismissed) dismissed.append(card(finding, true));
  }
  return {
    render(next) { failed = false; result = next; drawHome(); drawPage(); },
    refresh(canEdit) { editable = canEdit; for (const button of buttons) button.disabled = !editable; },
    /** Forget the findings; `failed` says they could not be calculated for the open ledger. */
    clear({failed: didFail = false} = {}) { result = null; failed = didFail; drawHome(); drawPage(); },
  };
}
