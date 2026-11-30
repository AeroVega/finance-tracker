/* Rules page: the ordered rules, an editor with a live match count, and a
   preview that must come before Apply. A rule never changes what you filed.
   Moves (buttons, the arrow keys on a rule's handle, or dragging the handle)
   always work on the full run order and record one `rule-order` each.
   The workspace controller owns the session, rendering and actions; this module
   owns the page's own state: the open editor's draft and the pending preview. */
import { ruleCatalog, movedRuleOrder, amountInput, validAmountCondition } from './rule-catalog.mjs';
import { ruleTargets } from './rule-records.mjs';

const RULE_STATUS_FILTERS = [['off', 'Off'], ['category-deleted', 'Category deleted'], ['no-matches', 'No current matches']];

export function mountRulesPage({$, node, document, window, session, run, action, render, refresh, announce, addOptions, catalog, categoryLabel, accountName,
  plural, money, typeLabels, directionFor, undoOrSave, showRulesPage, getEffectiveActivities, exactSignedDecimal}) {
  let draft = null, preview = null, targetCache = {ledger:null, targets:new Map()}, drag = null, focusAfterMove = null;
  const controls = [];

  const button = (text, accessibleName, className = 'text-button') => {
    const element = node('button', text, className); element.type = 'button'; element.setAttribute('aria-label', accessibleName);
    return element;
  };
  function currentTargets() {
    if (targetCache.ledger !== session.ledger) targetCache = {ledger:session.ledger, targets:ruleTargets(session.ledger)};
    return targetCache.targets;
  }
  const accountNames = ids => ids.length ? ids.map(id => session.ledger.accounts.find(account => account.accountId === id)?.displayName ?? 'Unknown account').join(', ') : 'All accounts';
  const amountPhrase = condition => !condition ? '' : condition.comparison === 'between'
    ? `amount between ${money(condition.amount, condition.currency)} and ${money(condition.maxAmount, condition.currency)}`
    : `amount ${{exactly:'exactly', 'more-than':'more than', 'less-than':'less than'}[condition.comparison]} ${money(condition.amount, condition.currency)}`;
  const conditionText = rule => `Description contains "${rule.descriptionContains}"` + (rule.amountCondition ? `, ${amountPhrase(rule.amountCondition)}` : '');
  const ruleAction = rule => typeLabels[rule.activityKind] + (rule.counterpartyAccountId ? ` with ${accountName(rule.counterpartyAccountId)}` : '') + (rule.categoryId ? ` › ${categoryLabel(rule.categoryId)}` : '');
  function filterStatus(rule) {
    if (!rule.enabled) return 'off';
    if (rule.categoryId && catalog().retired(rule.categoryId)) return 'category-deleted';
    return currentTargets().get(rule.ruleId)?.length ? 'matching' : 'no-matches';
  }
  function statusText(rule) {
    const status = filterStatus(rule);
    if (status === 'off') return 'Off';
    if (status === 'category-deleted') return 'Off: its category was deleted';
    const count = currentTargets().get(rule.ruleId)?.length ?? 0;
    return count ? `Matches ${plural(count, 'transaction')} that need review` : 'No transaction that needs review matches';
  }
  function changeRules(commands, message, {undoHint = false} = {}) {
    return run('Changing your rules.', () => {
      session.manageRules(commands); render();
      announce(message + (undoHint ? undoOrSave : ' Save changes to keep it.'), 'success');
    }, 'rule-form-status', 'rule-change');
  }
  function renderFilters(rules) {
    const category = $('rules-category-filter').value, type = $('rules-type-filter').value;
    const account = $('rules-account-filter').value, status = $('rules-status-filter').value;
    const categories = [...new Set(rules.map(rule => rule.categoryId).filter(Boolean))]
      .sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b), 'en'))
      .map(id => [id, `${categoryLabel(id)}${catalog().retired(id) ? ' (deleted)' : ''}`]);
    if (rules.some(rule => !rule.categoryId)) categories.unshift(['__no-category', 'No category']);
    addOptions($('rules-category-filter'), categories, category, 'All categories');
    addOptions($('rules-type-filter'), ['spending', 'income', 'transfer', 'refund'].map(id => [id, typeLabels[id]]), type, 'All types');
    addOptions($('rules-account-filter'), session.ledger.accounts.map(item => [item.accountId, item.displayName]), account, 'All accounts');
    addOptions($('rules-status-filter'), RULE_STATUS_FILTERS, status, 'All statuses');
  }
  function matchesFilters(rule) {
    const search = $('rules-search').value.trim().toLocaleLowerCase('en');
    const categoryFilter = $('rules-category-filter').value, typeFilter = $('rules-type-filter').value;
    const accountFilter = $('rules-account-filter').value, statusFilter = $('rules-status-filter').value;
    const names = [...rule.accountIds, ...(rule.counterpartyAccountId ? [rule.counterpartyAccountId] : [])].map(id =>
      session.ledger.accounts.find(item => item.accountId === id)?.displayName ?? 'Unknown account');
    const searchable = [rule.descriptionContains, amountPhrase(rule.amountCondition), rule.categoryId ? categoryLabel(rule.categoryId) : 'No category', ...names].join(' ').toLocaleLowerCase('en');
    return (!search || searchable.includes(search))
      && (!categoryFilter || (categoryFilter === '__no-category' ? !rule.categoryId : rule.categoryId === categoryFilter))
      && (!typeFilter || rule.activityKind === typeFilter)
      && (!accountFilter || !rule.accountIds.length || rule.accountIds.includes(accountFilter) || rule.counterpartyAccountId === accountFilter)
      && (!statusFilter || filterStatus(rule) === statusFilter);
  }
  /** One move in the full run order, as one `rule-order` record. */
  function moveRule(rule, to) {
    const ids = movedRuleOrder(ruleCatalog(session.ledger).order(), rule.ruleId, to);
    if (!ids) return null;
    focusAfterMove = rule.ruleId;
    return changeRules({type:'order', ruleIds:ids}, `Rule moved to position ${ids.indexOf(rule.ruleId) + 1} of ${ids.length}.`);
  }
  function ruleItem(rule, rules) {
    const li = node('li', undefined, 'rule-item'), index = rules.indexOf(rule), name = `rule ${rule.position}`;
    li.dataset.ruleId = rule.ruleId;
    const text = node('div', undefined, 'category-text');
    text.append(node('span', `${rule.position}. ${conditionText(rule)}`, 'category-name'),
      node('small', `${accountNames(rule.accountIds)} · files as ${ruleAction(rule)}`), node('small', statusText(rule), 'rule-status'));
    const count = currentTargets().get(rule.ruleId)?.length ?? 0;
    // The handle drags on touch or mouse; the arrow keys, Home and End move it from the keyboard.
    const grip = button('', `Reorder ${name}`, 'rule-grip'); grip.setAttribute('aria-describedby', 'rule-grip-help');
    const top = button('Move to top', `Move ${name} to the top`), bottom = button('Move to bottom', `Move ${name} to the bottom`);
    const up = button('Move up', `Move ${name} up`), down = button('Move down', `Move ${name} down`);
    const toggle = button(rule.enabled ? 'Turn off' : 'Turn on', `${rule.enabled ? 'Turn off' : 'Turn on'} ${name}`);
    const edit = button('Edit', `Edit ${name}`), remove = button('Delete', `Delete ${name}`, 'text-button danger-text');
    const review = count ? button(`Review ${count}`, `Review the ${plural(count, 'transaction')} ${name} matches`, 'secondary-button') : null;
    for (const [control, to] of [[top, 'top'], [up, 'up'], [down, 'down'], [bottom, 'bottom']]) {
      control.addEventListener('click', () => control.disabled ? null : moveRule(rule, to));
    }
    grip.addEventListener('keydown', event => {
      const to = {ArrowUp:'up', ArrowDown:'down', Home:'top', End:'bottom'}[event.key];
      if (!to || grip.disabled) return;
      event.preventDefault?.();
      return moveRule(rule, to);
    });
    grip.addEventListener('pointerdown', event => startDrag(event, rule, li));
    toggle.addEventListener('click', () => toggle.disabled ? null : changeRules({type:'define', ruleId:rule.ruleId, descriptionContains:rule.descriptionContains,
      accountIds:rule.accountIds, activityKind:rule.activityKind, categoryId:rule.categoryId, counterpartyAccountId:rule.counterpartyAccountId,
      amountCondition:rule.amountCondition, enabled:!rule.enabled}, `Rule ${rule.position} turned ${rule.enabled ? 'off' : 'on'}.`));
    edit.addEventListener('click', () => { if (!edit.disabled) openEditor(rule); });
    remove.addEventListener('click', () => {
      if (remove.disabled) return;
      return changeRules({type:'delete', ruleId:rule.ruleId}, `Rule ${rule.position} deleted. Transactions it already filed keep their category.`, {undoHint:true});
    });
    review?.addEventListener('click', () => { if (!review.disabled) openPreview([rule.ruleId]); });
    controls.push(editable => {
      for (const control of [toggle, edit, remove, review].filter(Boolean)) control.disabled = !editable;
      grip.disabled = !editable || rules.length < 2;
      top.disabled = up.disabled = !editable || index === 0; down.disabled = bottom.disabled = !editable || index === rules.length - 1;
    });
    const moves = node('div', undefined, 'rule-moves'); moves.setAttribute('role', 'group'); moves.setAttribute('aria-label', `Move ${name}`);
    moves.append(top, up, down, bottom);
    const actions = node('div', undefined, 'category-actions'); actions.append(...[review, toggle, edit, remove].filter(Boolean));
    const body = node('div', undefined, 'rule-body'); body.append(text, actions, moves);
    li.append(grip, body);
    return li;
  }

  // Dragging: the handle captures the pointer, the row under it shows where the
  // rule would land, and letting go records one move in the full run order. A
  // filtered list drops the rule next to the visible row, past any hidden rules.
  function startDrag(event, rule, li) {
    if (event.currentTarget?.disabled || drag || (event.button !== undefined && event.button !== 0)) return;
    event.preventDefault?.();
    drag = {target:null};
    li.dataset.dragging = 'true';
    event.currentTarget?.setPointerCapture?.(event.pointerId);
    const rows = () => [...$('rule-list').children];
    const move = moveEvent => {
      const y = moveEvent.clientY;
      if (y < 56) window.scrollBy?.(0, -24); else if (y > (window.innerHeight ?? Infinity) - 56) window.scrollBy?.(0, 24);
      let target = null;
      for (const row of rows()) {
        if (row === li) continue;
        const box = row.getBoundingClientRect();
        if (y < box.top + box.height / 2) { target = {row, place:'before'}; break; }
        target = {row, place:'after'};
      }
      for (const row of rows()) delete row.dataset.drop;
      if (target) target.row.dataset.drop = target.place;
      drag.target = target;
    };
    const end = () => {
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', cancel);
      const target = drag?.target; drag = null;
      delete li.dataset.dragging;
      for (const row of rows()) delete row.dataset.drop;
      if (target) return moveRule(rule, {[target.place]:target.row.dataset.ruleId});
    };
    const cancel = () => { if (drag) drag.target = null; end(); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', cancel);
  }
  function legacyRuleItem(rule) {
    const li = node('li', undefined, 'rule-item'), text = node('div', undefined, 'category-text');
    text.append(node('span', `Description is exactly "${rule.description}"`, 'category-name'),
      node('small', `${accountNames([rule.accountId])} · sets ${categoryLabel(rule.categoryId)}${catalog().retired(rule.categoryId) ? ' (deleted)' : ''}`));
    const edit = button('Edit', `Edit the rule for "${rule.description}"`), remove = button('Delete', `Delete the rule for "${rule.description}"`, 'text-button danger-text');
    edit.addEventListener('click', () => {
      if (edit.disabled) return;
      const category = catalog().get(rule.categoryId);
      openEditor({descriptionContains:rule.description.slice(0, 100), accountIds:[rule.accountId], activityKind:category?.direction === 'income' ? 'income' : 'spending',
        categoryId:category ? rule.categoryId : null}, rule.ruleEventId);
    });
    remove.addEventListener('click', () => {
      if (remove.disabled) return;
      return changeRules({type:'retire-legacy', ruleEventId:rule.ruleEventId}, 'Rule stopped for later imports. Transactions it already filed keep their category.', {undoHint:true});
    });
    controls.push(editable => { edit.disabled = remove.disabled = !editable; });
    const actions = node('div', undefined, 'category-actions'); actions.append(edit, remove);
    li.append(text, actions);
    return li;
  }
  /** Open the editor on a saved rule, a correction rule to widen (`legacyEventId`), a prefilled draft, or nothing. */
  function openEditor(rule = null, legacyEventId = null) {
    draft = {ruleId:rule?.ruleId ?? null, legacyEventId, accountIds:new Set(rule?.accountIds ?? []), categoryId:rule?.categoryId ?? '', counterpartyAccountId:rule?.counterpartyAccountId ?? ''};
    preview = null;
    $('rule-contains').value = rule?.descriptionContains ?? '';
    $('rule-kind').value = rule?.activityKind ?? 'spending';
    const amount = rule?.amountCondition ?? null;
    $('rule-amount-comparison').value = amount?.comparison ?? '';
    $('rule-amount').value = amount?.amount ?? ''; $('rule-amount-max').value = amount?.maxAmount ?? '';
    draft.currency = amount?.currency ?? '';
    render();
    $('rule-editor-title').focus();
  }
  function renderEditor() {
    $('rule-editor').hidden = !draft;
    if (!draft) return;
    $('rule-editor-title').textContent = draft.ruleId ? 'Edit rule' : draft.legacyEventId ? 'Widen a correction rule' : 'New rule';
    const boxes = $('rule-accounts'); boxes.replaceChildren();
    for (const account of session.ledger.accounts) {
      const field = node('label', undefined, 'checkbox-field'), input = node('input'); input.type = 'checkbox';
      input.checked = draft.accountIds.has(account.accountId);
      input.addEventListener('change', () => { if (input.checked) draft.accountIds.add(account.accountId); else draft.accountIds.delete(account.accountId); updateMatches(); });
      field.append(input, node('span', account.displayName)); boxes.append(field);
      controls.push(editable => { input.disabled = !editable; });
    }
    addOptions($('rule-category'), catalog().choices(directionFor($('rule-kind').value)).map(item => [item.id, item.path]), draft.categoryId, 'No category');
    $('rule-transfer-account-field').hidden = $('rule-kind').value !== 'transfer';
    $('rule-category-field').hidden = $('rule-kind').value === 'transfer';
    addOptions($('rule-transfer-account'), session.ledger.accounts.map(account => [account.accountId, account.displayName]), draft.counterpartyAccountId, 'Not named');
    draft.categoryId = $('rule-category').value;
    renderAmountFields();
    updateMatches();
  }
  // The amount compares in one currency. The choice shows only when the ledger has more than one.
  const ledgerCurrencies = () => [...new Set(session.ledger.accounts.map(account => account.currency))].sort();
  function renderAmountFields() {
    const comparison = $('rule-amount-comparison').value, currencies = ledgerCurrencies();
    draft.currency ||= currencies[0] || 'USD';
    addOptions($('rule-amount-currency'), [...new Set([...currencies, draft.currency])].map(code => [code, code]), draft.currency);
    $('rule-amount-field').hidden = !comparison;
    $('rule-amount-max-field').hidden = comparison !== 'between';
    $('rule-amount-currency-field').hidden = !comparison || currencies.length < 2;
    $('rule-amount-label').textContent = comparison === 'between' ? 'From' : 'Amount';
  }
  /** The editor's amount condition: null for any amount, undefined while the typed amounts are not valid. */
  function draftAmount() {
    const comparison = $('rule-amount-comparison').value;
    if (!comparison) return null;
    const amount = amountInput($('rule-amount').value), maxAmount = comparison === 'between' ? amountInput($('rule-amount-max').value) : null;
    const condition = {comparison, currency:draft.currency, amount, maxAmount};
    return amount !== null && validAmountCondition(condition) ? condition : undefined;
  }
  const draftRule = () => ({ruleId:draft.ruleId ?? 'draft', descriptionContains:$('rule-contains').value.trim(), accountIds:[...draft.accountIds],
    activityKind:$('rule-kind').value, categoryId:$('rule-kind').value === 'transfer' ? null : $('rule-category').value || null,
    counterpartyAccountId:$('rule-kind').value === 'transfer' ? $('rule-transfer-account').value || null : null, enabled:true,
    amountCondition:draftAmount() ?? null});
  function updateMatches() {
    const rule = draftRule();
    const amountReady = draftAmount() !== undefined;
    const count = rule.descriptionContains && amountReady ? ruleTargets(session.ledger, {draft:rule}).get(rule.ruleId).length : 0;
    $('rule-editor-matches').textContent = !rule.descriptionContains ? 'Enter the text to match.'
      : !amountReady ? 'Enter amounts such as 25 or 25.50. For Between, the first amount must not be more than the second.'
      : `Matches ${plural(count, 'transaction')} that need review now.` + (draft.ruleId ? '' : ' A new rule runs after the others.');
    refresh();
  }
  function openPreview(ruleIds) {
    draft = null; preview = {ruleIds, count:0};
    render();
    if (preview) $('rule-preview-title').focus();
  }
  function renderPreview() {
    if (preview) {
      const targets = currentTargets(), {rules} = ruleCatalog(session.ledger);
      const rows = rules.filter(rule => !preview.ruleIds || preview.ruleIds.includes(rule.ruleId))
        .flatMap(rule => (targets.get(rule.ruleId) ?? []).map(activity => ({activity, rule})));
      preview.count = rows.length;
      if (!rows.length) preview = null;
      else {
        const single = preview.ruleIds?.length === 1 ? rules.find(rule => rule.ruleId === preview.ruleIds[0]) : null;
        $('rule-preview-title').textContent = `${single ? `Rule ${single.position}` : 'Your rules'} would file ${plural(rows.length, 'transaction')} that need review`;
        const shown = rows.slice(0, 25).map(({activity, rule}) => node('li',
          `${activity.effectiveDate || 'Unknown date'} · ${activity.sourceDescription} · ${money(activity.amountText, activity.currency)} → ${ruleAction(rule)}`));
        if (rows.length > 25) shown.push(node('li', `and ${rows.length - 25} more`, 'field-help'));
        $('rule-preview-list').replaceChildren(...shown);
        $('rule-apply').textContent = `Apply to ${plural(rows.length, 'transaction')}`;
      }
    }
    $('rule-preview').hidden = !preview;
  }

  $('rule-editor').addEventListener('submit', event => event.preventDefault());
  $('rule-new').addEventListener('click', () => { if (!$('rule-new').disabled) openEditor(); });
  $('rule-cancel').addEventListener('click', () => { draft = null; render(); $('rule-new').focus(); });
  $('rule-contains').addEventListener('input', () => { if (draft) updateMatches(); });
  $('rule-kind').addEventListener('change', () => { if (draft) renderEditor(); });
  $('rule-category').addEventListener('change', () => { if (draft) { draft.categoryId = $('rule-category').value; updateMatches(); } });
  $('rule-transfer-account').addEventListener('change', () => { if (draft) { draft.counterpartyAccountId = $('rule-transfer-account').value; updateMatches(); } });
  $('rule-amount-comparison').addEventListener('change', () => { if (draft) { renderAmountFields(); updateMatches(); } });
  $('rule-amount-currency').addEventListener('change', () => { if (draft) { draft.currency = $('rule-amount-currency').value; updateMatches(); } });
  for (const id of ['rule-amount', 'rule-amount-max']) $(id).addEventListener('input', () => { if (draft) updateMatches(); });
  $('rules-search').addEventListener('input', () => api.render());
  for (const id of ['rules-category-filter', 'rules-type-filter', 'rules-account-filter', 'rules-status-filter']) $(id).addEventListener('change', () => api.render());
  $('rules-apply-all').addEventListener('click', () => { if (!$('rules-apply-all').disabled) openPreview(null); });
  $('rule-preview-cancel').addEventListener('click', () => { preview = null; render(); });
  action('rule-save', 'Adding the rule.', async () => {
    const rule = draftRule(), saved = draft.ruleId ? ruleCatalog(session.ledger).get(draft.ruleId) : null;
    const command = {type:'define', descriptionContains:rule.descriptionContains, accountIds:rule.accountIds, activityKind:rule.activityKind, categoryId:rule.categoryId,
      counterpartyAccountId:rule.counterpartyAccountId, amountCondition:rule.amountCondition,
      ...(saved ? {ruleId:saved.ruleId, enabled:saved.enabled} : {})};
    session.manageRules([command, ...(draft.legacyEventId ? [{type:'retire-legacy', ruleEventId:draft.legacyEventId}] : [])]);
    const ruleId = saved?.ruleId ?? ruleCatalog(session.ledger).rules.at(-1).ruleId;
    draft = null;
    const count = currentTargets().get(ruleId)?.length ?? 0;
    preview = count ? {ruleIds:[ruleId], count} : null;
    render();
    announce('Rule saved.' + (count ? ` Check the ${plural(count, 'transaction')} it would file, then choose Apply.` : ' No transaction that needs review matches it now.') + ' Save changes to keep it.', 'success');
  });
  action('rule-apply', 'Filing transactions by rule.', async () => {
    const filed = session.applyRules(preview.ruleIds);
    preview = null; render();
    announce(`${plural(filed, 'transaction')} filed by rule. Save changes to keep them.`, 'success');
  });

  const api = {
    render() {
      controls.length = 0;
      const {rules, legacy} = ruleCatalog(session.ledger);
      renderFilters(rules);
      const visible = rules.filter(rule => matchesFilters(rule));
      $('rule-list').replaceChildren(...visible.map(rule => ruleItem(rule, rules)));
      $('rule-empty').hidden = rules.length > 0;
      $('rule-filters').hidden = rules.length === 0;
      $('rule-filter-empty').hidden = rules.length === 0 || visible.length > 0;
      $('legacy-rules').hidden = !legacy.length;
      $('legacy-rule-list').replaceChildren(...legacy.map(legacyRuleItem));
      const total = [...currentTargets().values()].reduce((sum, items) => sum + items.length, 0);
      $('rules-apply-all').textContent = total ? `Apply all rules (${total})` : 'Apply all rules';
      controls.push(editable => { $('rules-apply-all').disabled = !editable || !total; });
      renderEditor(); renderPreview();
      // After a move, keep focus on the moved rule's handle, wherever it now sits.
      if (focusAfterMove) {
        const moved = [...$('rule-list').children].find(item => item.dataset.ruleId === focusAfterMove);
        focusAfterMove = null;
        moved?.children[0]?.focus?.();
      }
    },
    refresh(editable) {
      for (const id of ['rule-new', 'rule-contains', 'rule-kind', 'rule-transfer-account', 'rule-category', 'rule-amount-comparison', 'rule-amount', 'rule-amount-max', 'rule-amount-currency', 'rule-cancel', 'rule-preview-cancel']) $(id).disabled = !editable;
      $('rule-save').disabled = !editable || !draft || !$('rule-contains').value.trim() || draftAmount() === undefined;
      $('rule-apply').disabled = !editable || !preview?.count;
      for (const update of controls) update(editable);
    },
    /** After a review decision with Make a rule ticked: the editor, filled from that transaction. */
    startFrom(activityId) {
      const activity = getEffectiveActivities(session.ledger).find(item => item.activityId === activityId);
      const kind = ['spending', 'income', 'transfer', 'refund'].includes(activity.activityKind) ? activity.activityKind
        : String(exactSignedDecimal(activity)).startsWith('-') ? 'spending' : 'income';
      showRulesPage();
      openEditor({descriptionContains:activity.sourceDescription.trim().slice(0, 100), accountIds:[activity.accountId], activityKind:kind,
        categoryId:kind !== 'transfer' && activity.categoryId && !catalog().retired(activity.categoryId) ? activity.categoryId : null,
        counterpartyAccountId:kind === 'transfer' ? activity.transferAccountId ?? null : null});
      announce('Decision applied. Widen the description to the part every matching transaction shares, then save the rule.', 'success');
    },
    clear() {
      draft = null; preview = null; controls.length = 0; targetCache = {ledger:null, targets:new Map()};
      for (const id of ['rule-list', 'legacy-rule-list', 'rule-preview-list', 'rule-accounts', 'rule-category', 'rule-transfer-account', 'rule-amount-currency']) $(id).replaceChildren();
      for (const id of ['rule-editor-matches', 'rule-preview-title']) $(id).textContent = '';
      for (const id of ['rule-contains', 'rule-amount-comparison', 'rule-amount', 'rule-amount-max', 'rules-search', 'rules-category-filter', 'rules-type-filter', 'rules-account-filter', 'rules-status-filter']) $(id).value = '';
      drag = null; focusAfterMove = null;
      $('rule-editor').hidden = true; $('rule-preview').hidden = true; $('legacy-rules').hidden = true;
    }
  };
  return api;
}
