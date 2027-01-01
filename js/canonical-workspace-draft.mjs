import { fail } from './app-error.mjs';
import { HISTORICAL_COLLECTIONS, prepareHistoricalReconciliation, prepareHistoricalSummaries } from './historical-monthly-summary.mjs';
import { applyFinancialEvent, applyFinancialEvents, applyReviewDecision, reverseReviewDecision, mergeDuplicateActivity, registerAccount, getEffectiveActivities } from './canonical-import.mjs';
import { persistenceDataClass } from './persistence-data-class.mjs';
import { canonicalizeJcs } from './transaction-protocol.mjs';
import { exactSignedDecimal } from './import-reconciliation.mjs';
import { applyPositionEvent } from './financial-position.mjs';
import { applyPlanningEvents, budgetRemovals } from './planning.mjs';
import { applyCategoryEvents } from './category-records.mjs';
import { applyRuleEvents, ruleTargets, filingCommands } from './rule-records.mjs';
import { fidelityPostingCommands, transferMatches } from './canonical-workspace-model.mjs';
import { describeStagedChanges } from './staged-changes.mjs';

const same = (a, b) => canonicalizeJcs(a) === canonicalizeJcs(b);
const changedOnly = (before, after, allowed) => {
	const left = { ...before }, right = { ...after };
	for (const key of allowed) { delete left[key]; delete right[key]; }
	return same(left, right);
};
function validImportRetry(before, after) {
  if (before.status !== 'needs-review' || !Array.isArray(before.retryAttempts) ||
    !Array.isArray(after.retryAttempts) || after.retryAttempts.length !== before.retryAttempts.length + 1 ||
    !before.retryAttempts.every((attempt, index) => same(attempt, after.retryAttempts[index])) ||
    !changedOnly(before, after, ['status', 'errorCode', 'counts', 'latestActivityDate', 'retryAttempts'])) return false;
  const attempt = after.retryAttempts.at(-1);
  return attempt.priorStatus === before.status && same(attempt.priorCounts, before.counts) &&
    attempt.status === after.status && same(attempt.counts, after.counts);
}
function validObservationRetry(before, after) {
  if (before.resolved || !['review', 'rejected'].includes(before.disposition) ||
    after.resolved !== false || !changedOnly(before, after, ['disposition', 'activityId', 'reasonCode'])) return false;
  return true;
}
export const workspaceDraftMethods = {
  preview(ledger) {
    if (this.busy || this.storage.lifecycle) fail('release-before-preview');
    this.validateLedger(ledger);
    this.pendingSave=null;this.recoveryOutcome=null;this.backupPreview=false;this.backupSource=null;this.restoreExpected=null;this.restoreFolderId=null;
    this.ledger = structuredClone(ledger);
    this.mode = 'preview'; this.store = null; this.dirty = false;
    this.unverified = false; this.needsReopen = false;
    this.baselineLedger = structuredClone(this.ledger);
    this.stagedHistory = [];
    this.savedEventCount = ledger.events.length;
  },

  // A category typed in a correction form is created in the same staged step.
  withNewCategory(newCategory, categoryId) {
    if (!newCategory) return { ledger: this.ledger, categoryId };
    const ledger = applyCategoryEvents(this.ledger, [{ type: 'define', commandId: crypto.randomUUID(), label: newCategory.label, parentId: newCategory.parentId ?? null, direction: newCategory.direction }]);
    return { ledger, categoryId: ledger.categoryEvents.at(-1).categoryId };
  },

  correct({ activityId, type, activityKind, categoryId, amountText, lifecycleStatus, postedDate, rationale, newCategory = null, transferAccountId = null }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (typeof rationale !== 'string' || !rationale.trim()) fail('correction-rationale-required');
    if (!['classification', 'category-correction', 'bank-correction', 'posting-status-correction'].includes(type)) fail('unsupported-workspace-correction');
    let ledger = this.ledger;
    if (type === 'category-correction') ({ ledger, categoryId } = this.withNewCategory(newCategory, categoryId));
    const command = { activityId, type, commandId: crypto.randomUUID(), evidence: { rationale: rationale.trim() } };
    if (type === 'classification') command.activityKind = activityKind;
    if (type === 'category-correction') command.categoryId = typeof categoryId === 'string' ? categoryId.trim() : categoryId;
    if (type === 'bank-correction') command.amountText = typeof amountText === 'string' ? amountText.trim() : amountText;
    if (type === 'posting-status-correction') { command.lifecycleStatus = lifecycleStatus; command.postedDate = postedDate; }
    const commands = [command];
    // Naming a transfer's other account rides with its classification. An
    // existing transfer that only gains an account needs no new classification.
    if (type === 'classification' && activityKind === 'transfer' && transferAccountId) {
      const current = getEffectiveActivities(ledger).find(activity => activity.activityId === activityId);
      // A link fixes the account. The row shows the other side's account, so a linked transfer sends it back unchanged.
      if (!current?.transferGroupId && transferAccountId !== current?.transferAccountId) {
        if (current?.activityKind === 'transfer') commands.length = 0;
        commands.push({ activityId, type: 'transfer-account', counterpartyAccountId: transferAccountId, commandId: crypto.randomUUID(), evidence: { rationale: rationale.trim() } });
      }
    }
    const next = applyFinancialEvents(ledger, commands);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  /** Inline review: one staged step that sets the type and, when it changes,
   * the category, and can confirm an unknown posting status as posted on
   * `postedDate`. Every command applies atomically, so a rejected category never
   * leaves a half-applied classification. The category is an ordinary category
   * correction and never a rule for later imports.
   * Keeping the current type, of any kind, adds no classification. */
  quickClassify({ activityId, activityKind, categoryId = null, rationale, newCategory = null, transferAccountId = null, linkActivityId = null, postedDate = null }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (typeof rationale !== 'string' || !rationale.trim()) fail('correction-rationale-required');
    const current = getEffectiveActivities(this.ledger).find(activity => activity.activityId === activityId && activity.active);
    if (!current) fail('unknown-activity');
    if (activityKind !== current.activityKind && !['income', 'spending', 'transfer', 'refund'].includes(activityKind)) fail('unsupported-classification');
    let ledger;
    ({ ledger, categoryId } = this.withNewCategory(newCategory, categoryId));
    if (categoryId !== null && (typeof categoryId !== 'string' || !categoryId.trim())) fail('category-required');
    const evidence = { rationale: rationale.trim() };
    const commands = [];
    // A classification event records its own category; carry the current one so
    // a type change alone never clears an existing category.
    if (current.activityKind !== activityKind) commands.push({ activityId, type: 'classification', activityKind, categoryId: current.categoryId ?? null, commandId: crypto.randomUUID(), evidence });
    if (categoryId !== null && categoryId.trim() !== current.categoryId) {
      commands.push({ activityId, type: 'category-correction', categoryId: categoryId.trim(), commandId: crypto.randomUUID(), evidence: { ...evidence } });
    }
    if (activityKind === 'transfer' && transferAccountId && !current.transferGroupId && transferAccountId !== current.transferAccountId) {
      commands.push({ activityId, type: 'transfer-account', counterpartyAccountId: transferAccountId, commandId: crypto.randomUUID(), evidence: { ...evidence } });
    }
    // Linking the other side: it becomes a transfer too, then the outgoing side links to the incoming one.
    if (activityKind === 'transfer' && linkActivityId) {
      const other = getEffectiveActivities(this.ledger).find(activity => activity.activityId === linkActivityId && activity.active) ?? fail('unknown-activity');
      if (other.activityKind !== 'transfer') commands.push({ activityId: linkActivityId, type: 'classification', activityKind: 'transfer', categoryId: null, commandId: crypto.randomUUID(), evidence: { ...evidence } });
      const outgoing = String(exactSignedDecimal(current)).startsWith('-') ? activityId : linkActivityId;
      commands.push({ activityId: outgoing, type: 'transfer-link', counterpartyActivityId: outgoing === activityId ? linkActivityId : activityId, commandId: crypto.randomUUID(), evidence: { ...evidence } });
    }
    // Confirming posted keeps the source dates; the event holds the confirmed posting date.
    if (postedDate !== null) {
      commands.push({ activityId, type: 'posting-status-correction', lifecycleStatus: 'posted', postedDate, commandId: crypto.randomUUID(), evidence: { ...evidence } });
    }
    if (!commands.length) return this.ledger;
    const next = applyFinancialEvents(ledger, commands);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  linkTransfer({ outgoingActivityId, counterpartyActivityId, rationale }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (typeof rationale !== 'string' || !rationale.trim()) fail('transfer-link-rationale-required');
    const next = applyFinancialEvent(this.ledger, {
      activityId: outgoingActivityId,
      type: 'transfer-link',
      counterpartyActivityId,
      commandId: crypto.randomUUID(),
      evidence: { rationale: rationale.trim() }
    });
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  /**
   * Match transfers: link each chosen pair of rows as one undoable step. Every
   * pair must still be a suggestion for the current ledger, and no row may be
   * in two pairs. An unclassified side becomes a transfer first, then the
   * money-out side links to the money-in side, as the inline decision does.
   */
  linkTransfers(pairs) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (!Array.isArray(pairs) || !pairs.length) fail('transfer-pair-unavailable');
    const {pairs: suggested, choices} = transferMatches(this.ledger);
    const offered = new Map([...suggested.map(pair => [pair.outgoing.activityId, [pair.incoming]]),
      ...choices.map(choice => [choice.outgoing.activityId, choice.candidates])]);
    const outgoing = new Map([...suggested.map(pair => [pair.outgoing.activityId, pair.outgoing]), ...choices.map(choice => [choice.outgoing.activityId, choice.outgoing])]);
    const used = new Set(), commands = [];
    for (const { outgoingActivityId, incomingActivityId } of pairs) {
      const out = outgoing.get(outgoingActivityId), into = offered.get(outgoingActivityId)?.find(item => item.activityId === incomingActivityId);
      if (!out || !into || used.has(out.activityId) || used.has(into.activityId)) fail('transfer-pair-unavailable');
      used.add(out.activityId); used.add(into.activityId);
      const days = Math.abs(Date.parse(out.effectiveDate) - Date.parse(into.effectiveDate)) / 86400000;
      const evidence = { rationale: `Linked in Match transfers: opposite amounts in two accounts, ${days === 1 ? '1 day' : `${days} days`} apart.` };
      for (const row of [out, into]) {
        if (row.activityKind !== 'transfer') commands.push({ activityId: row.activityId, type: 'classification', activityKind: 'transfer', categoryId: null, commandId: crypto.randomUUID(), evidence: { ...evidence } });
      }
      commands.push({ activityId: out.activityId, type: 'transfer-link', counterpartyActivityId: into.activityId, commandId: crypto.randomUUID(), evidence: { ...evidence } });
    }
    const next = applyFinancialEvents(this.ledger, commands);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return pairs.length;
  },

  reviewSource({ observationId, action, activityId = null, rationale, currency = null }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (typeof rationale !== 'string' || !rationale.trim()) fail('correction-rationale-required');
    const next = applyReviewDecision(this.ledger, { observationId, action, activityId, rationale: rationale.trim(), currency });
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return next;
  },

  mergeDuplicate({ duplicateActivityId, keepActivityId, rationale }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    const next=mergeDuplicateActivity(this.ledger,{duplicateActivityId,keepActivityId,rationale});
    this.stageCheckpoint();
    this.ledger=next;
    this.updateDirty();
    return next;
  },

  reverseSourceReview({ reviewDecisionId, rationale }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (typeof rationale !== 'string' || !rationale.trim()) fail('correction-rationale-required');
    const next = reverseReviewDecision(this.ledger, { reviewDecisionId, rationale: rationale.trim() });
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return next;
  },

  stageCheckpoint() {
    // Keep a complete immutable checkpoint. Import preparation can append to
    // collections other than accounts/events, so length-only undo would leave
    // orphaned observations, import runs or activities behind.
    this.stagedHistory.push(structuredClone(this.ledger));
  },

  stageCanonicalImport(proposal) {
    if (!this.canEdit()) fail('reopen-before-editing');
    this.validateLedger(proposal);
    const current = this.ledger;
    if (proposal.ledgerId !== current.ledgerId || proposal.createdAt !== current.createdAt ||
      persistenceDataClass('ledger', proposal) !== persistenceDataClass('ledger', current) ||
      proposal.version !== current.version || !same(proposal.accounts, current.accounts) ||
      Object.keys(HISTORICAL_COLLECTIONS).some(key => !same(proposal[key] ?? null, current[key] ?? null)) ||
      !same(proposal.positionEvents ?? [], current.positionEvents ?? []) ||
      !same(proposal.planningEvents ?? [], current.planningEvents ?? []) ||
      !same(proposal.categoryEvents ?? [], current.categoryEvents ?? []) ||
      !same(proposal.ruleEvents ?? [], current.ruleEvents ?? [])) fail('invalid-parsed-import');
    for (const key of ['activities', 'events']) {
      const before = current[key], after = proposal[key];
      if (!Array.isArray(after) || after.length < before.length ||
        !before.every((record, index) => same(record, after[index]))) fail('invalid-parsed-import');
    }
    if (!same(proposal.reviewDecisions, current.reviewDecisions) ||
      !Array.isArray(proposal.imports) || proposal.imports.length < current.imports.length ||
      !Array.isArray(proposal.observations) || proposal.observations.length < current.observations.length) fail('invalid-parsed-import');
    const retryRunIds = new Set();
    for (let index = 0; index < current.imports.length; index++) {
      const before = current.imports[index], after = proposal.imports[index];
      if (before.importRunId !== after.importRunId) fail('invalid-parsed-import');
      if (!same(before, after)) {
        if (!validImportRetry(before, after)) fail('invalid-parsed-import');
        retryRunIds.add(before.importRunId);
      }
    }
    const changedObservationIds = new Set();
    for (let index = 0; index < current.observations.length; index++) {
      const before = current.observations[index], after = proposal.observations[index];
      if (before.observationId !== after.observationId) fail('invalid-parsed-import');
      if (!same(before, after)) {
        if (!retryRunIds.has(before.importRunId) || !validObservationRetry(before, after)) fail('invalid-parsed-import');
        changedObservationIds.add(before.observationId);
      }
    }
    for (const observation of proposal.observations.slice(current.observations.length)) {
      changedObservationIds.add(observation.observationId);
    }
    for (const activity of proposal.activities.slice(current.activities.length)) {
      if (!proposal.observations.some(observation => observation.activityId === activity.activityId &&
        changedObservationIds.has(observation.observationId))) fail('invalid-parsed-import');
    }
    for (const event of proposal.events.slice(current.events.length)) {
      if (!changedObservationIds.has(event.sourceObservationId)) fail('invalid-parsed-import');
    }
    const addedRuns = proposal.imports.length - current.imports.length;
    if (addedRuns < 1 && retryRunIds.size < 1) fail('invalid-parsed-import');
    // Rules file the new activities in the same staged step as the import, and
    // the owner's Fidelity rule confirms a Fidelity row's Run Date as its posting date.
    const fresh = proposal.activities.slice(current.activities.length).map(activity => activity.activityId);
    const filing = fresh.length ? filingCommands(proposal, ruleTargets(proposal, { activityIds: fresh })) : [];
    const posting = fresh.length ? fidelityPostingCommands(proposal, fresh) : [];
    this.lastImportFiledCount = new Set(filing.map(command => command.activityId)).size;
    this.lastImportPostedCount = posting.length;
    const commands = [...filing, ...posting];
    const next = commands.length ? applyFinancialEvents(proposal, commands.map(command => ({ ...command, commandId: crypto.randomUUID() }))) : structuredClone(proposal);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  stageHistoricalSummaries({input, decisions, expectedLedger}) {
    this.assertHistoricalReviewCurrent(expectedLedger);
    const next = prepareHistoricalSummaries(expectedLedger, {input, decisions});
    return this.applyHistoryStage(next);
  },

  async stageHistoricalReconciliation({month, reason, evidence, expectedLedger, signal}) {
    if (signal?.aborted) fail('stale-historical-summary-review');
    this.assertHistoricalReviewCurrent(expectedLedger);
    const lifecycle = this.storage.lifecycle, store = this.store;
    const next = await prepareHistoricalReconciliation(expectedLedger, {month, reason, evidence});
    this.assertHistoricalReviewCurrent(expectedLedger);
    if (signal?.aborted || lifecycle !== this.storage.lifecycle || store !== this.store) fail('stale-historical-summary-review');
    return this.applyHistoryStage(next);
  },

  assertHistoricalReviewCurrent(expectedLedger) {
    // Owner direction (2026-11-25): migrate the first-generation workbook into
    // the private database. History staging follows the session's data class
    // like any other edit; the ledger's class is checked when it is opened.
    if (!this.canEdit()) fail('reopen-before-editing');
    if (this.ledger !== expectedLedger) fail('stale-historical-summary-review');
  },

  applyHistoryStage(next) {
    if (next === this.ledger) return next;
    this.validateLedger(next);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return next;
  },

  addAccount({ institutionId, accountType, displayName, currency }) {
    if (!this.canEdit()) fail('reopen-before-editing');
    const next = registerAccount(this.ledger, { institutionId, accountType, displayName, currency });
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  recordPosition(command) {
    return this.recordPositions([command]);
  },

  recordPositions(commands) {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (!Array.isArray(commands) || !commands.length) fail('invalid-position-command');
    let next = this.ledger;
    for (const command of commands) next = applyPositionEvent(next, { ...command, commandId: command.commandId ?? crypto.randomUUID() });
    this.validateLedger(next);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  /**
   * Stage category records as one undoable step. A category that is deleted,
   * or becomes a subcategory, also loses its budgets from `month` on.
   */
  manageCategories(commands, month) {
    if (!this.canEdit()) fail('reopen-before-editing');
    const list = (Array.isArray(commands) ? commands : [commands]).map(command => ({ ...command, commandId: crypto.randomUUID() }));
    let next = applyCategoryEvents(this.ledger, list);
    const ended = list.filter(command => command.type === 'delete' || (command.categoryId && command.parentId)).map(command => command.categoryId);
    const removals = ended.flatMap(categoryId => budgetRemovals(next, categoryId, month));
    if (removals.length) next = applyPlanningEvents(next, removals.map(command => ({ ...command, commandId: crypto.randomUUID() })));
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  /** Stage rule records as one undoable step. Saving a rule never changes a transaction. */
  manageRules(commands) {
    if (!this.canEdit()) fail('reopen-before-editing');
    const list = (Array.isArray(commands) ? commands : [commands]).map(command => ({ ...command, commandId: crypto.randomUUID() }));
    const next = applyRuleEvents(this.ledger, list);
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  /**
   * File every transaction that needs review by the chosen rules, or by all
   * rules when `ruleIds` is null, as one undoable step. Returns how many were filed.
   */
  applyRules(ruleIds = null) {
    if (!this.canEdit()) fail('reopen-before-editing');
    const commands = filingCommands(this.ledger, ruleTargets(this.ledger), ruleIds);
    if (!commands.length) fail('no-rule-matches');
    const next = applyFinancialEvents(this.ledger, commands.map(command => ({ ...command, commandId: crypto.randomUUID() })));
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return new Set(commands.map(command => command.activityId)).size;
  },

  /** Stage one or more planning records as one undoable step. */
  recordPlanning(commands) {
    if (!this.canEdit()) fail('reopen-before-editing');
    const list = Array.isArray(commands) ? commands : [commands];
    const next = applyPlanningEvents(this.ledger, list.map(command => ({ ...command, commandId: crypto.randomUUID() })));
    this.stageCheckpoint();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  undoLastStagedChange() {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (!this.stagedHistory.length) fail('no-staged-changes');
    const previous = this.stagedHistory.at(-1);
    const next = structuredClone(previous);
    this.validateLedger(next);
    this.stagedHistory.pop();
    this.ledger = next;
    this.updateDirty();
    return this.ledger;
  },

  revertAllStagedChanges() {
    if (!this.canEdit()) fail('reopen-before-editing');
    if (!this.stagedHistory.length || !this.baselineLedger) fail('no-staged-changes');
    this.ledger = structuredClone(this.baselineLedger);
    this.stagedHistory = [];
    this.dirty = false;
    return this.ledger;
  },

  /** What each unsaved step changed, oldest first, for the save bar's list. Reads only. */
  stagedChanges() {
    return describeStagedChanges(this.stagedHistory, this.ledger);
  }

};

export const workspaceDraftCommands = Object.freeze([
	'preview', 'correct', 'quickClassify', 'linkTransfer', 'linkTransfers', 'reviewSource', 'reverseSourceReview', 'mergeDuplicate',
	'stageCanonicalImport', 'stageHistoricalSummaries', 'stageHistoricalReconciliation',
	'addAccount', 'recordPosition', 'recordPositions', 'manageCategories', 'manageRules', 'applyRules', 'recordPlanning',
	'undoLastStagedChange', 'revertAllStagedChanges', 'stagedChanges'
]);
