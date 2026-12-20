/* Net worth on Home and the Data quality page. Builds DOM from buildDataQuality
   results and never computes a financial value. Each issue links to the screen
   that fixes it and says what the fix changes (Q55). See docs/DESIGN.md#home. */
import {POSITION_REASONS, COVERAGE_REASONS} from './accounts-view.mjs';

const KIND_TITLES = {balance:'Balances', import:'Imports', coverage:'Coverage gaps', reconciliation:'Months that need a fix'};
const EFFECTS = {
  balance:'A dated balance from the last 35 days lets net worth show a complete total instead of a subtotal.',
  import:'A new import brings money in and out up to date, and the balance check can then cover the new months.',
  coverage:'An import or quiet period for these months lets them count as covered, then checked, in Home totals and toward the projection’s three checked months.',
  reconciliation:'A fixed month counts as Checked in Home totals and toward the projection’s three checked months.'
};

export function mountDataQuality({$, node, money, monthLabel, dateLabel, onOpenAccount, onImport}) {
  let result = null, failed = false;

  function problem(issue) {
    if (issue.kind === 'balance') {
      if (issue.state === 'missing') return 'No balance yet. It is not counted as $0.';
      if (issue.state === 'conflict') return `Balances conflict${issue.balanceDate ? ' on ' + dateLabel(issue.balanceDate) : ''}. Choose which one is right.`;
      if (issue.state === 'estimate-outdated') return 'The estimated balance no longer matches current transactions.';
      return `Balance is ${issue.ageDays} days old, from ${dateLabel(issue.balanceDate)}.`;
    }
    if (issue.kind === 'import') return issue.state === 'none' ? 'No imports yet.' : `Imports end ${dateLabel(issue.through)}, ${issue.ageDays} days ago.`;
    if (issue.kind === 'coverage') return `No import or quiet period covers ${issue.months.map(monthLabel).join(', ')}.`;
    const reasons = issue.reasons.map(reason => COVERAGE_REASONS[reason] ?? reason).join(' ');
    return `${issue.months.map(monthLabel).join(', ')}. ${reasons}`.trim();
  }
  function fixButton(issue) {
    const button = node('button', undefined, 'link-button'); button.type = 'button';
    if (issue.fix === 'import') { button.textContent = 'Import a CSV'; button.addEventListener('click', () => onImport(issue.accountId)); }
    else {
      button.textContent = issue.fix === 'balance' ? `Enter a balance for ${issue.accountName}` : `Open ${issue.accountName}`;
      button.addEventListener('click', () => onOpenAccount(issue.accountId, issue.month ?? null, {openBalanceEditor: issue.fix === 'balance'}));
    }
    return button;
  }

  function drawNetWorth() {
    const body = $('home-net-worth-body');
    body.replaceChildren();
    if (!result) { body.append(node('p', failed ? 'Net worth could not be calculated. Your records are unchanged.' : 'Open a ledger to see net worth.', 'block-meta')); return; }
    if (result.empty) { body.append(node('p', 'No accounts yet. Net worth is unavailable, not $0.', 'block-meta')); return; }
    for (const item of result.netWorth) {
      const figure = node('article', undefined, 'metric-card');
      const none = item.amount === null;
      figure.dataset.state = item.complete ? 'complete' : none ? 'unavailable' : 'subtotal';
      const title = item.complete || none ? 'Net worth' : 'Known subtotal';
      figure.append(node('p', `${title}${result.netWorth.length > 1 ? ' · ' + item.currency : ''}`, 'metric-label'),
        node('p', money(item.amount, item.currency), 'metric-value'),
        node('p', item.complete ? `Every balance is from the last 35 days, as of ${dateLabel(result.asOf)}.`
          : none ? 'Unavailable: no account has a dated balance yet. A missing balance is not $0.'
          : `Not a complete total. ${item.accounts.length} ${item.accounts.length === 1 ? 'account is' : 'accounts are'} missing, stale or qualified.`, 'metric-note'));
      const figures = node('div', undefined, 'figures'); figures.append(figure);
      body.append(figures);
      if (!item.complete) {
        const list = node('ul', undefined, 'net-worth-omitted');
        for (const account of item.accounts) {
          const state = account.state === 'stale' ? `counted at its ${dateLabel(account.balanceDate)} balance, ${account.ageDays} days old`
            : account.state === 'missing' ? 'not counted, no balance yet'
            : account.state === 'conflict' ? 'not counted, balances conflict'
            : `counted, ${account.reasons.map(reason => POSITION_REASONS[reason] ?? reason).join('; ')}`;
          list.append(node('li', `${account.name}: ${state}`));
        }
        body.append(list);
      }
    }
  }
  function drawAttention() {
    const count = result?.issues.length ?? 0;
    $('home-quality-link-text').textContent = !result ? 'Data quality' : result.empty ? 'Data quality: no accounts yet' : count ? `Data quality: ${count} ${count === 1 ? 'issue' : 'issues'}` : 'Data quality: no issues';
  }
  function drawPage() {
    const list = $('quality-list');
    list.replaceChildren();
    if (!result) { $('quality-meta').textContent = failed ? 'Data quality could not be checked. Your records are unchanged. More, Recovery and diagnostics, lists the report under Recent problems.' : 'Open a ledger to check data quality.'; return; }
    $('quality-meta').textContent = result.empty ? 'No accounts yet, so nothing is checked. Add an account and import a file, and this page lists stale balances, stale imports and coverage gaps.'
      : result.issues.length
      ? `${result.issues.length} ${result.issues.length === 1 ? 'issue' : 'issues'} across accounts, as of ${dateLabel(result.asOf)}. A balance or import is stale after 35 days.`
      : `No stale balances, stale imports, coverage gaps or months that need a fix, as of ${dateLabel(result.asOf)}. This is not proof that every transaction is present.`;
    for (const kind of Object.keys(KIND_TITLES)) {
      const issues = result.issues.filter(issue => issue.kind === kind);
      if (!issues.length) continue;
      const section = node('section', undefined, 'quality-group');
      section.append(node('h2', KIND_TITLES[kind]), node('p', EFFECTS[kind], 'field-help'));
      const rows = node('ul', undefined, 'quality-issues');
      for (const issue of issues) {
        const row = node('li', undefined, 'quality-issue');
        row.dataset.kind = kind;
        row.append(node('strong', issue.accountName), node('p', problem(issue)), fixButton(issue));
        rows.append(row);
      }
      section.append(rows);
      list.append(section);
    }
  }
  return {
    render(next) { result = next; drawNetWorth(); drawAttention(); drawPage(); },
    /** Forget the result; `failed` says it could not be calculated for the open ledger. */
    clear({failed: didFail = false} = {}) { result = null; failed = didFail; drawNetWorth(); drawAttention(); drawPage(); },
  };
}
