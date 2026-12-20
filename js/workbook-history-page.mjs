/* Workbook history: the monthly totals moved in from the old workbook, shown
   apart from the transactions imported from CSV files. The source is the
   ledger's historical summary records, the same accepted months Home and
   Planning read (getHistoricalMonthlySummaryView). These are month totals, not
   transactions, so nothing here is listed in Activity and nothing in Activity
   is listed here. Read only; History migration is where months are typed in.
   See docs/HISTORICAL_MONTHLY_SUMMARY.md#workbook-history-view. */
import { getHistoricalMonthlySummaryView } from './historical-monthly-summary.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = month => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

export function mountWorkbookHistoryPage({$, node, session, money, plural}) {
  let loaded = null, request = null;

  const amount = value => value ? money(value.amount, value.currency) : 'Not recorded';
  function monthItem(row) {
    const {summary, breakdowns = {}, provenance} = row.record;
    const item = node('li', undefined, 'history-month');
    const details = node('details'), head = node('summary');
    const reconciled = row.source === 'transactions', imported = row.supersededBy?.length > 0;
    head.append(node('strong', monthName(row.month)),
      node('span', `In ${amount(summary.incomeTotal)} · Out ${amount(summary.expenseTotal)}`, 'history-figures'),
      node('span', reconciled || imported ? 'Imported transactions used instead' : 'Workbook totals', 'history-source'));
    const body = node('div', undefined, 'history-month-body');
    if (reconciled) body.append(node('p', 'A complete reconciliation of the imported transactions replaces these totals in Home and Planning. The workbook figures stay recorded here.', 'field-help'));
    else if (imported) body.append(node('p', 'An imported CSV covers this month, so its transactions replace these totals everywhere else in the app. The workbook figures stay recorded here and are not deleted.', 'field-help'));
    for (const [key, title] of [['incomeSources', 'Money in by source'], ['expenseCategories', 'Money out by category']]) {
      const part = breakdowns[key];
      if (!part?.items?.length) continue;
      const list = node('ul', undefined, 'history-breakdown'); list.setAttribute('aria-label', `${title}, ${monthName(row.month)}`);
      for (const entry of part.items) {
        const line = node('li'); line.append(node('span', entry.label), node('span', amount(entry.amount), 'history-amount'));
        list.append(line);
      }
      body.append(node('h4', title), list);
    }
    if (summary.netWorthSnapshot) body.append(node('p', `Net worth at the end of the month: ${amount(summary.netWorthSnapshot)}, worked out the way the workbook does.`, 'field-help'));
    body.append(node('p', `From ${provenance.workbook}, ${provenance.worksheet}. ${row.batchVersion === 2 ? 'Typed in on the History migration page.' : 'Reviewed from a history file.'}`, 'history-provenance'));
    details.append(head, body); item.append(details);
    return item;
  }
  function show(rows) {
    const root = $('workbook-history-years'); root.replaceChildren();
    const years = [...new Set(rows.map(row => row.month.slice(0, 4)))].sort().reverse();
    for (const year of years) {
      const section = node('section', undefined, 'history-year'), id = `workbook-history-${year}`;
      section.setAttribute('aria-labelledby', id);
      const heading = node('h3', year); heading.id = id;
      const months = rows.filter(row => row.month.startsWith(year)).sort((a, b) => b.month.localeCompare(a.month));
      const list = node('ol', undefined, 'history-months'); list.append(...months.map(monthItem));
      section.append(heading, list); root.append(section);
    }
    $('workbook-history-empty').hidden = rows.length > 0;
    $('workbook-history-summary').textContent = rows.length
      ? `${plural(rows.length, 'month')} from the old workbook, ${monthName(rows[0].month)} to ${monthName(rows.at(-1).month)}.`
      : '';
  }
  return {
    /** Whether the open ledger has any workbook months, for the Activity sub-navigation. */
    available: () => Boolean(session.ledger?.historicalSummaryBatches?.length),
    render() {
      const ledger = session.ledger;
      if (!ledger || loaded === ledger) return;
      loaded = ledger;
      const token = request = {};
      $('workbook-history-status').textContent = 'Reading workbook months…';
      return Promise.resolve().then(() => getHistoricalMonthlySummaryView(ledger)).then(rows => {
        if (request !== token || session.ledger !== ledger) return;
        $('workbook-history-status').textContent = '';
        show(rows);
      }).catch(() => {
        if (loaded === ledger) loaded = null;
        if (request === token) $('workbook-history-status').textContent = 'The workbook months could not be shown. The saved records are unchanged.';
      });
    },
    clear() {
      loaded = null; request = null;
      $('workbook-history-years').replaceChildren();
      for (const id of ['workbook-history-status', 'workbook-history-summary']) $(id).textContent = '';
      $('workbook-history-empty').hidden = false;
    }
  };
}
