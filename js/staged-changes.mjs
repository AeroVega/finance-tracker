/* The unsaved-changes list. Each undo checkpoint is the ledger before one
   staged step, so comparing each checkpoint with the next one, and the last with
   the current ledger, names what every step added. Every collection is
   append-only within a session, except an import retry, which also changes
   earlier records; records past the earlier length are what the step added.
   Pure: reads ledgers only. */

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const added = (before, after, key) => (after[key] ?? []).slice((before[key] ?? []).length);
const quote = text => `"${text}"`;
const LIST_LIMIT = 6;

const POSITION_LABELS = {
  'balance-snapshot':'Recorded a balance', 'balance-resolution':'Resolved a balance conflict', 'holdings-snapshot':'Recorded holdings',
  'holdings-resolution':'Resolved a holdings conflict', 'reconciliation':'Checked a statement', 'account-closure':'Closed an account',
  'quiet-period':'Marked a quiet period', 'quiet-period-withdrawal':'Withdrew a quiet period'};

function importStep(before, after, names) {
  const fresh = added(before, after, 'activities');
  const byAccount = new Map();
  for (const activity of fresh) byAccount.set(activity.accountId, (byAccount.get(activity.accountId) ?? 0) + 1);
  const details = [...byAccount].map(([accountId, count]) => `${plural(count, 'new transaction')} in ${names.get(accountId) ?? 'an account'}`);
  if (!fresh.length) details.push('No new transactions. Every row matched one already saved.');
  return {title:'Imported a CSV', details};
}

function activityStep(events, after, names) {
  const activities = new Map(after.activities.map(activity => [activity.activityId, activity]));
  const byActivity = new Map();
  for (const event of events) {
    if (!byActivity.has(event.activityId)) byActivity.set(event.activityId, event.evidence?.rationale ?? event.evidence?.reason ?? '');
  }
  const lines = [...byActivity].map(([activityId, rationale]) => {
    const activity = activities.get(activityId);
    const name = activity ? `${activity.sourceDescription} (${names.get(activity.accountId) ?? 'account'})` : 'A transaction';
    return rationale ? `${name}: ${rationale}` : name;
  });
  const rationales = new Set(byActivity.values());
  // Applying rules files many rows with one reason; name the reason once.
  if (byActivity.size > LIST_LIMIT && rationales.size === 1) {
    return {title:`Changed ${plural(byActivity.size, 'transaction')}`, details:[[...rationales][0]].filter(Boolean)};
  }
  const details = lines.slice(0, LIST_LIMIT);
  if (lines.length > LIST_LIMIT) details.push(`and ${plural(lines.length - LIST_LIMIT, 'more transaction')}`);
  return {title:byActivity.size === 1 ? 'Changed a transaction' : `Changed ${plural(byActivity.size, 'transaction')}`, details};
}

function categoryLine(event, before) {
  const known = (before.categoryEvents ?? []).some(item => item.categoryId === event.categoryId) || (before.activities ?? []).some(item => item.categoryId === event.categoryId);
  return `${event.deleted ? 'Deleted' : known ? 'Updated' : 'Added'} category ${quote(event.label)}`;
}
function ruleLine(event, before) {
  if (event.eventType === 'rule-order') return 'Changed the rule order';
  if (event.eventType !== 'rule-definition') return 'Retired an earlier correction rule';
  const known = (before.ruleEvents ?? []).some(item => item.ruleId === event.ruleId);
  return `${event.deleted ? 'Deleted' : known ? 'Updated' : 'Added'} the rule for ${quote(event.descriptionContains)}`;
}

/** One entry per staged step, oldest first: `{title, details}` in plain words. */
export function describeStagedChanges(checkpoints, ledger) {
  return checkpoints.map((before, index) => {
    const after = checkpoints[index + 1] ?? ledger;
    const names = new Map(after.accounts.map(account => [account.accountId, account.displayName]));
    const details = [];
    let title = null;
    for (const account of added(before, after, 'accounts')) { title ??= 'Added an account'; details.push(account.displayName); }
    if(added(before,after,'reviewDecisions').some(decision=>decision.priorActivityId))
      return {title:'Resolved a duplicate transaction',details:['Both source records retained on the selected transaction.']};
    if (added(before, after, 'imports').length || (after.imports?.length && !sameList(before.imports, after.imports))) return importStep(before, after, names);
    const events = added(before, after, 'events');
    if (events.length) {
      const step = activityStep(events, after, names);
      title ??= step.title; details.push(...step.details);
    }
    const categories = added(before, after, 'categoryEvents');
    if (categories.length) { title ??= categories.length === 1 ? 'Changed a category' : 'Changed categories'; details.push(...categories.map(event => categoryLine(event, before))); }
    const rules = added(before, after, 'ruleEvents');
    if (rules.length) { title ??= rules.length === 1 ? 'Changed a rule' : 'Changed rules'; details.push(...rules.map(event => ruleLine(event, before))); }
    const planning = added(before, after, 'planningEvents');
    if (planning.length) {
      const types = new Set(planning.map(event => event.eventType));
      if (types.size === 1 && types.has('insight-dismissal')) {
        title ??= planning.length === 1 ? 'Updated an insight' : 'Updated insights';
        details.push(plural(planning.length, 'insight record'));
      } else if (types.size === 1 && types.has('projection-exclusion')) {
        title ??= planning.length === 1 ? 'Updated a projection exclusion' : 'Updated projection exclusions';
        details.push(plural(planning.length, 'projection exclusion'));
      } else {
        title ??= 'Changed budgets';
        details.push(plural(planning.length, 'budget record'));
      }
    }
    const positions = added(before, after, 'positionEvents');
    if (positions.length) {
      title ??= positions.length === 1 ? POSITION_LABELS[positions[0].eventType] ?? 'Changed an account record' : 'Changed account records';
      for (const event of positions) details.push(`${POSITION_LABELS[event.eventType] ?? 'Account record'}: ${names.get(event.accountId) ?? 'account'}${event.effectiveDate ? ` on ${event.effectiveDate}` : event.month ? ` for ${event.month}` : ''}`);
    }
    const batches = added(before, after, 'historicalSummaryBatches'), reconciliations = added(before, after, 'historicalReconciliations');
    if (batches.length || reconciliations.length) {
      title ??= 'Changed the history migration';
      const months = batches.reduce((n, batch) => n + (batch.entries?.length ?? 0), 0);
      if (months) details.push(plural(months, 'history month'));
      for (const item of reconciliations) details.push(`Reconciled ${item.month ?? 'a history month'}`);
    }
    return {title:title ?? 'Changed the ledger', details:details.slice(0, LIST_LIMIT * 2)};
  });
}
function sameList(a = [], b = []) { return a.length === b.length && a.every((item, i) => JSON.stringify(item) === JSON.stringify(b[i])); }
