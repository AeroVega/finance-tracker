/* Account editors: dated balances and their month-end backfill, closure,
   statement checks, new accounts and dated holdings. Each editor stages a
   position record and never changes a transaction.
   The workspace controller owns the session, the selected account and
   rendering; this module owns the editors' unfinished rows and the backfill
   preview. */
import { fail } from './app-error.mjs';
import { planCashBalanceBackfill } from './financial-position.mjs';
import { isCalendarDate } from './import-reconciliation.mjs';
import { isMonthPeriod } from './home-period-report.mjs';

const POSITION_INPUTS = ['balance-account', 'balance-date', 'balance-amount', 'balance-basis', 'balance-source', 'reconcile-account', 'reconcile-opening', 'reconcile-closing', 'reconcile-source', 'backfill-anchor', 'closure-anchor', 'closure-source', 'holdings-account', 'holdings-date', 'holdings-scope', 'holdings-source', 'statement-full-month', 'new-account-name', 'new-account-institution', 'new-account-type', 'new-account-currency'];
const EVIDENCE_FIELDS = ['balance-date', 'balance-amount', 'balance-source', 'holdings-date', 'holdings-source', 'closure-source'];

/** An account's dated balance records. */
export const balanceEvents = (ledger, accountId) => (ledger.positionEvents || []).filter(event => event.eventType === 'balance-snapshot' && event.accountId === accountId);

export function mountAccountEditors({$, node, window, session, render, refresh, announce, action, addOptions, isBusy, label, money, getView, getSelectedAccountId, selectStagedAccount}) {
  let balanceBackfillPreview = null;
  const holdingRows = [], componentRows = [];
  const editorAccounts = new Map();
  let editorSequence = 0;
  function addEditorRow(kind) {
    const rows = kind === 'holding' ? holdingRows : componentRows;
    const container = $(kind === 'holding' ? 'holdings-rows' : 'component-rows');
    const index = ++editorSequence, fieldset = node('fieldset'), fields = {};
    fieldset.append(node('legend', kind === 'holding' ? 'Dated holding' : 'Statement movement component'));
    const specs = kind === 'holding'
      ? [['symbol', 'Symbol or holding identifier'], ['assetType', 'Asset type', ['stock','bond','mutual-fund','etf','cash','unsupported']], ['quantity', 'Exact quantity'], ['valueText', 'Exact statement value']]
      : [['kind', 'Movement kind', ['principal-change','market-value-change','cash-flow','fees','other']], ['amountText', 'Signed exact change'], ['reference', 'Component statement reference']];
    for (const [key, title, options] of specs) {
      const control = node(options ? 'select' : 'input'), wrapper = node('label', title);
      control.id = `${kind}-${index}-${key}`; wrapper.setAttribute('for', control.id);
      if (options) { for (const option of options) { const item = node('option', label(option)); item.value = option; control.append(item); } }
      else { control.type = 'text'; control.maxLength = 300; if (['quantity','valueText','amountText'].includes(key)) control.inputMode = 'decimal'; }
      fields[key] = control; wrapper.append(control); fieldset.append(wrapper);
    }
    const remove = node('button', kind === 'holding' ? 'Remove holding row' : 'Remove component'); remove.type = 'button';
    const row = {fieldset, fields, remove}; rows.push(row); fieldset.append(remove); container.append(fieldset);
    remove.addEventListener('click', () => {
      if (isBusy() || !session.canEdit()) return;
      const removedIndex = rows.indexOf(row); rows.splice(removedIndex, 1);
      container.replaceChildren(...rows.map(item => item.fieldset)); refresh();
      const next = rows[Math.min(removedIndex, rows.length - 1)];
      (next ? Object.values(next.fields)[0] : $(kind === 'holding' ? 'add-holding' : 'add-component')).focus();
    });
    refresh(); Object.values(fields)[0].focus(); return row;
  }
  function statementMethod() {
    const account = session.ledger?.accounts.find(account => account.accountId === $('reconcile-account').value);
    return account && ['brokerage','retirement','mortgage','auto-loan'].includes(account.accountType);
  }
  function updateStatementEditor() {
    $('statement-components-panel').hidden = !statementMethod();
    const month = isMonthPeriod($('month-filter').value) ? $('month-filter').value : '';
    $('statement-coverage-period').textContent = month ? `Complete statement declaration applies only to ${month}, for the selected account.` : 'Select an activity month above. No coverage can be declared without a month.';
  }
  function populateAnchors() {
    const month = isMonthPeriod($('month-filter').value) ? $('month-filter').value : '';
    const events = balanceEvents(session.ledger, $('reconcile-account').value);
    let opening, closing;
    if (month && isCalendarDate(month + '-01')) {
      const date = new Date(month + '-01T00:00:00Z'); date.setUTCDate(0);
      opening = date.toISOString().slice(0,10);
      date.setUTCMonth(date.getUTCMonth()+2, 0); closing = date.toISOString().slice(0,10);
    }
    const options = date => events.filter(event => event.effectiveDate === date).map(event => [event.eventId, `${event.effectiveDate} · ${event.currency} ${event.amountText} · ${event.source?.reference || 'No reference'}`]);
    const openings = options(opening), closings = options(closing);
    addOptions($('reconcile-opening'), openings, $('reconcile-opening').value, 'Choose opening anchor');
    addOptions($('reconcile-closing'), closings, $('reconcile-closing').value, 'Choose closing anchor');
    $('reconcile-anchor-help').textContent = !month ? 'Select an activity month above to choose balance evidence.'
      : !$('reconcile-account').value ? 'Choose an account to see its month-end balance evidence.'
      : `Required balance dates: opening ${opening}; closing ${closing}. ${!openings.length || !closings.length ? `Add dated balance evidence for the missing ${!openings.length ? 'opening' : ''}${!openings.length && !closings.length ? ' and ' : ''}${!closings.length ? 'closing' : ''} anchor before reconciling.` : 'Inspect source references before choosing. Conflicting evidence still requires a separate resolution.'}`;
  }
  function unfinishedAccountEvidence() {
    return ['balance-date','balance-amount','balance-source','holdings-date','holdings-source','closure-source'].some(id => $(id).value.trim()) || holdingRows.length > 0;
  }
  function clearAccountEvidence() {
    for (const id of ['balance-date','balance-amount','balance-source','holdings-date','holdings-source','closure-source']) $(id).value = '';
    holdingRows.length = 0; $('holdings-rows').replaceChildren(); $('holdings-scope').value = 'partial';
  }
  // Evidence staged for another account moves the detail to that account, so the
  // result (including any conflict to resolve) is visible where it was entered.
  action('stage-balance', 'Validating dated balance evidence locally.', async () => {
    const basis = $('balance-basis').value;
    selectStagedAccount($('balance-account').value);
    session.recordPosition({type:'balance-snapshot', accountId:$('balance-account').value, effectiveDate:$('balance-date').value, amountText:$('balance-amount').value.trim(), basis, source:{kind:basis === 'statement' ? 'statement' : 'manual', reference:$('balance-source').value.trim() || (basis === 'statement' ? 'Statement balance' : 'Balance shown by the bank')}});
    // The staged record is now evidence; the form is ready for the next one.
    for (const id of ['balance-date','balance-amount','balance-source']) $(id).value = '';
    $('balance-editor').open = false;
    render(); announce('Balance added. If another balance shares its date, choose one. Save changes to keep it.', 'success');
  });
  const backfillMessages={
    'unsupported-backfill-account':'Backfill supports checking, savings, and credit card accounts.',
    'backfill-anchor-required':'Choose a non-derived dated balance as the starting anchor.',
    'backfill-anchor-conflict':'Resolve the starting balance conflict before backfilling.',
    'backfill-coverage-does-not-reach-anchor':'No import or quiet period covers the selected balance date.',
    'backfill-unknown-source-date':'An activity or source row has an unknown date.',
    'backfill-quiet-period-contradicted':'A transaction falls inside a quiet period. Review or withdraw that period before estimating balances.',
    'backfill-unresolved-source':'Resolve source rows before backfilling.',
    'backfill-pending-activity':'Pending activity prevents a reliable backfill.',
    'backfill-unresolved-activity':'Unresolved activity prevents a reliable backfill.',
    'backfill-refund-posting-date-required':'A refund needs its posting date before backfilling.',
    'backfill-unknown-activity-amount':'Activity has an unknown amount or currency.',
    'backfill-negative-liability':'The calculated credit card balance would be negative, which this account model does not support.',
    'backfill-existing-balance-conflict':'Resolve the existing month end balance conflict before backfilling.',
    'backfill-stale-existing-estimate':'An existing estimate is stale. Review the current activity before backfilling again.',
    'backfill-existing-balance-differs':'The calculated balance differs from existing balance evidence. Backfill stopped at that month end.',
    'backfill-no-covered-months':'No other full month ends fall inside continuous declared coverage around this balance date.',
    'backfill-no-new-estimates':'The covered months already have matching balance evidence.'
  };
  function renderBalanceBackfillPreview(accountId,anchorEventId) {
    const result=planCashBalanceBackfill(session.ledger,{accountId,anchorEventId});
    balanceBackfillPreview={ledger:session.ledger,accountId,anchorEventId,...result};
    const root=$('balance-backfill-preview');root.replaceChildren();
    if(!result.commands.length)root.append(node('p',backfillMessages[result.reason]||'No estimates are available.'));
    else {
      root.append(node('p',`${result.snapshots.length} month-end estimates can be added. Estimates never check a month.`));
      const list=node('ul',undefined,'gap-reasons');
      for(const snapshot of result.snapshots)list.append(node('li',`${snapshot.effectiveDate}: ${money(snapshot.amountText,snapshot.currency)} calculated through ${snapshot.movementEnd} from ${snapshot.activityCount} posted activities${snapshot.refreshed?'; prior estimate retained in history':''}`));
      root.append(list);
      if(result.reason!=='backfill-ready'&&backfillMessages[result.reason])root.append(node('p',backfillMessages[result.reason]));
    }
    refresh();
  }
  action('preview-balance-backfill','Calculating month-end estimates locally.',async()=>renderBalanceBackfillPreview(getSelectedAccountId(),$('backfill-anchor').value));
  action('stage-balance-backfill','Adding month-end estimates.',async()=>{
    const preview=balanceBackfillPreview;
    if(!preview||preview.ledger!==session.ledger||preview.accountId!==getSelectedAccountId()||preview.anchorEventId!==$('backfill-anchor').value) { balanceBackfillPreview=null;refresh();announce('The draft or selection changed. Preview the backfill again.','error');return; }
    const count=preview.snapshots.length;session.recordPositions(preview.commands);balanceBackfillPreview=null;
    render();announce(`${count} month-end estimates added. Estimates never check a month. Save changes to keep them.`,'success');
  });
  action('stage-closure', 'Checking closure evidence locally.', async () => {
    const anchor = session.ledger.positionEvents.find(event => event.eventId === $('closure-anchor').value);
    if (!anchor) fail('invalid-position-command');
    session.recordPosition({type:'account-closure', accountId:anchor.accountId, effectiveDate:anchor.effectiveDate, balanceEventId:anchor.eventId, source:{kind:'manual', reference:$('closure-source').value.trim()}});
    $('closure-source').value = '';
    render(); announce('Account closure recorded. Account history remains intact. Save changes to keep it.', 'success');
  });
  $('closure-form').addEventListener('submit', event => event.preventDefault());
  action('stage-reconciliation', 'Checking reconciliation evidence locally.', async () => {
    const statement = statementMethod(), month = $('month-filter').value;
    const command = {type:'reconciliation', accountId:$('reconcile-account').value, month, openingBalanceEventId:$('reconcile-opening').value, closingBalanceEventId:$('reconcile-closing').value, source:{kind:statement ? 'statement' : 'manual', reference:$('reconcile-source').value.trim()}};
    if (statement) {
      command.method = 'statement-components'; command.scope = 'account-total';
      command.components = componentRows.map(row => ({kind:row.fields.kind.value, amountText:row.fields.amountText.value.trim(), source:{kind:'statement',reference:row.fields.reference.value.trim()}}));
      if ($('statement-full-month').checked) { const end = new Date(month + '-01T00:00:00Z'); end.setUTCMonth(end.getUTCMonth()+1); end.setUTCDate(0); command.statementCoverage = {start:month+'-01',end:end.toISOString().slice(0,10)}; }
    }
    session.recordPosition(command);
    $('statement-full-month').checked = false;
    render(); announce('Statement check recorded. Its result shows in the account’s coverage.', 'success');
  });
  action('stage-account', 'Validating a synthetic account locally.', async () => {
    session.addAccount({displayName:$('new-account-name').value.trim(), institutionId:$('new-account-institution').value, accountType:$('new-account-type').value, currency:$('new-account-currency').value.trim()});
    $('new-account-name').value = '';
    render(); announce('Account added. Add dated evidence before using it in financial position.', 'success');
  });
  $('account-form').addEventListener('submit', event => event.preventDefault());
  action('stage-holdings', 'Checking dated holdings locally.', async () => {
    selectStagedAccount($('holdings-account').value);
    session.recordPosition({type:'holdings-snapshot', accountId:$('holdings-account').value, effectiveDate:$('holdings-date').value, scope:$('holdings-scope').value, source:{kind:'statement',reference:$('holdings-source').value.trim()}, holdings:holdingRows.map(row => ({symbol:row.fields.symbol.value.trim(), assetType:row.fields.assetType.value, quantity:row.fields.quantity.value.trim(), valueText:row.fields.valueText.value.trim()}))});
    for (const id of ['holdings-date','holdings-source']) $(id).value = '';
    holdingRows.length = 0; $('holdings-rows').replaceChildren(); $('holdings-scope').value = 'partial';
    render(); announce('Holdings added. Review completeness, balance discrepancy and any conflicts before saving.', 'success');
  });
  $('holdings-form').addEventListener('submit', event => event.preventDefault());
  $('add-holding').addEventListener('click', () => { if (!isBusy() && session.canEdit()) addEditorRow('holding'); });
  $('add-component').addEventListener('click', () => { if (!isBusy() && session.canEdit()) addEditorRow('component'); });
  $('position-form').addEventListener('submit', event => event.preventDefault());
  $('reconciliation-form').addEventListener('submit', event => event.preventDefault());
  for (const id of POSITION_INPUTS) $(id).addEventListener('input', refresh);
  // Evidence belongs to the account it was entered for, not whichever account is selected next.
  for (const [id, fields, rows] of [
    ['balance-account', ['balance-date','balance-amount','balance-source'], null],
    ['holdings-account', ['holdings-date','holdings-source'], holdingRows]
  ]) $(id).addEventListener('change', () => {
    const prior = editorAccounts.get(id), next = $(id).value;
    if (prior && prior !== next && (fields.some(field => $(field).value.trim()) || rows?.length)) {
      if (!window.confirm('Change account and clear this unfinished evidence form? Unsaved changes will remain unchanged.')) {
        $(id).value = prior; refresh(); return;
      }
      for (const field of fields) $(field).value = '';
      if (rows) { rows.length = 0; $('holdings-rows').replaceChildren(); $('holdings-scope').value = 'partial'; }
    }
    editorAccounts.set(id, next); refresh();
  });
  function changeReconciliationScope(control, prior) {
    if ($(control).value === prior) return true;
    const hasEvidence = componentRows.length || $('statement-full-month').checked || $('reconcile-source').value.trim();
    if (hasEvidence && !window.confirm('Change the statement check and clear this unfinished form? Unsaved changes will remain unchanged.')) {
      $(control).value = prior; refresh(); return false;
    }
    $('statement-full-month').checked = false; $('reconcile-source').value = '';
    componentRows.length = 0; $('component-rows').replaceChildren();
    $('reconciliation-form-status').textContent = '';
    return true;
  }
  $('reconcile-account').addEventListener('change', () => {
    if (!changeReconciliationScope('reconcile-account', editorAccounts.get('reconcile-account'))) return;
    editorAccounts.set('reconcile-account', $('reconcile-account').value);
    populateAnchors(); updateStatementEditor(); refresh();
  });
  $('backfill-anchor').addEventListener('change', () => { balanceBackfillPreview = null; $('balance-backfill-preview').replaceChildren(); refresh(); });
  $('month-filter').addEventListener('change', () => {
    if (!changeReconciliationScope('month-filter', getView()?.scope.month || '')) return;
    updateStatementEditor();
  });

  return {
    refresh(editable) {
      if (balanceBackfillPreview && balanceBackfillPreview.ledger !== session.ledger) {
        balanceBackfillPreview = null;
        $('balance-backfill-preview').replaceChildren(node('p', 'The draft changed. Preview the backfill again.'));
      }
      const selectedAccountId = getSelectedAccountId();
      for (const id of POSITION_INPUTS) $(id).disabled = !editable;
      for (const row of [...holdingRows, ...componentRows]) for (const control of [...Object.values(row.fields), row.remove]) control.disabled = !editable;
      $('add-holding').disabled = !editable;
      $('add-component').disabled = !editable;
      $('stage-account').disabled = !editable || !$('new-account-name').value.trim() || !/^[A-Z]{3}$/.test($('new-account-currency').value.trim());
      $('stage-holdings').disabled = !editable || !$('holdings-account').value || !$('holdings-date').value || !$('holdings-source').value.trim();
      $('stage-closure').disabled = !editable || !$('closure-anchor').value || !$('closure-source').value.trim();
      $('stage-balance').disabled = !editable || !$('balance-account').value || !$('balance-date').value || !$('balance-amount').value.trim();
      $('stage-reconciliation').disabled = !editable || !isMonthPeriod($('month-filter').value) || !$('reconcile-opening').value || !$('reconcile-closing').value || !$('reconcile-source').value.trim();
      $('preview-balance-backfill').disabled = !editable || !selectedAccountId || !$('backfill-anchor').value;
      $('stage-balance-backfill').disabled = !editable || !balanceBackfillPreview?.commands.length || balanceBackfillPreview.ledger!==session.ledger || balanceBackfillPreview.accountId!==selectedAccountId || balanceBackfillPreview.anchorEventId!==$('backfill-anchor').value;
    },
    /** Any unfinished editor input, including statement-check rows. */
    hasUnfinished: () => holdingRows.length > 0 || componentRows.length > 0 || $('statement-full-month').checked ||
      [...EVIDENCE_FIELDS, 'reconcile-source', 'new-account-name'].some(id => $(id).value.trim()),
    unfinishedAccountEvidence,
    clearAccountEvidence,
    changeScope: changeReconciliationScope,
    updateStatementEditor,
    /** Point an editor at an account, as if chosen there. */
    chooseAccount(id, accountId) { $(id).value = accountId; editorAccounts.set(id, accountId); },
    /** After the account lists are filled: remember each editor's account and refresh the statement check. */
    syncAccounts() {
      for (const id of ['balance-account', 'holdings-account', 'reconcile-account']) editorAccounts.set(id, $(id).value);
      populateAnchors(); updateStatementEditor();
    },
    /** Drop a backfill preview made for another account. */
    keepPreviewFor(accountId) { if (balanceBackfillPreview?.accountId !== accountId) { balanceBackfillPreview = null; $('balance-backfill-preview').replaceChildren(); } },
    /** A freshly opened ledger: empty every editor. */
    reset() {
      $('statement-full-month').checked = false; componentRows.length = 0; holdingRows.length = 0;
      $('component-rows').replaceChildren(); $('holdings-rows').replaceChildren();
      for (const id of [...EVIDENCE_FIELDS, 'reconcile-source', 'new-account-name']) $(id).value = '';
    },
    clear() {
      holdingRows.length = 0; componentRows.length = 0; editorAccounts.clear(); balanceBackfillPreview = null;
      $('statement-full-month').checked = false;
      for (const id of POSITION_INPUTS) $(id).value = '';
    }
  };
}
