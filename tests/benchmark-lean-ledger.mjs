// Bytes per transaction: full-snapshot v1 against the lean ledger v1 record
// shape, raw and gzipped. Invented data only. Fixture IDs are sequential and
// compress unrealistically well, so every UUID is first replaced, consistently,
// by a random one, as the app's crypto.randomUUID() would make them.
//   node tests/benchmark-lean-ledger.mjs
import {gzipSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {canonicalizeJcs} from '../js/transaction-protocol.mjs';
import {encodeLeanLedger, decodeLeanLedger} from '../js/lean-ledger-codec.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';
import {denseLedgerFixture} from './helpers/dense-ledger-fixture.mjs';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function randomIds(ledger) {
	const ids = new Map();
	return JSON.parse(JSON.stringify(ledger).replace(UUID, id => {
		if (!ids.has(id)) ids.set(id, randomUUID());
		return ids.get(id);
	}));
}
const bytes = value => Buffer.from(canonicalizeJcs(value));
const MiB = 1024 * 1024;
const row = (name, ledger) => {
	const full = bytes(ledger), lean = bytes(encodeLeanLedger(ledger));
	if (canonicalizeJcs(decodeLeanLedger(JSON.parse(lean.toString()))) !== full.toString()) throw new Error(`${name}: lean encoding did not round-trip`);
	const n = ledger.activities.length, per = value => Math.round(value / n);
	const fullGz = gzipSync(full).length, leanGz = gzipSync(lean).length;
	console.log(JSON.stringify({name, transactions:n,
		fullBytesPerTransaction:per(full.length), leanBytesPerTransaction:per(lean.length),
		fullGzipBytesPerTransaction:per(fullGz), leanGzipBytesPerTransaction:per(leanGz),
		fullMiB:+(full.length / MiB).toFixed(2), leanGzipMiB:+(leanGz / MiB).toFixed(3)}));
};
row('synthetic year', randomIds((await createSyntheticFinancialYear()).ledger));
for (const years of (process.env.YEARS ?? '1,3,5').split(',').map(Number)) row(`dense ${years}y`, randomIds(denseLedgerFixture(years).ledger));
