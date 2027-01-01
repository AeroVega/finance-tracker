/* Transaction detail: one activity's source evidence, audit history, the
   correction form and the transfer link. A correction appends an event and
   never changes the original bank row.
   The workspace controller owns the session and rendering; this module owns
   the selected activity and the unfinished correction form. */
import { fail } from './app-error.mjs';
import { isCalendarDate } from './import-reconciliation.mjs';
import { duplicateActivityCandidates } from './canonical-import.mjs';
import { getWorkspaceActivity } from './canonical-workspace-model.mjs';

const DETAIL_FIELDS = ['classification', 'transfer-account', 'category', 'category-new-name', 'category-new-parent', 'amount', 'posting-status', 'posting-date', 'correction-rationale', 'transfer-counterparty', 'transfer-link-rationale'];
const DETAIL_CONTROLS = ['correction-type', 'classification', 'transfer-account', 'category', 'category-new-name', 'category-new-parent', 'category-rule', 'amount', 'posting-status', 'correction-rationale', 'transfer-counterparty', 'transfer-link-rationale'];

export function mountTransactionDetail({$, node, document, window, pages, session, render, refresh, announce, action, addOptions, catalog, isBusy, returnFocus,
  startRuleFrom, money, label, categoryLabel, transferPath, reviewReason, recordedLabel, evidenceDetails, getEffectiveActivities, exactSignedDecimal,
  typeName, categoryName, directionFor, fillCategorySelect, fillParentSelect, chosenCategory, accountName, otherAccounts, newCategoryValue:NEW_CATEGORY}) {
  let selectedActivity = null, detailEditorBaseline = null, detailActivity = null, detailNoteEdited = false;
  const detailCategory = () => chosenCategory($('category'), $('category-new-name'), $('category-new-parent'), directionFor(detailActivity?.activityKind));
  function detailNote() {
    const a = detailActivity;
    if (!a) return '';
    const type = $('correction-type').value;
    if (type === 'classification') {
      const next = $('classification').value;
      const named = next === 'transfer' && !a.transferGroupId && $('transfer-account').value && $('transfer-account').value !== (a.transferAccountId ?? '')
        ? ` Other account: ${accountName($('transfer-account').value)}.` : '';
      return next === a.activityKind ? named.trim() : `Changed classification from ${typeName(a.activityKind)} to ${typeName(next)}.` + named;
    }
    if (type === 'category-correction') {
      const next = detailCategory();
      return !next.text || (next.categoryId && next.categoryId === a.categoryId) ? '' : `Changed category from ${categoryName(a.categoryId)} to ${next.newCategory ? 'new category ' + next.text : next.text}.`;
    }
    if (type === 'bank-correction') {
      const next = $('amount').value.trim();
      return !/^-?\d+(\.\d+)?$/.test(next) || next === a.amountText ? '' : `Corrected amount from ${money(a.amountText, a.currency)} to ${money(next, a.currency)}.`;
    }
    const status = $('posting-status').value, date = $('posting-date').value;
    if (status === a.lifecycleStatus && (status !== 'posted' || date === (a.postedDate || ''))) return '';
    return status === 'posted' ? `Confirmed as posted${isCalendarDate(date) ? ' on ' + date : ''}.` : `Confirmed posting status as ${status}.`;
  }
  function suggestDetailNote() {
    if (!detailNoteEdited) $('correction-rationale').value = detailNote();
    refresh();
  }
  const detailEditorValues = () => DETAIL_FIELDS.map(id => $(id).value);
  const hasUnfinishedDetail = () => selectedActivity !== null && detailEditorBaseline !== null &&
    detailEditorValues().some((value, index) => value !== detailEditorBaseline[index]);
  const confirmDiscardDetail = () => !hasUnfinishedDetail() || window.confirm('Discard the unfinished transaction edit? Unsaved changes and the original bank rows will stay unchanged.');
  function inspectActivity(activityId) {
    if (isBusy()) return;
    if (selectedActivity === activityId) {
      pages.openDetail(); refresh(); $('detail-title').focus(); return;
    }
    if (!confirmDiscardDetail()) return;
    showDetail(activityId);
  }
  function showDetail(activityId, {navigate = true} = {}) {
    const detail = getWorkspaceActivity(session.ledger, activityId);
    if (!detail) return;
    const switched = activityId !== selectedActivity;
    selectedActivity = activityId;
    const activity = detail.activity;
    pages.openDetail({navigate});
    $('detail-title').textContent = activity.sourceDescription;
    $('detail-description').textContent = `${detail.account.displayName} · ${activity.effectiveDate || 'Unknown date'} · ${label(activity.lifecycleStatus)} · ${label(activity.activityKind)}${activity.activityKind === 'transfer' ? ' (' + transferPath({...activity, accountName:detail.account.displayName}) + ')' : ''} · ${activity.categoryId ? categoryLabel(activity.categoryId) : 'No category'}${activity.reviewReasons?.length ? '. Needs review: ' + activity.reviewReasons.map(reviewReason).join(', ') : ''}`;
    $('detail-amount').textContent = money(activity.amountText, activity.currency);
    const transferPanel = $('transfer-link-panel');
    transferPanel.hidden = true;
    $('transfer-link-status').textContent = '';
    $('transfer-counterparty').replaceChildren();
    $('transfer-link-rationale').value = '';
    if (activity.transferGroupId && activity.transferCounterpartyActivityId) {
      const counterpart = getWorkspaceActivity(session.ledger, activity.transferCounterpartyActivityId);
      if (counterpart) {
        const from = activity.transferRole === 'outgoing' ? detail.account.displayName : counterpart.account.displayName;
        const to = activity.transferRole === 'incoming' ? detail.account.displayName : counterpart.account.displayName;
        $('transfer-link-status').textContent = `Verified relationship: ${from} → ${to}. Both original activities and source evidence remain unchanged.`;
        transferPanel.hidden = false;
      }
    } else if (activity.activityKind === 'transfer' && activity.amountText?.startsWith('-')) {
      const amount = activity.amountText.slice(1);
      const candidates = getEffectiveActivities(session.ledger).filter(candidate => candidate.active &&
        candidate.activityKind === 'transfer' &&
        candidate.currency === activity.currency && candidate.accountId !== activity.accountId &&
        (!activity.transferAccountId || candidate.accountId === activity.transferAccountId) &&
        !candidate.transferGroupId && exactSignedDecimal(candidate) === amount);
      const accountById = new Map(session.ledger.accounts.map(account => [account.accountId, account]));
      const placeholder = node('option', 'Choose the matching incoming activity');
      placeholder.value = '';
      $('transfer-counterparty').append(placeholder);
      for (const candidate of candidates) {
        const account = accountById.get(candidate.accountId);
        const option = node('option', `${account?.displayName || 'Other account'} · ${candidate.effectiveDate || 'Unknown date'} · ${candidate.sourceDescription}`);
        option.value = candidate.activityId;
        $('transfer-counterparty').append(option);
      }
      $('transfer-link-status').textContent = candidates.length
        ? `Found ${candidates.length} exact-amount incoming candidate(s) in another account. Review the date and description, then choose the matching activity. No pair is linked automatically.`
        : 'No exact-amount incoming candidate is currently available. Both activities must be classified as transfers, in different accounts, with the same currency and opposite equal amounts.';
      transferPanel.hidden = false;
    }
    const duplicates=duplicateActivityCandidates(session.ledger,activityId);
    $('duplicate-panel').hidden=duplicates.length===0;
    addOptions($('duplicate-keep'),duplicates.map(a=>[a.activityId,
      `${a.effectiveDate} · ${a.sourceDescription} · ${money(exactSignedDecimal(a),a.currency)} · ${a.transferGroupId?'Already linked transfer':label(a.activityKind)} · Imported ${recordedLabel(a.createdAt)}`]),'', 'Choose the transaction to keep');
    $('detail-source').replaceChildren();
    for (const observation of detail.observations) {
      const source = node('article', undefined, 'review-item');
      source.append(node('strong', observation.candidate.sourceDescription || 'Source observation'),
        node('p', `Source row ${observation.rowOrdinal} · ${label(observation.disposition)} · ${observation.candidate.effectiveDate || 'Unknown date'}`, 'review-meta'));
      const run = detail.imports.find(item => item.importRunId === observation.importRunId);
      if (run) source.append(node('p', `Declared coverage: ${run.declaredCoverage.start} to ${run.declaredCoverage.end} · import ${label(run.status)}`, 'review-meta'));
      source.append(evidenceDetails('Inspect original source evidence', () => observation));
      $('detail-source').append(source);
    }
    if (!detail.observations.length) $('detail-source').append(node('p', 'No linked source observation is available.'));
    $('detail-history').replaceChildren();
    const historyEvents = [...detail.events];
    const transferEvent = session.ledger.events.find(event => event.eventType === 'transfer-link' &&
      (event.activityId === activity.activityId || event.counterpartyActivityId === activity.activityId));
    if (transferEvent && !historyEvents.some(event => event.eventId === transferEvent.eventId)) historyEvents.push(transferEvent);
    for (const event of historyEvents) {
      const entry = node('article', undefined, 'history-item');
      entry.append(node('strong', label(event.eventType)), node('p', `Recorded ${recordedLabel(event.recordedAt)}`, 'review-meta'));
      if (event.eventType === 'classification') entry.append(node('p', `${label(event.priorActivityKind)} → ${label(event.activityKind)}`));
      if (event.eventType === 'category-correction') {
        const priorName = event.priorCategoryId ? categoryLabel(event.priorCategoryId) : 'No category';
        const nextName = event.categoryId ? categoryLabel(event.categoryId) : 'No category';
        entry.append(node('p', `${priorName} → ${nextName}`));
        const rule = event.prospectiveRule;
        entry.append(node('p', rule?.enabled ? 'Applies to later imports with the same description.' : rule?.version === 2 && rule.requested ? 'Rule requested, but this description is empty, so it applies to this transaction only.' : rule?.version === 2 ? 'This transaction only. No rule for later imports.' : 'This transaction only.', 'field-help'));
      }
      if (event.eventType === 'posting-status-correction') entry.append(node('p',
        `${label(event.priorValues.lifecycleStatus)} (${event.priorValues.postedDate || 'no posting date'}) → ${label(event.proposedValues.lifecycleStatus)} (${event.proposedValues.postedDate || 'no posting date'})`));
      if (event.eventType === 'transfer-link') {
        const source = getWorkspaceActivity(session.ledger, event.activityId);
        const target = getWorkspaceActivity(session.ledger, event.counterpartyActivityId);
        entry.append(node('p', `${source?.account.displayName || 'Source account'} → ${target?.account.displayName || 'Destination account'} · ${money(source?.activity.amountText, source?.activity.currency)}`));
      }
      const rationale = event.evidence?.rationale || event.evidence?.reason;
      if (typeof rationale === 'string') entry.append(node('p', rationale));
      entry.append(evidenceDetails('Inspect audit record', () => event));
      $('detail-history').append(entry);
    }
    if (detail.reviewDecisions.length) $('detail-history').append(evidenceDetails('Inspect source review decisions', () => detail.reviewDecisions));
    if (!detail.events.length && !detail.reviewDecisions.length) $('detail-history').append(node('p', 'No corrections recorded.'));
    const classification = $('classification');
    for (const option of [...(classification.children || [])]) {
      if (option.dataset?.activityKind) option.remove?.();
    }
    if (!['income', 'spending', 'transfer', 'unclassified'].includes(activity.activityKind)) {
      const custom = node('option', label(activity.activityKind));
      custom.value = activity.activityKind;
      custom.dataset.activityKind = 'true';
      if (typeof classification.prepend === 'function') classification.prepend(custom);
      else classification.children = [custom, ...(classification.children || [])];
    }
    classification.value = activity.activityKind;
    addOptions($('transfer-account'), otherAccounts(activity), activity.transferAccountId ?? '', 'Choose an account');
    fillCategorySelect($('category'), directionFor(activity.activityKind), activity.categoryId);
    $('category').value = activity.categoryId && !catalog().retired(activity.categoryId) ? activity.categoryId : '';
    fillParentSelect($('category-new-parent'), directionFor(activity.activityKind)); $('category-new-name').value = '';
    $('amount').value = activity.amountText || '';
    $('posting-status').value = ['posted', 'pending', 'unknown'].includes(activity.lifecycleStatus) ? activity.lifecycleStatus : 'unknown';
    $('posting-date').value = activity.postedDate || '';
    if (activity.lifecycleStatus === 'unknown') $('correction-type').value = 'posting-status-correction';
    else if (switched) $('correction-type').value = 'classification';
    // A transfer takes no category, so its category correction is not offered.
    $('correction-type-category').disabled = activity.activityKind === 'transfer';
    if (activity.activityKind === 'transfer' && $('correction-type').value === 'category-correction') $('correction-type').value = 'classification';
    $('correction-rationale').value = ''; $('category-rule').checked = false;
    detailActivity = activity; detailNoteEdited = false;
    detailEditorBaseline = detailEditorValues();
    correctionFields();
  refresh(); if (pages.current === 'activity-detail') $('detail-title').focus();
  }
  function correctionFields() {
    const type = $('correction-type').value;
    $('classification-field').hidden = type !== 'classification';
    $('transfer-account-field').hidden = type !== 'classification' || $('classification').value !== 'transfer' || Boolean(detailActivity?.transferGroupId);
    $('category-field').hidden = type !== 'category-correction';
    $('category-rule-field').hidden = type !== 'category-correction';
    $('category-new-fields').hidden = type !== 'category-correction' || $('category').value !== NEW_CATEGORY;
    $('amount-field').hidden = type !== 'bank-correction';
    $('posting-status-field').hidden = type !== 'posting-status-correction';
    const postingDate = type === 'posting-status-correction' && $('posting-status').value === 'posted';
    $('posting-date-field').hidden = !postingDate;
    $('posting-date').required = postingDate;
    suggestDetailNote();
  }
  action('link-transfer', 'Recording and validating this transfer relationship locally.', async () => {
    session.linkTransfer({ outgoingActivityId: selectedActivity, counterpartyActivityId: $('transfer-counterparty').value, rationale: $('transfer-link-rationale').value });
    render(); showDetail(selectedActivity);
    announce('Transfer activities linked with an auditable relationship. Save changes to persist the link.', 'success');
  });
  action('merge-duplicate','Checking and resolving the duplicate locally.',async()=>{
    const keepActivityId=$('duplicate-keep').value;
    if(!confirmDiscardDetail()) return;
    session.mergeDuplicate({duplicateActivityId:selectedActivity,keepActivityId,rationale:'Confirmed by user as a duplicate of the selected transaction.'});
    render();showDetail(keepActivityId);
    announce('Duplicate resolved. Both source records are retained. Undo or Save changes.', 'success');
  });
  $('duplicate-keep').addEventListener('change',refresh);
  action('stage-correction', 'Checking your correction locally.', async () => {
    const category = detailCategory();
    if ($('correction-type').value === 'category-correction' && $('category').value === NEW_CATEGORY && !category.newCategory) fail('category-name-required');
    session.correct({ activityId: selectedActivity, type: $('correction-type').value, activityKind: $('classification').value, transferAccountId: $('classification').value === 'transfer' ? $('transfer-account').value || null : null, categoryId: category.categoryId, newCategory: category.newCategory, amountText: $('amount').value,
      lifecycleStatus: $('posting-status').value, postedDate: $('posting-status').value === 'posted' ? $('posting-date').value : null, rationale: $('correction-rationale').value,
    });
    if ($('correction-type').value === 'category-correction' && $('category-rule').checked) {
      const activityId = selectedActivity;
      selectedActivity = null; detailEditorBaseline = null; detailActivity = null;
      startRuleFrom(activityId);
      return;
    }
    render(); showDetail(selectedActivity);
    announce(session.mode === 'preview' ? 'Correction added to this local preview only. Source evidence is unchanged.' : 'Correction applied. The original bank row is unchanged. Save changes to keep it.', 'success');
  });
  $('correction-form').addEventListener('submit', event => event.preventDefault());
  $('close-detail').addEventListener('click', () => {
    if (isBusy() || !confirmDiscardDetail()) return;
    pages.closeDetail();
    returnFocus(selectedActivity);
    selectedActivity = null; detailEditorBaseline = null; detailActivity = null; refresh();
  });
  $('correction-type').addEventListener('change', correctionFields);
  $('posting-status').addEventListener('change', correctionFields);
  $('posting-date').addEventListener('input', refresh);
  $('correction-rationale').addEventListener('input', () => { detailNoteEdited = true; refresh(); });
  $('category').addEventListener('change', correctionFields);
  $('classification').addEventListener('change', correctionFields);
  $('transfer-account').addEventListener('change', suggestDetailNote);
  for (const id of ['classification', 'category', 'category-new-name', 'category-new-parent', 'amount', 'posting-date', 'category-rule']) {
    $(id).addEventListener('input', suggestDetailNote); $(id).addEventListener('change', suggestDetailNote);
  }
  $('transfer-counterparty').addEventListener('change', refresh);
  $('transfer-link-rationale').addEventListener('input', refresh);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || pages.current !== 'activity-detail' || $('close-detail').disabled) return;
    if (event.target?.closest?.('select')) return;
    event.preventDefault(); $('close-detail').click();
  });

  return {
    inspect: inspectActivity,
    show: showDetail,
    /** Show the selected activity again after the ledger changed, if it still exists. */
    reshow() {
      if (!selectedActivity || !session.ledger) return;
      if (!getEffectiveActivities(session.ledger).some(item => item.activityId === selectedActivity)) {
        pages.closeDetail();
        selectedActivity = null; detailEditorBaseline = null; detailActivity = null;
        return;
      }
      showDetail(selectedActivity, {navigate:false});
    },
    hasUnfinished: hasUnfinishedDetail,
    /** True when there is no unfinished edit, or the owner agrees to discard it. */
    confirmDiscard: confirmDiscardDetail,
    /** Show the form fields the chosen correction type needs. */
    showFields: correctionFields,
    refresh(editable) {
      const busy = isBusy();
      $('link-transfer').disabled = busy || !editable || !selectedActivity || !$('transfer-counterparty').value || !$('transfer-link-rationale').value.trim();
      $('merge-duplicate').disabled=busy||!editable||!selectedActivity||$('duplicate-panel').hidden||!$('duplicate-keep').value;
      $('duplicate-keep').disabled=!editable;
      $('close-detail').disabled = busy;
      for (const id of DETAIL_CONTROLS) $(id).disabled = !editable;
      const postingCorrection = $('correction-type').value === 'posting-status-correction';
      $('posting-date').disabled = !editable || !postingCorrection || $('posting-status').value !== 'posted';
      const missingNewCategory = $('correction-type').value === 'category-correction' && $('category').value === NEW_CATEGORY && !$('category-new-name').value.trim();
      $('stage-correction').disabled = !editable || !selectedActivity || !$('correction-rationale').value.trim() ||
        missingNewCategory ||
        ($('correction-type').value === 'classification' && $('classification').value === 'transfer' && !detailActivity?.transferGroupId && !$('transfer-account').value) ||
        (postingCorrection && $('posting-status').value === 'posted' && !isCalendarDate($('posting-date').value));
    },
    /** Forget the selected activity; clearValues also empties the form. */
    reset({clearValues = false} = {}) {
      selectedActivity = null; detailEditorBaseline = null; detailActivity = null;
      if (clearValues) for (const id of DETAIL_FIELDS) $(id).value = '';
      $('duplicate-keep').replaceChildren();$('duplicate-keep').value='';$('duplicate-panel').hidden=true;
    }
  };
}
