/* Lean ledger v1 record encoding (prototype, ADR-012). A pure, lossless
   transform between the canonical ledger and a smaller stored shape:

   - An activity created from an observation repeats that observation's parsed
     `candidate`. The encoding stores the observation's position and only the
     fields that differ.
   - An observation's `candidate` repeats fields the observation already holds.
     The encoding drops each repeated field and records which ones it dropped.

   Nothing is inferred from domain rules: every dropped value is an exact copy
   of a value that stays stored, so decoding restores the ledger exactly.
   `encodeLeanLedger` checks this by decoding its own output before returning.
   Storage, compression and retention are separate questions; see
   docs/ARCHITECTURE_DECISIONS.md#adr-012-lean-ledger-v1-storage-redesign. */
import { fail } from './app-error.mjs';
import { canonicalizeJcs } from './transaction-protocol.mjs';

export const LEAN_LEDGER_ENCODING = 'lean-ledger-v1-records-draft';
// Observation fields a candidate may repeat. The bit position is the field's index.
const SHARED = Object.freeze(['sourceFields', 'rowOrdinal', 'physicalLine', 'sourceRecordId', 'sourceRowFingerprint', 'accountId', 'institutionId']);
const same = (a, b) => canonicalizeJcs(a) === canonicalizeJcs(b);

function encodeObservation(observation) {
	const candidate = observation.candidate;
	if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return observation;
	let mask = 0;
	const rest = {...candidate};
	SHARED.forEach((key, bit) => {
		if (Object.hasOwn(candidate, key) && Object.hasOwn(observation, key) && same(candidate[key], observation[key])) { delete rest[key]; mask |= 1 << bit; }
	});
	return mask ? {...observation, candidate:rest, leanShared:mask} : observation;
}
function decodeObservation(stored) {
	if (!Object.hasOwn(stored, 'leanShared')) return stored;
	const {leanShared, ...observation} = stored, candidate = {...observation.candidate};
	SHARED.forEach((key, bit) => { if (leanShared & (1 << bit)) candidate[key] = observation[key]; });
	return {...observation, candidate};
}

function encodeActivity(activity, observations, positions) {
	const index = positions.get(activity.activityId);
	if (index === undefined) return activity;
	const candidate = observations[index].candidate, differs = {}, absent = [];
	for (const [key, value] of Object.entries(activity)) {
		if (key === 'activityId') continue;
		if (!Object.hasOwn(candidate, key) || !same(value, candidate[key])) differs[key] = value;
	}
	for (const key of Object.keys(candidate)) if (!Object.hasOwn(activity, key)) absent.push(key);
	return {leanFrom:index, ...differs, ...(absent.length ? {leanAbsent:absent} : {})};
}
function decodeActivity(stored, observations) {
	if (!Object.hasOwn(stored, 'leanFrom')) return stored;
	const {leanFrom, leanAbsent = [], ...differs} = stored;
	const observation = observations[leanFrom] ?? fail('invalid-canonical-ledger');
	const activity = {...observation.candidate, activityId:observation.activityId, ...differs};
	for (const key of leanAbsent) delete activity[key];
	return activity;
}

/** The ledger in the lean record shape. Throws if the shape would not decode to the same ledger. */
export function encodeLeanLedger(ledger) {
	const observations = ledger.observations.map(encodeObservation);
	// Each activity refers to the first observation that created it.
	const positions = new Map();
	ledger.observations.forEach((observation, index) => {
		if (observation.activityId && observation.disposition === 'created' && observation.candidate && !positions.has(observation.activityId)) positions.set(observation.activityId, index);
	});
	const encoded = {...ledger, leanEncoding:LEAN_LEDGER_ENCODING, observations, activities:ledger.activities.map(activity => encodeActivity(activity, ledger.observations, positions))};
	if (canonicalizeJcs(decodeLeanLedger(encoded)) !== canonicalizeJcs(ledger)) fail('invalid-canonical-ledger');
	return encoded;
}

/** The canonical ledger from its lean record shape. */
export function decodeLeanLedger(encoded) {
	if (encoded?.leanEncoding !== LEAN_LEDGER_ENCODING) fail('invalid-canonical-ledger');
	const {leanEncoding, ...ledger} = encoded;
	const observations = ledger.observations.map(decodeObservation);
	return {...ledger, observations, activities:ledger.activities.map(activity => decodeActivity(activity, observations))};
}
