import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalizeJcs} from '../js/transaction-protocol.mjs';
import {encodeLeanLedger, decodeLeanLedger, LEAN_LEDGER_ENCODING} from '../js/lean-ledger-codec.mjs';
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
