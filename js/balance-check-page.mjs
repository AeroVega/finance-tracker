/* Balance check, in one checking, savings or credit card account's detail.
   It lists the balances the bank reported, oldest first, with the check between
   each pair: Matches, Off by an amount, or the reason it cannot run yet. A gap
   in coverage offers "No transactions on these days", which records a quiet
   period. The calculation is js/balance-check.mjs; this module only draws it
   and turns a button press into a draft change. */
import {buildBalanceChecks, quietPeriods, CASH_CHECK_TYPES, shiftDay} from './balance-check.mjs';

const BASIS = {statement:'Statement', manual:'Bank app or website', provider:'Bank file'};
const BLOCKERS = {
  'conflicting-balance':'Two different balances share a date. Choose the right one in the account details.',
  'unknown-source-date':'An imported row has an unreadable date.',
  'missing-refund-posted-date':'A refund has no posting date.',
  'unresolved-source-observation':'Imported rows are waiting for a decision.',
  'unresolved-activity-lifecycle':'Some transactions have an unknown or reversed status.',
  'unknown-activity-amount':'Some transactions have no usable amount.',
  'quiet-period-contradicted':'A day you marked as having no transactions has one. Remove that quiet period below.'
};
const REVIEWABLE = new Set(['unknown-source-date', 'missing-refund-posted-date', 'unresolved-source-observation', 'unresolved-activity-lifecycle', 'unknown-activity-amount']);
const monthEndOf = date => shiftDay(shiftDay(date.slice(0, 7) + '-01', 32).slice(0, 7) + '-01', -1);
// A month end near the middle of a mismatched stretch, or null when none falls strictly inside it.
export function middleMonthEnd(from, to) {
  const days = Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
  const middle = monthEndOf(shiftDay(from, Math.floor(days / 2)));
  if (middle > from && middle < to) return middle;
  const after = monthEndOf(shiftDay(from, 1));
  return after > from && after < to ? after : null;
}

export function mountBalanceCheckPage({$, node, session, run, render, announce, money, dateLabel, plural, openBalanceEditor, openReview, openImport}) {
  const controls = [];
  const button = (text, className, act) => {
    const element = node('button', text, className); element.type = 'button';
    element.addEventListener('click', () => { if (!element.disabled) act(); });
    controls.push(editable => { element.disabled = !editable; });
    return element;
  };
  const amount = (account, value) => money(value, account.currency) + (account.accountType === 'credit-card' ? ' owed' : '');
  const range = (start, end) => start === end ? dateLabel(start) : `${dateLabel(start)} to ${dateLabel(end)}`;
  function declareQuiet(account, gap) {
    return run('Recording the days with no transactions.', () => {
      session.recordPosition({type:'quiet-period', accountId:account.accountId, start:gap.start, end:gap.end,
        source:{kind:'manual', reference:'No transactions on these days'}});
      render();
      announce(`${range(gap.start, gap.end)} marked as having no transactions. Choose Undo to bring the gap back, or Save changes to keep it.`, 'success');
    }, 'balance-check-status', 'quiet-period');
  }
  function withdrawQuiet(account, period) {
    return run('Removing the quiet period.', () => {
      session.recordPosition({type:'quiet-period-withdrawal', accountId:account.accountId, quietPeriodEventId:period.eventId,
        reason:'The owner removed this quiet period.'});
      render();
      announce(`${range(period.start, period.end)} no longer counts as having no transactions. Choose Undo to restore it, or Save changes to keep it.`, 'success');
    }, 'balance-check-status', 'quiet-period-withdrawal');
  }
  function balanceItem(account, balance) {
    const li = node('li', undefined, 'check-balance');
    li.append(node('span', dateLabel(balance.date), 'check-date'),
      node('strong', balance.conflict ? 'Two different balances' : amount(account, balance.amountText)),
      node('small', balance.conflict ? 'Choose one in the account details' : BASIS[balance.basis] ?? 'Recorded balance'));
    return li;
  }
  function checkItem(account, check) {
    const li = node('li', undefined, 'check-span'); li.dataset.state = check.status;
    const head = node('p', undefined, 'check-head');
    if (check.status === 'matches') head.append(node('strong', 'Matches'), node('span', ` Your imports explain every change from ${range(check.start, check.end)}.`));
    else if (check.status === 'off') {
      const off = check.difference.startsWith('-') ? check.difference.slice(1) : check.difference;
      head.append(node('strong', `Off by ${money(off, account.currency)}`),
        node('span', ` Between ${dateLabel(check.from.date)} and ${dateLabel(check.to.date)}, a transaction is missing or counted twice. A balance from a date in between shows which part is off.`));
    } else head.append(node('strong', 'Can’t check yet'));
    li.append(head);
    if (check.pendingCount) li.append(node('p', `${plural(check.pendingCount, 'pending transaction')} not counted until ${check.pendingCount === 1 ? 'it posts' : 'they post'}.`, 'field-help'));
    const actions = node('div', undefined, 'check-actions');
    const middle = check.status === 'off' ? middleMonthEnd(check.from.date, check.to.date) : null;
    if (middle) actions.append(button(`Add the ${dateLabel(middle)} balance`, 'secondary-button', () => openBalanceEditor(middle)));
    if (check.status === 'blocked') {
      const reasons = node('ul', undefined, 'check-reasons');
      for (const gap of check.gaps) {
        const item = node('li', `No import covers ${range(gap.start, gap.end)}.`);
        const fix = node('div', undefined, 'check-actions');
        fix.append(button('No transactions on these days', 'secondary-button', () => declareQuiet(account, gap)),
          button('Import a CSV', 'text-button', openImport));
        item.append(fix); reasons.append(item);
      }
      for (const reason of check.reasons.filter(reason => BLOCKERS[reason])) reasons.append(node('li', BLOCKERS[reason]));
      li.append(reasons);
      if (check.reasons.some(reason => REVIEWABLE.has(reason))) actions.append(button('Review in Activity', 'secondary-button', () => openReview(account.accountId, check.start.slice(0, 7))));
    }
    if (actions.children.length) li.append(actions);
    return li;
  }

  return {
    /** Draw the check for one account from the position report. Other account types hide the section. */
    render(account) {
      controls.length = 0;
      const list = $('balance-check-list'); list.replaceChildren(); $('balance-check-quiet').replaceChildren();
      const supported = Boolean(account) && CASH_CHECK_TYPES.includes(account.accountType);
      $('balance-check').hidden = !supported;
      if (!supported) return;
      const {balances, checks} = buildBalanceChecks(session.ledger, account.accountId);
      const matching = checks.filter(check => check.status === 'matches');
      $('balance-check-summary').textContent = !balances.length ? 'No bank balances yet'
        : !checks.length ? 'One balance so far'
        : matching.length === checks.length ? `Checked ${range(checks[0].start, checks.at(-1).end)}`
        : `${matching.length} of ${plural(checks.length, 'check')} match`;
      $('balance-check-intro').textContent = balances.length < 2
        ? 'Add balances your bank shows, from a statement or the bank’s app. Two balances check every month between them: the app confirms that your imports add up to the change.'
        : 'The app confirms that your imports add up to the change between each pair of balances. More balances narrow down a mismatch.';
      balances.forEach((balance, index) => {
        if (index) list.append(checkItem(account, checks[index - 1]));
        list.append(balanceItem(account, balance));
      });
      const quiet = quietPeriods(session.ledger, account.accountId);
      if (quiet.length) {
        const heading = node('h4', 'Days with no transactions');
        const items = node('ul', undefined, 'check-quiet-list');
        for (const period of quiet) {
          const item = node('li', range(period.start, period.end));
          item.append(button('Remove', 'text-button', () => withdrawQuiet(account, period)));
          items.append(item);
        }
        $('balance-check-quiet').append(heading, items);
      }
      $('balance-editor').open = balances.length < 2 || $('balance-editor').open;
    },
    refresh(editable) { for (const update of controls) update(editable); },
    clear() {
      controls.length = 0;
      for (const id of ['balance-check-list', 'balance-check-quiet']) $(id).replaceChildren();
      for (const id of ['balance-check-summary', 'balance-check-status']) $(id).textContent = '';
    }
  };
}
