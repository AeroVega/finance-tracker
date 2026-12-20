/* Activity list: filters and search, month or type groups, the inline review decision,
   the filter sheet and paging. Filters change rows only, never account or
   period totals. See docs/DESIGN.md#activity.
   The workspace controller owns the session, the period and the rendered view;
   this module owns the list's filters, paging and open decision. */
import { amountInput, validAmountCondition } from './rule-catalog.mjs';
import { isCalendarDate } from './import-reconciliation.mjs';
import { transferCandidates, fidelityActivityIds } from './canonical-workspace-model.mjs';

const PAGE_ROWS = 50;
const SORT_LABELS = {newest:'Newest first', oldest:'Oldest first', 'largest-out':'Largest money out', 'largest-in':'Largest money in'};
const INLINE_REASONS = new Set(['unclassified-activity', 'classification-amount-conflict', 'unmatched-refund', 'deleted-category', 'transfer-account-missing', 'transfer-unmatched', 'unknown-lifecycle']);
// Date and amount search. The inputs are the only state; the functions below read them.
const RANGE_INPUTS = ['date-filter-mode', 'date-filter-from', 'date-filter-to', 'amount-filter-comparison', 'amount-filter-value', 'amount-filter-max', 'amount-filter-currency'];
const FILTER_CONTROLS = ['account-filter', 'month-filter', 'transaction-search', 'review-only', 'pending-only', 'activity-sort', 'activity-grouping', 'open-filters', 'type-facet-toggle', 'category-facet-toggle', 'date-facet-toggle', 'amount-facet-toggle', ...RANGE_INPUTS, 'show-more', 'clear-activity-filters', 'clear-sheet-filters'];

export function mountActivityList({$, node, document, window, setTimeout, clearTimeout, session, run, render, announce, addOptions, isBusy, getListView, inspectActivity, startRuleFrom,
  transferMatchCounts, money, label, plural, monthLabel, chevron, categoryLabel, categorySwatch, transferPath, reviewReason, postingLabel, typeLabels, typeName,
  categoryName, directionFor, fillCategorySelect, fillParentSelect, chosenCategory, accountName, otherAccounts, moneyOut, newCategoryValue:NEW_CATEGORY}) {
  const activityFilters = {types:new Set(), categories:new Set()};
  const quickDrafts = new Map(), decideButtons = new Map(), reviewButtons = new Map(), quickControls = [];
  let listLimit = PAGE_ROWS, quickOpen = null, quickFocus = null, facetsInSheet = false, openFacet = null, searchTimer = null, composingSearch = false;

  // Date and amount search. The inputs are the only state; these read them.
  // See docs/DESIGN.md#activity for how they combine with the other filters.
  /** The date search as inclusive {from, to}, or null when none is set or it is incomplete. */
  function dateSearch() {
    const mode = $('date-filter-mode').value, from = $('date-filter-from').value, to = $('date-filter-to').value;
    if (mode === 'on') return isCalendarDate(from) ? {from, to:from} : null;
    if (mode !== 'between') return null;
    const range = {from:isCalendarDate(from) ? from : '', to:isCalendarDate(to) ? to : ''};
    return (range.from || range.to) && (!range.from || !range.to || range.from <= range.to) ? range : null;
  }
  /** The amount search as an amount condition, or null when none is set or it is incomplete. */
  function amountSearch() {
    const comparison = $('amount-filter-comparison').value;
    if (!comparison) return null;
    const condition = {comparison, currency:$('amount-filter-currency').value || session.ledger?.accounts[0]?.currency || 'USD',
      amount:amountInput($('amount-filter-value').value), maxAmount:comparison === 'between' ? amountInput($('amount-filter-max').value) : null};
    return condition.amount !== null && validAmountCondition(condition) ? condition : null;
  }
  /** Text, date or amount search looks through every date; the other filters keep the period. */
  const searchesEveryDate = () => Boolean($('transaction-search').value.trim() || dateSearch() || amountSearch());
  const filtersActive = () => Boolean($('transaction-search').value.trim() || $('review-only').checked || $('pending-only').checked ||
    activityFilters.types.size || activityFilters.categories.size || dateSearch() || amountSearch());
  const activeFilterCount = () => activityFilters.types.size + activityFilters.categories.size + Number($('review-only').checked) + Number($('pending-only').checked) +
    Number(Boolean(dateSearch())) + Number(Boolean(amountSearch()));
  function resetActivityFilters() {
    activityFilters.types.clear(); activityFilters.categories.clear();
    $('transaction-search').value = '';
    for (const id of RANGE_INPUTS) $(id).value = '';
    $('review-only').checked = false; $('pending-only').checked = false; $('activity-sort').value = 'newest'; $('activity-grouping').value = 'month';
    listLimit = PAGE_ROWS; quickOpen = null; quickDrafts.clear();
  }
  function cancelSearch() { clearTimeout(searchTimer); searchTimer = null; }
  function scheduleSearch() {
    cancelSearch();
    if (isBusy() || composingSearch || !session.ledger) return;
    // Coalesce typing only; account/month changes and completed corrections stay immediate.
    searchTimer = setTimeout(() => { searchTimer = null; if (!isBusy()) { listLimit = PAGE_ROWS; render(); } }, 120);
  }
  function renderTransferMatchLink() {
    const {pairs, choices} = transferMatchCounts(), total = pairs + choices;
    $('transfer-match-open').hidden = !$('review-only').checked || !total;
    $('transfer-match-count').textContent = String(pairs || choices);
    $('transfer-match-open').setAttribute('aria-label', `Match transfers: ${[pairs ? plural(pairs, 'suggested pair') : '', choices ? `${choices} to choose` : ''].filter(Boolean).join(', ')}`);
  }
  function renderActivityList() {
    const view = getListView();
    quickControls.length = 0;
    renderFacets();
    renderActiveFilters();
    renderRangeFields();
    const filtered = filtersActive();
    const sort = $('activity-sort').value || 'newest';
    // Phones keep Sort inside the sheet, so a non-default order is also stated here.
    $('filter-count').textContent = `${view.filteredCount} matching activities of ${view.totalCount} in this account ${searchesEveryDate() ? 'across every date' : 'and period'}.` +
      (sort === 'newest' ? '' : ` Sorted by ${SORT_LABELS[sort].toLowerCase()}.`);
    $('clear-activity-filters').hidden = !filtered;
    reviewButtons.clear(); decideButtons.clear();
    $('transaction-rows').replaceChildren();
    const grouping = $('activity-grouping').value || 'month';
    const groupKey = grouping === 'type' ? 'type' : 'month';
    const groups = new Map(view.groups.map(group => [group[groupKey], group]));
    const grouped = view.groups.length > 0;
    $('transaction-table-wrap').dataset.grouped = String(grouped);
    let previousGroup;
    for (const row of view.rows) {
      const rowMonth = (row.reportingDate ?? row.effectiveDate)?.slice(0, 7) ?? null;
      const key = grouping === 'type' ? row.activityKind : rowMonth;
      if (grouped && key !== previousGroup) {
        previousGroup = key;
        $('transaction-rows').append(grouping === 'type'
          ? typeHeader(groups.get(key), label(key))
          : monthHeader(groups.get(key), filtered));
      }
      $('transaction-rows').append(transactionRow(row));
      if (quickOpen === row.activityId && session.canEdit()) $('transaction-rows').append(quickReviewRow(row));
    }
    if (quickOpen && !view.rows.some(row => row.activityId === quickOpen)) quickOpen = null;
    $('empty-state').hidden = view.filteredCount > 0;
    if (!view.filteredCount) $('empty-state').textContent = !session.ledger.activities.length
      ? 'No transactions yet. Choose Import to add a CSV file from your bank.'
      : filtered
      ? 'No activities match these filters. Remove a filter or clear the search to see more.'
      : 'No activities match this selection. Change the account, month or search to see other records.';
    $('transaction-table-wrap').hidden = !view.filteredCount;
    const remaining = view.filteredCount - view.rows.length;
    $('page-status').textContent = view.filteredCount ? `Showing ${view.rows.length} of ${view.filteredCount}` : 'No transactions to display';
    $('show-more').hidden = !view.hasMore;
    $('show-more').textContent = `Show ${Math.min(PAGE_ROWS, remaining)} more`;
    const count = activeFilterCount();
    $('filter-badge').hidden = count === 0; $('filter-badge').textContent = String(count);
    $('open-filters').setAttribute('aria-label', count ? `Filters, ${count} active` : 'Filters');
    $('apply-filter-sheet').textContent = view.filteredCount === 1 ? 'Show 1 activity' : `Show ${view.filteredCount} activities`;
  }
  function monthHeader(group, filtered) {
    const tr = node('tr', undefined, 'month-group'); tr.setAttribute('role', 'row');
    const th = node('th', undefined, 'month-group-cell'); th.setAttribute('role', 'rowheader'); th.setAttribute('scope', 'colgroup'); th.setAttribute('colspan', '5');
    const head = node('div', undefined, 'month-head');
    const title = node('p', undefined, 'month-title');
    title.append(node('strong', group?.month ? monthLabel(group.month) : 'Date unknown'), node('span', plural(group?.count ?? 0, 'activity', 'activities'), 'month-count'));
    const totals = node('p', undefined, 'month-totals');
    const zero = value => /^-?0+(?:\.0+)?$/.test(value);
    if (!group || !group.totals.length) totals.append(node('span', 'No posted totals', 'month-note'));
    // Posted transfers count as neither money in nor out; say so rather than show $0.00 pairs.
    else if (group.totals.every(total => zero(total.income) && zero(total.spending))) totals.append(node('span', 'No income or spending', 'month-note'));
    else {
      if (filtered) {
        const basis = node('span', 'Shown', 'month-basis');
        basis.setAttribute('title', 'Totals of the matching posted rows only, not the whole month.');
        totals.append(basis, node('span', ' (matching posted rows only)', 'visually-hidden'));
      }
      for (const total of group.totals) {
        const income = node('span', undefined, 'month-figure figure-in'); income.append(node('span', 'In ', 'month-figure-label'), node('strong', money(total.income, total.currency)));
        const spending = node('span', undefined, 'month-figure figure-out'); spending.append(node('span', 'Out ', 'month-figure-label'), node('strong', money(total.spending, total.currency)));
        totals.append(income, spending);
      }
    }
    if (group?.notCounted) {
      const note = node('span', `${group.notCounted} not counted`, 'month-note');
      note.setAttribute('title', 'Pending, unclassified or unconfirmed activity stays out of totals.');
      totals.append(note);
    }
    head.append(title, totals); th.append(head); tr.append(th);
    return tr;
  }
  function typeHeader(group, typeLabel) {
    const tr = node('tr', undefined, 'month-group type-group'); tr.setAttribute('role', 'row'); tr.dataset.group = 'type';
    tr.setAttribute('data-group-type', group?.type ?? '');
    const th = node('th', undefined, 'month-group-cell'); th.setAttribute('role', 'rowheader'); th.setAttribute('scope', 'colgroup'); th.setAttribute('colspan', '5');
    const head = node('div', undefined, 'month-head');
    const title = node('p', undefined, 'month-title');
    title.append(node('strong', typeLabel), node('span', plural(group?.count ?? 0, 'activity', 'activities'), 'month-count'));
    head.append(title); th.append(head); tr.append(th);
    return tr;
  }
  function transactionRow(row) {
    const tr = node('tr', undefined, 'transaction-record'), description = node('td'); tr.setAttribute('role', 'row');
    tr.setAttribute('data-kind', row.activityKind);
    tr.setAttribute('data-review', String(row.needsReview));
    const metadata = node('small', row.accountName, 'transaction-detail');
    const inlineDate = node('span', ` · ${row.reportingDate || 'Unknown date'}`, 'list-date');
    inlineDate.setAttribute('aria-hidden', 'true'); metadata.append(inlineDate);
    description.append(node('strong', row.sourceDescription), metadata);
    const classification = node('td');
    const detailText = row.activityKind === 'transfer' ? transferPath(row) : categoryLabel(row.categoryId);
    const detail = node('small', undefined, 'transaction-detail');
    if (row.activityKind !== 'transfer' && row.categoryId) detail.append(categorySwatch(row.categoryId));
    detail.append(node('span', detailText));
    classification.append(node('span', label(row.activityKind), 'classification-badge'), detail);
    if (postingLabel(row)) classification.append(node('span', postingLabel(row), 'posting-state'));
    if (row.needsReview) classification.append(node('small', 'Needs review: ' + row.reviewReasons.map(reviewReason).join(', '), 'transaction-detail review-reasons'));
    if (row.reviewReasons.some(reason => INLINE_REASONS.has(reason)) && session.canEdit()) {
      const decide = node('button', quickOpen === row.activityId ? 'Close' : 'Decide', 'decide-button');
      decide.type = 'button'; decide.disabled = isBusy();
      decide.setAttribute('aria-expanded', String(quickOpen === row.activityId));
      decide.setAttribute('aria-controls', 'quick-review');
      decide.setAttribute('aria-label', `${quickOpen === row.activityId ? 'Close decision for' : 'Decide'} ${row.sourceDescription} on ${row.reportingDate || 'unknown date'}`);
      decide.addEventListener('click', () => toggleQuickReview(row.activityId));
      decideButtons.set(row.activityId, decide);
      classification.append(decide);
    }
    const inspect = node('button', undefined, 'text-button transaction-open'); inspect.type = 'button'; inspect.setAttribute('aria-label', `Open ${row.sourceDescription} on ${row.reportingDate || 'unknown date'}`); inspect.append(chevron());
    reviewButtons.set(row.activityId, inspect);
    inspect.setAttribute('aria-controls', 'activity-detail');
    inspect.addEventListener('click', () => inspectActivity(row.activityId));
    tr.addEventListener('click', event => {
      // Keep descriptions selectable. The explicit button is also the keyboard
      // action; a bubbled button click must not open the detail twice.
      if (event.target === inspect || event.target?.closest?.('button')) return;
      if (!window.getSelection?.()?.toString()) inspectActivity(row.activityId);
    });
    const actionCell = node('td'); actionCell.append(inspect);
    tr.append(node('td', row.reportingDate || 'Unknown date'), description, classification, node('td', money(row.amountText, row.currency)), actionCell);
    for (const cell of tr.children) cell.setAttribute('role', 'cell');
    return tr;
  }

  // Inline review: type and category for a flagged row without leaving the list,
  // and, for an unknown posting status, confirming it as posted on a date.
  // Amount corrections, other posting changes and transfer links stay in the full view.
  function quickTypes(row) {
    const sign = typeof row.amountText === 'string' ? (row.amountText.startsWith('-') ? -1 : /^0+(\.0+)?$/.test(row.amountText) ? 0 : 1) : 0;
    if (sign < 0) return ['spending', 'transfer'];
    if (sign > 0) return ['income', 'refund', 'transfer'];
    return [];
  }
  function toggleQuickReview(activityId) {
    if (isBusy()) return;
    quickOpen = quickOpen === activityId ? null : activityId;
    quickFocus = quickOpen ? 'quick-type' : activityId;
    render();
  }
  function quickReviewRow(row) {
    quickControls.length = 0;
    // A row that only needs its posting status confirmed may keep a type the quick list does not offer.
    const unknownPosting = row.reviewReasons.includes('unknown-lifecycle');
    // An unclassified row still needs a type, so it gets the quick types only.
    const keepType = unknownPosting && row.activityKind !== 'unclassified' && !quickTypes(row).includes(row.activityKind);
    const types = keepType ? [row.activityKind, ...quickTypes(row)] : quickTypes(row);
    // The owner's Fidelity rule: a Fidelity row's Run Date is its posting date. Only the import source decides it.
    const fidelity = unknownPosting && fidelityActivityIds(session.ledger).has(row.activityId);
    const draft = quickDrafts.get(row.activityId) ?? {
      type: types.includes(row.activityKind) ? row.activityKind : types[0],
      category: row.categoryId ?? '', newCategory: '', newParent: '', transferAccount: row.transferAccountId ?? '', link: false, note: '', noteEdited: false, rule: false,
      posted: fidelity, postedDate: fidelity && isCalendarDate(row.effectiveDate) ? row.effectiveDate : ''};
    quickDrafts.set(row.activityId, draft);
    const tr = node('tr', undefined, 'quick-review'); tr.setAttribute('role', 'row');
    const td = node('td'); td.setAttribute('colspan', '5'); td.setAttribute('role', 'cell');
    const body = node('div', undefined, 'quick-review-body'); body.id = 'quick-review';
    body.setAttribute('role', 'group'); body.setAttribute('aria-label', `Decision for ${row.sourceDescription}`);
    const elsewhere = row.reviewReasons.filter(reason => !INLINE_REASONS.has(reason));
    const fields = node('div', undefined, 'quick-fields');
    const typeLabel = node('label', 'Type'); const type = node('select'); type.id = 'quick-type';
    for (const value of types) {
      const option = node('option', keepType && value === row.activityKind ? `Keep: ${value === 'unclassified' ? 'not classified yet' : typeName(value)}` : typeLabels[value]);
      option.value = value; type.append(option);
    }
    type.value = draft.type; typeLabel.append(type);
    const categoryField = node('label', 'Category'); const category = node('select'); category.id = 'quick-category';
    categoryField.append(category);
    const newField = node('label', 'New category name'); const newCategory = node('input'); newCategory.type = 'text'; newCategory.maxLength = 60;
    newCategory.setAttribute('autocomplete', 'off'); newCategory.value = draft.newCategory; newField.append(newCategory);
    const parentField = node('label', 'Inside'); const parent = node('select'); parentField.append(parent);
    // The category list follows the chosen type: income categories for income.
    let filledFor = null;
    const fillCategories = () => {
      if (filledFor === directionFor(type.value)) return;
      filledFor = directionFor(type.value);
      const keep = filledFor === directionFor(draft.type) ? draft.category : '';
      fillCategorySelect(category, filledFor, row.categoryId);
      category.value = keep; if (category.value !== keep) category.value = row.categoryId ?? '';
      fillParentSelect(parent, filledFor, draft.newParent);
    };
    fillCategories();
    const noteField = node('label', 'Note for the history', 'quick-note'); const note = node('textarea'); note.rows = 3; note.maxLength = 300;
    note.setAttribute('autocomplete', 'off'); note.value = draft.note; noteField.append(note);
    const ruleField = node('label', undefined, 'checkbox-field quick-rule'); const rule = node('input'); rule.type = 'checkbox'; rule.checked = draft.rule;
    ruleField.append(rule, node('span', 'Make a rule from this decision'));
    const accountField = node('label', moneyOut(row) ? 'To account' : 'From account'); const account = node('select'); account.id = 'quick-transfer-account';
    addOptions(account, otherAccounts(row), draft.transferAccount, 'Choose an account'); accountField.append(account);
    const linkField = node('label', undefined, 'checkbox-field quick-link'); const link = node('input'); link.type = 'checkbox'; link.id = 'quick-transfer-link'; link.checked = draft.link;
    const linkText = node('span'); linkField.append(link, linkText);
    let candidate = null, candidateFor = null;
    const findCandidate = () => {
      const key = type.value === 'transfer' ? account.value : '';
      if (candidateFor === key) return;
      candidateFor = key;
      const prevCandidateId = candidate?.activityId ?? null;
      candidate = key ? transferCandidates(session.ledger, row.activityId, key)[0] ?? null : null;
      if ((candidate?.activityId ?? null) !== prevCandidateId) link.checked = false;
      if (candidate) linkText.textContent = `Link with ${candidate.sourceDescription} on ${candidate.effectiveDate} (${money(candidate.amountText, candidate.currency)})`;
    };
    // Posting: confirm an unknown status as posted, on a date the source does not give.
    const postingField = node('fieldset', undefined, 'quick-posting'); postingField.hidden = !unknownPosting;
    const postingLegend = node('legend', 'Posting status');
    const postedField = node('label', undefined, 'checkbox-field'); const posted = node('input'); posted.type = 'checkbox'; posted.id = 'quick-posted'; posted.checked = draft.posted;
    postedField.append(posted, node('span', 'Confirm as posted'));
    const dateField = node('label', 'Posting date'); const postedDate = node('input'); postedDate.type = 'date'; postedDate.id = 'quick-posted-date'; postedDate.value = draft.postedDate;
    dateField.append(postedDate);
    const sameDay = node('button', `Use the transaction date, ${row.effectiveDate ?? 'unknown'}`, 'text-button'); sameDay.type = 'button'; sameDay.id = 'quick-posted-same';
    const postingHelp = node('p', fidelity ? 'From a Fidelity export, which has no posting status: the Run Date is the posting date. The source row stays unchanged.'
      : 'Confirm from the bank\'s evidence. Only posted transactions count in totals. The source dates stay unchanged.', 'field-help');
    postingField.append(postingLegend, postedField, dateField, sameDay, postingHelp);
    fields.append(typeLabel, accountField, linkField, categoryField, newField, parentField, postingField, noteField, ruleField);
    const help = node('p', '', 'field-help quick-help'); help.id = 'quick-help';
    const actions = node('div', undefined, 'quick-actions');
    const stage = node('button', 'Apply decision', 'primary-button'); stage.type = 'button'; stage.setAttribute('aria-describedby', 'quick-help');
    const cancel = node('button', 'Cancel', 'text-button'); cancel.type = 'button';
    const full = node('button', 'Open full view', 'link-button'); full.type = 'button';
    actions.append(stage, cancel, full);
    // A transfer is never income or spending, so it takes no category.
    const choice = () => type.value === 'transfer' ? {categoryId:null, newCategory:null, text:''} : chosenCategory(category, newCategory, parent, directionFor(type.value));
    const linking = () => type.value === 'transfer' && Boolean(candidate) && link.checked;
    const confirming = () => unknownPosting && posted.checked && isCalendarDate(postedDate.value);
    const changesCategory = next => Boolean(next.newCategory) || Boolean(next.categoryId && next.categoryId !== row.categoryId);
    const suggested = () => {
      const parts = [], next = choice();
      if (type.value && type.value !== row.activityKind) parts.push(`classified as ${typeName(type.value)} (was ${typeName(row.activityKind)})`);
      if (changesCategory(next)) parts.push(`category set to ${next.newCategory ? 'new category ' + next.text : next.text} (was ${categoryName(row.categoryId)})`);
      if (type.value === 'transfer' && account.value && account.value !== (row.transferAccountId ?? '')) parts.push(`${moneyOut(row) ? 'to' : 'from'} ${accountName(account.value)}`);
      if (linking()) parts.push(`linked with ${candidate.sourceDescription} on ${candidate.effectiveDate}`);
      if (confirming()) parts.push(`confirmed as posted on ${postedDate.value}${fidelity && postedDate.value === row.effectiveDate ? ' (the Fidelity Run Date)' : ''}`);
      if (!parts.length) return '';
      return `Reviewed in Activity: ${parts.join('; ')}.`;
    };
    const update = () => {
      fillCategories(); findCandidate();
      accountField.hidden = type.value !== 'transfer';
      linkField.hidden = !candidate;
      const next = choice(), categoryChanges = changesCategory(next);
      const namesAccount = type.value === 'transfer' && Boolean(account.value) && account.value !== (row.transferAccountId ?? '');
      ruleField.hidden = !categoryChanges && !namesAccount && type.value === row.activityKind;
      if (ruleField.hidden) rule.checked = false;
      categoryField.hidden = type.value === 'transfer';
      if (!draft.noteEdited) note.value = suggested();
      Object.assign(draft, {type:type.value, category:category.value, newCategory:newCategory.value, newParent:parent.value, transferAccount:account.value, link:link.checked, note:note.value, rule:rule.checked,
        posted:posted.checked, postedDate:postedDate.value});
      dateField.hidden = sameDay.hidden = !posted.checked;
      sameDay.hidden ||= !isCalendarDate(row.effectiveDate) || postedDate.value === row.effectiveDate;
      newField.hidden = parentField.hidden = categoryField.hidden || category.value !== NEW_CATEGORY;
      const needsCategory = type.value === 'refund' && !row.originalActivityId && !next.categoryId && !next.newCategory && !row.categoryId;
      const blocked = isBusy() ? 'Wait for the current action to finish.' : !session.canEdit() ? 'Reopen an editable session before making a decision.'
        : needsCategory ? 'A refund without a linked purchase needs a category.' : category.value === NEW_CATEGORY && !next.newCategory ? 'Enter a category name.'
        : type.value === 'transfer' && !account.value ? 'Choose the account on the other side of this transfer.'
        : unknownPosting && posted.checked && !isCalendarDate(postedDate.value) ? 'Enter the posting date.'
        : !type.value ? 'Open the full view to classify this amount.'
        : !suggested() ? 'Choose a different type or category.'
        : !note.value.trim() ? 'Add a short note for the history.' : '';
      stage.disabled = Boolean(blocked);
      for (const control of [type, account, link, category, newCategory, parent, posted, postedDate, sameDay, note, rule, cancel, full]) control.disabled = isBusy();
      const after = elsewhere.length ? ` Still needs the full view: ${elsewhere.map(reviewReason).join(', ').toLowerCase()}.` : '';
      help.textContent = blocked || ('Nothing is saved until you choose Save. The note is filled in from your change; edit it to add your own reason.' + after);
    };
    quickControls.push(update);
    note.addEventListener('input', () => { draft.noteEdited = true; });
    for (const control of [type, account, link, category, newCategory, parent, posted, postedDate, note, rule]) { control.addEventListener('input', update); control.addEventListener('change', update); }
    sameDay.addEventListener('click', () => { if (sameDay.disabled) return; postedDate.value = row.effectiveDate; update(); postedDate.focus?.(); });
    cancel.addEventListener('click', () => { quickDrafts.delete(row.activityId); toggleQuickReview(row.activityId); });
    full.addEventListener('click', () => { quickOpen = null; inspectActivity(row.activityId); });
    stage.addEventListener('click', () => {
      if (stage.disabled) return;
      const next = choice();
      const ids = getListView().rows.filter(item => item.reviewReasons.some(reason => INLINE_REASONS.has(reason))).map(item => item.activityId);
      const following = ids[ids.indexOf(row.activityId) + 1] ?? null;
      return run('Applying the decision.', () => {
        session.quickClassify({activityId:row.activityId, activityKind:type.value, categoryId:next.categoryId === (row.categoryId ?? null) ? null : next.categoryId,
          newCategory:next.newCategory, transferAccountId:type.value === 'transfer' ? account.value || null : null,
          linkActivityId:linking() ? candidate.activityId : null, postedDate:confirming() ? postedDate.value : null, rationale:note.value});
        quickDrafts.delete(row.activityId); quickOpen = null;
        if (rule.checked) { quickFocus = null; startRuleFrom(row.activityId); return; }
        quickFocus = following ?? 'filter-count';
        render();
        announce('Decision applied. Save changes to keep it.', 'success');
      }, null, 'stage-correction');
    });
    body.append(fields, help, actions);
    td.append(body); tr.append(td);
    update();
    return tr;
  }
  function refreshQuickReview() { for (const update of quickControls) update(); }

  function applyQuickFocus() {
    if (!quickFocus) return;
    const target = quickFocus === 'quick-type' ? document.getElementById('quick-type')
      : quickFocus === 'filter-count' ? $('filter-count') : decideButtons.get(quickFocus) ?? reviewButtons.get(quickFocus);
    quickFocus = null;
    if (target === $('filter-count')) target.setAttribute('tabindex', '-1');
    target?.focus?.();
  }

  function facetInputs() { return [...$('type-options').children, ...$('category-options').children].map(item => item.children?.[0]).filter(Boolean); }
  function facetOption(container, set, {id, count}, text) {
    const option = node('label', undefined, 'facet-option');
    const input = node('input'); input.type = 'checkbox'; input.value = id; input.checked = set.has(id); input.disabled = isBusy();
    input.addEventListener('change', () => {
      if (isBusy()) return;
      if (input.checked) set.add(id); else set.delete(id);
      listLimit = PAGE_ROWS; render();
    });
    option.append(input);
    if (container === $('category-options') && id) option.append(categorySwatch(id));
    option.append(node('span', text, 'facet-option-label'), node('span', String(count), 'facet-option-count'));
    container.append(option);
  }
  function renderFacets() {
    const facets = getListView().facets;
    $('type-options').replaceChildren(); $('category-options').replaceChildren();
    const typeIds = new Set(facets.types.map(item => item.id));
    for (const id of activityFilters.types) if (!typeIds.has(id)) facets.types.push({id, count:0});
    for (const item of facets.types) facetOption($('type-options'), activityFilters.types, item, typeLabels[item.id] ?? label(item.id));
    const categoryIds = new Set(facets.categories.map(item => item.id));
    for (const id of activityFilters.categories) if (!categoryIds.has(id)) facets.categories.push({id, count:0});
    const categories = [...facets.categories].sort((a, b) => Number(a.id === '') - Number(b.id === '') || categoryLabel(a.id).localeCompare(categoryLabel(b.id), 'en'));
    for (const item of categories) facetOption($('category-options'), activityFilters.categories, item, categoryLabel(item.id));
    if (!categories.length) $('category-options').append(node('p', 'No categories in this account and period.', 'facet-empty'));
    const summary = (set, names) => set.size === 0 ? '' : set.size === 1 ? names([...set][0]) : String(set.size);
    $('type-facet-summary').textContent = summary(activityFilters.types, id => typeLabels[id] ?? label(id));
    $('category-facet-summary').textContent = summary(activityFilters.categories, categoryLabel);
    $('review-facet-count').textContent = String(facets.review);
    $('pending-facet-count').textContent = String(facets.pending);
    $('pending-chip').hidden = facets.pending === 0 && !$('pending-only').checked;
  }
  function renderActiveFilters() {
    const chips = [];
    const query = $('transaction-search').value.trim();
    if (query) chips.push([`“${query}”`, 'search', () => { $('transaction-search').value = ''; }]);
    const date = dateSearch(), amount = amountSearch();
    if (date) chips.push([dateSearchText(date), 'date', () => { for (const id of ['date-filter-mode', 'date-filter-from', 'date-filter-to']) $(id).value = ''; }]);
    if (amount) chips.push([amountSearchText(amount), 'amount', () => { for (const id of ['amount-filter-comparison', 'amount-filter-value', 'amount-filter-max']) $(id).value = ''; }]);
    for (const id of activityFilters.types) chips.push([typeLabels[id] ?? label(id), 'type', () => activityFilters.types.delete(id)]);
    for (const id of activityFilters.categories) chips.push([categoryLabel(id), 'category', () => activityFilters.categories.delete(id)]);
    if ($('review-only').checked) chips.push(['Needs review', 'status', () => { $('review-only').checked = false; }]);
    if ($('pending-only').checked) chips.push(['Pending', 'status', () => { $('pending-only').checked = false; }]);
    $('active-filter-chips').replaceChildren();
    chips.forEach(([text, kind, remove], index) => {
      const item = node('li'); item.dataset.kind = kind;
      const button = node('button', undefined, 'active-chip'); button.type = 'button'; button.disabled = isBusy();
      button.setAttribute('aria-label', `Remove filter: ${kind === 'search' ? 'search ' : ''}${text}`);
      button.append(node('span', text));
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS?.(ns, 'svg');
      if (svg) {
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'icon');
        const path = document.createElementNS(ns, 'path'); path.setAttribute('d', 'm7 7 10 10M17 7 7 17'); svg.append(path); button.append(svg);
      }
      button.addEventListener('click', () => {
        if (isBusy()) return;
        remove(); listLimit = PAGE_ROWS; render();
        const next = $('active-filter-chips').children[Math.min(index, $('active-filter-chips').children.length - 1)]?.children?.[0];
        (next ?? $('transaction-search')).focus();
      });
      item.append(button); $('active-filter-chips').append(item);
    });
    $('active-filters').hidden = chips.length === 0;
    // Wide screens already show status chips inline; avoid an orphaned Clear all row.
    $('active-filters').dataset.statusOnly = String(chips.length > 0 && chips.every(([, kind]) => kind === 'status'));
  }
  const dateSearchText = ({from, to}) => from && from === to ? `On ${from}` : from && to ? `${from} to ${to}` : from ? `From ${from}` : `Through ${to}`;
  const amountSearchText = amount => amount.comparison === 'between' ? `${money(amount.amount, amount.currency)} to ${money(amount.maxAmount, amount.currency)}`
    : `${{exactly:'Exactly', 'more-than':'More than', 'less-than':'Less than'}[amount.comparison]} ${money(amount.amount, amount.currency)}`;
  /** Show the inputs each choice needs, the currency only when the ledger has more than one, and the facet summaries. */
  function renderRangeFields() {
    const mode = $('date-filter-mode').value, comparison = $('amount-filter-comparison').value;
    $('date-filter-from-field').hidden = !mode; $('date-filter-to-field').hidden = mode !== 'between';
    $('date-filter-from-label').textContent = mode === 'between' ? 'From' : 'Date';
    const currencies = [...new Set(session.ledger.accounts.map(account => account.currency))].sort();
    addOptions($('amount-filter-currency'), currencies.map(code => [code, code]), $('amount-filter-currency').value || currencies[0]);
    $('amount-filter-value-field').hidden = !comparison; $('amount-filter-max-field').hidden = comparison !== 'between';
    $('amount-filter-currency-field').hidden = !comparison || currencies.length < 2;
    $('amount-filter-value-label').textContent = comparison === 'between' ? 'From' : 'Amount';
    const date = dateSearch(), amount = amountSearch();
    $('date-facet-summary').textContent = date ? dateSearchText(date) : '';
    $('amount-facet-summary').textContent = amount ? amountSearchText(amount) : '';
    $('date-filter-help').textContent = mode && !date ? 'Choose a date. For Between, the first date must not be after the second.'
      : 'Searches every date in the account. Between includes both days; leave one empty for an open end.';
    $('amount-filter-help').textContent = comparison && !amount ? 'Enter amounts such as 25 or 25.50. For Between, the first amount must not be more than the second.'
      : 'The size of the amount, money in or out, in one currency. Between includes both amounts. Searches every date in the account.';
  }
  function closeFacetPanels() {
    for (const id of ['type-facet-toggle', 'category-facet-toggle', 'date-facet-toggle', 'amount-facet-toggle']) $(id).setAttribute('aria-expanded', 'false');
    openFacet = null;
  }
  // Phones use one sheet for every filter; wider screens keep the controls inline.
  function openFilterSheet() {
    const sheet = $('filter-sheet');
    if (isBusy() || !session.ledger || typeof sheet.showModal !== 'function' || sheet.open) return;
    closeFacetPanels();
    $('filter-sheet-body').append($('activity-facets')); facetsInSheet = true;
    sheet.showModal();
    $('close-filter-sheet').focus();
  }
  function closeFilterSheet() {
    const sheet = $('filter-sheet');
    if (sheet.open && typeof sheet.close === 'function') sheet.close();
    if (facetsInSheet) { $('facet-home').append($('activity-facets')); facetsInSheet = false; }
  }

  for (const id of ['account-filter', 'month-filter', 'review-only', 'pending-only', 'activity-sort', 'activity-grouping']) $(id).addEventListener('change', () => { if (!isBusy()) { listLimit = PAGE_ROWS; render(); } });
  for (const id of RANGE_INPUTS) $(id).addEventListener(id.endsWith('-value') || id.endsWith('-max') ? 'input' : 'change', () => {
    if (isBusy() || !session.ledger) return;
    listLimit = PAGE_ROWS; quickOpen = null; render();
  });
  for (const id of ['type-facet-toggle', 'category-facet-toggle', 'date-facet-toggle', 'amount-facet-toggle']) $(id).addEventListener('click', () => {
    if (isBusy()) return;
    const open = openFacet !== id;
    closeFacetPanels();
    if (!open) return;
    $(id).setAttribute('aria-expanded', 'true'); openFacet = id;
    ({'type-facet-toggle':() => $('type-options').children[0]?.children?.[0], 'category-facet-toggle':() => $('category-options').children[0]?.children?.[0],
      'date-facet-toggle':() => $('date-filter-mode'), 'amount-facet-toggle':() => $('amount-filter-comparison')})[id]()?.focus?.();
  });
  // A facet panel closes on Escape or a press outside it, returning focus to its toggle.
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!openFacet) return;
    const toggle = $(openFacet);
    event.preventDefault?.(); closeFacetPanels(); toggle.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (!openFacet || !event.target?.closest || event.target.closest('.facet')) return;
    closeFacetPanels();
  });
  $('open-filters').addEventListener('click', openFilterSheet);
  $('close-filter-sheet').addEventListener('click', () => { closeFilterSheet(); $('open-filters').focus(); });
  $('apply-filter-sheet').addEventListener('click', () => { closeFilterSheet(); $('filter-count').setAttribute('tabindex', '-1'); $('filter-count').focus(); });
  $('filter-sheet').addEventListener('close', () => closeFilterSheet());
  $('filter-sheet').addEventListener('click', event => { if (event.target === $('filter-sheet')) { closeFilterSheet(); $('open-filters').focus(); } });
  $('clear-sheet-filters').addEventListener('click', () => { if (isBusy() || !session.ledger) return; cancelSearch(); $('transaction-search').value = ''; resetActivityFilters(); render(); });
  window.matchMedia?.('(min-width: 761px)')?.addEventListener?.('change', event => { if (event.matches) closeFilterSheet(); });
  $('show-more').addEventListener('click', () => {
    if (isBusy() || !getListView()?.hasMore) return;
    const first = getListView().rows.length;
    listLimit += PAGE_ROWS; render();
    // Continue from the first newly shown row instead of jumping back to the top.
    const nextRow = getListView().rows[first];
    if (nextRow) reviewButtons.get(nextRow.activityId)?.focus();
  });
  $('transaction-search').addEventListener('input', scheduleSearch);
  $('clear-activity-filters').addEventListener('click', () => {
    if (isBusy() || !session.ledger) return;
    cancelSearch(); $('transaction-search').value = ''; resetActivityFilters(); render(); $('transaction-search').focus();
  });
  // Escape is the keyboard path back from a transaction, like the Back button.
  $('transaction-search').addEventListener('compositionstart', () => { composingSearch = true; cancelSearch(); });
  $('transaction-search').addEventListener('compositionend', () => { composingSearch = false; scheduleSearch(); });

  return {
    /** The list filters for the view reader, and whether they search every date. */
    filters() {
      const date = dateSearch();
      return {query:$('transaction-search').value, reviewOnly:$('review-only').checked, pendingOnly:$('pending-only').checked,
        types:[...activityFilters.types], categories:[...activityFilters.categories], sort:$('activity-sort').value || 'newest', grouping:$('activity-grouping').value || 'month',
        dateFrom:date?.from ?? '', dateTo:date?.to ?? '', amount:amountSearch(), limit:listLimit};
    },
    searchesEveryDate,
    render() { renderTransferMatchLink(); renderActivityList(); },
    applyFocus: applyQuickFocus,
    refresh() {
      const busy = isBusy();
      for (const button of reviewButtons.values()) button.disabled = busy;
      for (const button of decideButtons.values()) button.disabled = busy || !session.canEdit();
      refreshQuickReview();
      for (const id of FILTER_CONTROLS) $(id).disabled = busy || !session.ledger;
      for (const input of facetInputs()) input.disabled = busy || !session.ledger;
    },
    /** Show the first page of rows again. */
    firstPage() { listLimit = PAGE_ROWS; },
    resetFilters: resetActivityFilters,
    /** Only this category, for the same account and period. */
    showCategory(categoryId) { resetActivityFilters(); activityFilters.categories.add(categoryId); },
    cancelSearch,
    /** Drop a queued search; true when one was waiting, so the caller renders. */
    flushSearch() { const pending = searchTimer !== null; cancelSearch(); return pending; },
    /** The row's open button, to return focus after the detail closes. */
    rowButton: activityId => reviewButtons.get(activityId) ?? null,
    clear() {
      cancelSearch(); composingSearch = false;
      reviewButtons.clear(); decideButtons.clear();
      resetActivityFilters(); closeFacetPanels(); closeFilterSheet();
      for (const id of ['type-options', 'category-options', 'active-filter-chips']) $(id).replaceChildren();
      // An open inline decision belongs to the released ledger; its refresh must not outlive it.
      quickControls.length = 0;
      // Facet labels can name a category or count records; they go with the ledger.
      for (const id of ['type-facet-summary', 'category-facet-summary', 'date-facet-summary', 'amount-facet-summary', 'review-facet-count', 'pending-facet-count', 'filter-badge']) $(id).textContent = '';
      $('apply-filter-sheet').textContent = 'Show results';
      $('active-filters').hidden = true; $('show-more').hidden = true; $('filter-badge').hidden = true;
    }
  };
}
