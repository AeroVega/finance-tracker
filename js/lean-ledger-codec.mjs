// @ts-check
/* Lean ledger v1 snapshot encoding (ADR-012, docs/LEAN_LEDGER_STORAGE.md).

   Two pure steps between the canonical ledger and the stored bytes:

   1. Records. A lossless transform to a smaller JSON shape:
      - An activity created from an observation repeats that observation's parsed
        `candidate`. The encoding stores the observation's position and only the
        fields that differ.
      - An observation's `candidate` repeats fields the observation already holds.
        The encoding drops each repeated field and records which ones it dropped.
      - A review decision's `existingEventIds` lists every event ID at the time of
        the decision. Events are append-only, so the list is the start of
        `events`. The encoding stores its length. A list that is not the start of
        `events` is stored whole.
      Nothing is inferred from domain rules: every dropped value can be copied
      back from values that stay stored, so decoding restores the ledger exactly.
      `encodeLeanLedger` checks this by decoding its own output before returning.
   2. Compression. The canonical JSON of the records, gzipped with the browser's
      `CompressionStream`. Decompression stops at `LEAN_LEDGER_LIMITS.recordBytes`. */
import { fail } from './app-error.mjs';
import { canonicalizeJcs } from './transaction-protocol.mjs';
import { utf8ByteLength } from './utf8-length.mjs';

export const LEAN_LEDGER_ENCODING = 'lean-ledger-v1-records-2';
// Snapshots and backups written before `leanEventCount`. Read only. A build that
// knows only this value refuses the newer one instead of dropping the lists.
const FIRST_ENCODING = 'lean-ledger-v1-records';
// Derivations are in docs/LEAN_LEDGER_STORAGE.md#limits.
export const LEAN_LEDGER_LIMITS = Object.freeze({storedBytes:5_000_000, recordBytes:32 * 1024 * 1024});
// Observation fields a candidate may repeat. The bit position is the field's index.
const SHARED = Object.freeze(['sourceFields', 'rowOrdinal', 'physicalLine', 'sourceRecordId', 'sourceRowFingerprint', 'accountId', 'institutionId']);
const MAX_SHARED_MASK = (1 << SHARED.length) - 1;
const plainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => canonicalizeJcs(a) === canonicalizeJcs(b);
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', {fatal:true});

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
	if (!plainObject(stored)) fail('invalid-canonical-ledger');
	if (!Object.hasOwn(stored, 'leanShared')) return stored;
	const {leanShared, ...observation} = stored;
	if (!Number.isSafeInteger(leanShared) || leanShared < 0 || leanShared > MAX_SHARED_MASK || !plainObject(observation.candidate)) fail('invalid-canonical-ledger');
	const candidate = {...observation.candidate};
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
	if (!plainObject(stored)) fail('invalid-canonical-ledger');
	if (!Object.hasOwn(stored, 'leanFrom')) return stored;
	const {leanFrom, leanAbsent = [], ...differs} = stored;
	if (!Number.isSafeInteger(leanFrom) || leanFrom < 0 || leanFrom >= observations.length) fail('invalid-canonical-ledger');
	if (!Array.isArray(leanAbsent) || leanAbsent.some(key => typeof key !== 'string')) fail('invalid-canonical-ledger');
	const observation = observations[leanFrom];
	if (!plainObject(observation) || !plainObject(observation.candidate)) fail('invalid-canonical-ledger');
	const activity = {...observation.candidate, activityId:observation.activityId, ...differs};
	for (const key of leanAbsent) delete activity[key];
	return activity;
}

function encodeDecision(decision, events) {
	const ids = decision.existingEventIds;
	if (!Array.isArray(ids) || ids.length > events.length || !ids.every((id, index) => id === events[index].eventId)) return decision;
	const {existingEventIds, ...rest} = decision;
	return {...rest, leanEventCount:ids.length};
}
function decodeDecision(stored, events) {
	if (!plainObject(stored)) fail('invalid-canonical-ledger');
	if (!Object.hasOwn(stored, 'leanEventCount')) return stored;
	const {leanEventCount, ...decision} = stored;
	if (!Number.isSafeInteger(leanEventCount) || leanEventCount < 0 || !Array.isArray(events) || leanEventCount > events.length || Object.hasOwn(decision, 'existingEventIds')) fail('invalid-canonical-ledger');
	return {...decision, existingEventIds:events.slice(0, leanEventCount).map(event => plainObject(event) ? event.eventId : fail('invalid-canonical-ledger'))};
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
	if (Array.isArray(ledger.reviewDecisions)) encoded.reviewDecisions = ledger.reviewDecisions.map(decision => encodeDecision(decision, ledger.events));
	if (canonicalizeJcs(decodeLeanLedger(encoded)) !== canonicalizeJcs(ledger)) fail('invalid-canonical-ledger');
	return encoded;
}

/** The canonical ledger from its lean record shape. */
export function decodeLeanLedger(encoded) {
	if (![LEAN_LEDGER_ENCODING, FIRST_ENCODING].includes(encoded?.leanEncoding) || !Array.isArray(encoded.observations) || !Array.isArray(encoded.activities)) fail('invalid-canonical-ledger');
	const {leanEncoding, ...ledger} = encoded;
	const observations = ledger.observations.map(decodeObservation);
	const decoded = {...ledger, observations, activities:ledger.activities.map(activity => decodeActivity(activity, observations))};
	if (leanEncoding === LEAN_LEDGER_ENCODING && Array.isArray(ledger.reviewDecisions)) decoded.reviewDecisions = ledger.reviewDecisions.map(decision => decodeDecision(decision, ledger.events));
	return decoded;
}

function streams() {
	if (typeof globalThis.CompressionStream !== 'function' || typeof globalThis.DecompressionStream !== 'function') fail('compression-unavailable');
}
async function gzip(bytes) {
	streams();
	try {
		return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
	} catch (cause) { fail('invalid-compressed-data', {cause}); }
}

/** The decompressed record text. Stops reading past `recordBytes`. */
export async function inflateLeanRecords(bytes) {
	if (!(bytes instanceof Uint8Array) || bytes.length > LEAN_LEDGER_LIMITS.storedBytes) fail('byte-limit');
	streams();
	let reader;
	try { reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(); }
	catch (cause) { fail('invalid-compressed-data', {cause}); }
	const chunks = [];
	let total = 0;
	try {
		for (;;) {
			let step;
			try { step = await reader.read(); } catch (cause) { fail('invalid-compressed-data', {cause}); }
			if (step.done) break;
			total += step.value.length;
			if (total > LEAN_LEDGER_LIMITS.recordBytes) fail('byte-limit');
			chunks.push(step.value);
		}
	} catch (error) { await reader.cancel().catch(() => {}); throw error; }
	finally { reader.releaseLock(); }
	const joined = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
	try { return dec.decode(joined); } catch (cause) { fail('invalid-json', {cause}); }
}

/** Stored snapshot bytes and the ledger they decode to. Refuses a ledger over either limit. */
export async function encodeLeanSnapshot(ledger) {
	const text = canonicalizeJcs(encodeLeanLedger(ledger));
	if (utf8ByteLength(text) > LEAN_LEDGER_LIMITS.recordBytes) fail('byte-limit');
	const bytes = await gzip(enc.encode(text));
	if (bytes.length > LEAN_LEDGER_LIMITS.storedBytes) fail('byte-limit');
	return {bytes, ledger:decodeLeanLedger(JSON.parse(text))};
}

/** The canonical ledger from stored snapshot bytes. The caller validates it. */
export async function decodeLeanSnapshot(bytes) {
	const text = await inflateLeanRecords(bytes);
	let value;
	try { value = JSON.parse(text); } catch (cause) { fail('invalid-json', {cause}); }
	return decodeLeanLedger(value);
}
