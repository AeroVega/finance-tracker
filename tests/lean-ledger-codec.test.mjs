import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalizeJcs} from '../js/transaction-protocol.mjs';
import {randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {encodeLeanLedger, decodeLeanLedger, encodeLeanSnapshot, decodeLeanSnapshot, LEAN_LEDGER_ENCODING, LEAN_LEDGER_LIMITS} from '../js/lean-ledger-codec.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';
import {createSyntheticFinancialPosition} from '../js/synthetic-financial-position.mjs';
import {createLedger, validateLedger} from '../js/canonical-import.mjs';
import {denseLedgerFixture} from './helpers/dense-ledger-fixture.mjs';

// Invented ledgers only. Decoding must restore the exact canonical bytes.
const roundTrip = ledger => {
	const encoded = encodeLeanLedger(ledger);
	const stored = JSON.parse(canonicalizeJcs(encoded));
	assert.equal(canonicalizeJcs(decodeLeanLedger(stored)), canonicalizeJcs(ledger));
	return stored;
};
const year = (await createSyntheticFinancialYear()).ledger;

test('every invented fixture decodes to its exact canonical ledger and still validates', async () => {
	for (const ledger of [createLedger(), year, (await createSyntheticFinancialPosition()).ledger, denseLedgerFixture(1).ledger]) {
		const stored = roundTrip(ledger);
		assert.equal(stored.leanEncoding, LEAN_LEDGER_ENCODING);
		assert.equal(validateLedger(decodeLeanLedger(stored)), true);
	}
});

test('an activity created from an observation stores only its own fields', () => {
	const stored = roundTrip(year);
	assert.ok(stored.activities.every(activity => Number.isInteger(activity.leanFrom)));
	assert.ok(canonicalizeJcs(stored).length < canonicalizeJcs(year).length * 0.7);
});

test('records that differ from their source keep every difference', () => {
	const ledger = structuredClone(year);
	// An activity whose fields no longer match its candidate, one that lacks a candidate field,
	// an observation without a candidate, and a candidate field that differs from the observation.
	ledger.activities[0].currency = 'EUR';
	ledger.activities[0].extraInventedField = {nested:[1, 'two', null]};
	delete ledger.activities[1].settlementDate;
	ledger.observations[2].candidate = null;
	ledger.observations[3].candidate.rowOrdinal = 999;
	const stored = roundTrip(ledger);
	assert.equal(stored.activities[0].currency, 'EUR');
	assert.deepEqual(stored.activities[1].leanAbsent, ['settlementDate']);
	assert.equal(Object.hasOwn(stored.activities[2], 'leanFrom'), false, 'an activity whose observation has no candidate is stored whole');
	assert.equal(stored.observations[3].candidate.rowOrdinal, 999);
});

test('an activity refers to the observation that created it, not one matched later', () => {
	const ledger = structuredClone(year);
	const created = ledger.observations.findIndex(observation => observation.activityId === ledger.activities[0].activityId);
	ledger.observations.unshift({...structuredClone(ledger.observations[created]), observationId:'f17e0001-2025-4000-8000-00000000ffff',
		disposition:'matched', candidate:{...ledger.observations[created].candidate, amountText:'1.23'}});
	const stored = roundTrip(ledger);
	assert.equal(stored.activities[0].leanFrom, created + 1);
});

test('a stored shape that is not lean ledger v1, or points at no observation, is refused', () => {
	assert.throws(() => decodeLeanLedger(year), /invalid-canonical-ledger/);
	const stored = roundTrip(year);
	stored.activities[0].leanFrom = stored.observations.length;
	assert.throws(() => decodeLeanLedger(stored), /invalid-canonical-ledger/);
});

// Stored snapshot bytes: gzip of the canonical records, with both limits enforced.
const noise = bytes => randomBytes(bytes).toString('base64');

test('a stored snapshot is gzip and decodes to the exact canonical ledger', async () => {
	const {bytes, ledger} = await encodeLeanSnapshot(year);
	assert.deepEqual([bytes[0], bytes[1]], [0x1f, 0x8b]);
	assert.equal(canonicalizeJcs(ledger), canonicalizeJcs(year));
	assert.equal(canonicalizeJcs(await decodeLeanSnapshot(bytes)), canonicalizeJcs(year));
	assert.ok(bytes.length < canonicalizeJcs(year).length / 5);
});

test('a ledger over either limit is refused before it is stored', async () => {
	// Repetitive text compresses, so the record limit binds first.
	await assert.rejects(encodeLeanSnapshot({...year, inventedNote:'X'.repeat(LEAN_LEDGER_LIMITS.recordBytes)}), {code:'byte-limit'});
	// Random text barely compresses, so the stored limit binds first.
	await assert.rejects(encodeLeanSnapshot({...year, inventedNote:noise(LEAN_LEDGER_LIMITS.storedBytes)}), {code:'byte-limit'});
});

test('decoding refuses oversized, overexpanding, corrupt and non-JSON input', async () => {
	await assert.rejects(decodeLeanSnapshot(new Uint8Array(LEAN_LEDGER_LIMITS.storedBytes + 1)), {code:'byte-limit'});
	// A small file that expands past the record limit stops at the limit.
	const bomb = new Uint8Array(gzipSync(Buffer.alloc(LEAN_LEDGER_LIMITS.recordBytes + 1)));
	assert.ok(bomb.length < 100_000);
	await assert.rejects(decodeLeanSnapshot(bomb), {code:'byte-limit'});
	const {bytes} = await encodeLeanSnapshot(year), corrupt = bytes.slice();
	corrupt[corrupt.length - 5] ^= 0xff;
	await assert.rejects(decodeLeanSnapshot(corrupt), {code:'invalid-compressed-data'});
	await assert.rejects(decodeLeanSnapshot(new Uint8Array(gzipSync('not json'))), {code:'invalid-json'});
	await assert.rejects(decodeLeanSnapshot(new Uint8Array(gzipSync('{}'))), {code:'invalid-canonical-ledger'});
});

test('a browser without compression streams is refused with its own code', async () => {
	const saved = globalThis.CompressionStream;
	globalThis.CompressionStream = undefined;
	try { await assert.rejects(encodeLeanSnapshot(year), {code:'compression-unavailable'}); }
	finally { globalThis.CompressionStream = saved; }
});
