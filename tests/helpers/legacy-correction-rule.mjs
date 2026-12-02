// Builds the correction rules that earlier builds saved. The app no longer makes
// them, but saved ledgers keep them and the replay must still apply each one up
// to its retirement boundary. A helper-written ledger is what an earlier build
// would have saved, and it passes the unchanged validation.
import {applyFinancialEvent, applyFinancialEvents, validateKnownLedger} from '../../js/canonical-import.mjs';
import {canonicalizeJcs} from '../../js/transaction-protocol.mjs';

const ruleKey = activity => ({accountId:activity.accountId, institutionId:activity.institutionId, currency:activity.currency,
	normalizedDescription:activity.normalizedDescription ?? activity.sourceDescription, sourceAction:activity.sourceAction});

// The earlier build's rule: version 1 when the command had no createRule, else
// version 2 with the owner's choice. An enabled rule keeps its exact-key peers.
function legacyRule(ledger, activityId, createRule) {
	const activity = ledger.activities.find(item => item.activityId === activityId), key = ruleKey(activity);
	const enabled = Boolean(key.normalizedDescription.trim()) && createRule !== false;
	const same = canonicalizeJcs(key);
	const existingActivityIds = enabled ? ledger.activities.filter(prior => canonicalizeJcs(ruleKey(prior)) === same).map(prior => prior.activityId) : [activityId];
	return createRule === undefined ? {version:1, enabled, key, existingActivityIds} : {version:2, requested:createRule, enabled, key, existingActivityIds};
}

/** applyFinancialEvents as an earlier build ran it: each category correction carries its old prospective rule. */
export function applyLegacyEvents(ledger, commands, options = {}) {
	let next = ledger;
	for (const {createRule, ...command} of commands) {
		const before = next;
		next = applyFinancialEvents(next, [command], options);
		if (command.type !== 'category-correction') continue;
		const events = [...next.events];
		events[events.length - 1] = {...events.at(-1), prospectiveRule:legacyRule(before, command.activityId, createRule)};
		next = {...next, events};
		validateKnownLedger(next);
	}
	return next;
}

/** applyFinancialEvent as an earlier build ran it. */
export const applyLegacyEvent = (ledger, command, options = {}) => applyLegacyEvents(ledger, [command], options);
