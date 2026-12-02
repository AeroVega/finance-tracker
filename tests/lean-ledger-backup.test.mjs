import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {encodeFullSnapshotBackup, decodeFullSnapshotBackup, fullSnapshotBackupDataClass, FULL_SNAPSHOT_BACKUP_LIMITS} from '../js/full-snapshot-backup.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';
import {canonicalizeJcs} from '../js/transaction-protocol.mjs';
import {utf8ByteLength} from '../js/utf8-length.mjs';
import {denseLedgerFixture} from './helpers/dense-ledger-fixture.mjs';

// Invented ledgers only. A lean ledger v1 folder exports the lean backup format;
// restore reads it and the full-snapshot v1 format.
const options = {cryptoImpl:webcrypto}, lean = {...options, format:'lean-ledger-v1'};
const enc = new TextEncoder(), dec = new TextDecoder();
const unpack = bytes => JSON.parse(dec.decode(bytes));
const year = (await createSyntheticFinancialYear()).ledger;

test('a lean backup stores the compressed snapshot and restores the exact ledger', async () => {
	const bytes = await encodeFullSnapshotBackup(year, lean), envelope = unpack(bytes);
	assert.deepEqual(Object.keys(envelope).sort(), ['format', 'protection', 'sha256', 'snapshot', 'syntheticOnly', 'version']);
	assert.equal(envelope.format, 'finance-tracker-lean-ledger-backup');
	assert.equal(fullSnapshotBackupDataClass(bytes), 'synthetic');
	assert.ok(!dec.decode(bytes).includes(year.ledgerId), 'the ledger is inside the compressed snapshot');
	assert.deepEqual(await decodeFullSnapshotBackup(bytes, options), year);
	assert.ok(bytes.length < (await encodeFullSnapshotBackup(year, options)).length / 3);
});

test('a lean backup holds a ledger over the full-snapshot v1 backup limit', async () => {
	const ledger = denseLedgerFixture(3).ledger;
	assert.ok(utf8ByteLength(canonicalizeJcs(ledger)) > FULL_SNAPSHOT_BACKUP_LIMITS.ledgerBytes);
	await assert.rejects(encodeFullSnapshotBackup(ledger, options), {code:'byte-limit'});
	const password = 'Invented lean password';
	const bytes = await encodeFullSnapshotBackup(ledger, {...lean, password});
	assert.equal(unpack(bytes).protection, 'aes-256-gcm');
	assert.equal(canonicalizeJcs(await decodeFullSnapshotBackup(bytes, {...options, password})), canonicalizeJcs(ledger));
});

test('a changed lean snapshot or checksum fails closed', async () => {
	const envelope = unpack(await encodeFullSnapshotBackup(year, lean));
	const other = unpack(await encodeFullSnapshotBackup({...year, createdAt:'2026-11-18T00:00:00Z'}, lean));
	await assert.rejects(decodeFullSnapshotBackup(enc.encode(canonicalizeJcs({...envelope, snapshot:other.snapshot})), options), {code:'archive-hash-mismatch'});
	await assert.rejects(decodeFullSnapshotBackup(enc.encode(canonicalizeJcs({...envelope, snapshot:'AAAA'})), options), {code:'invalid-compressed-data'});
	await assert.rejects(decodeFullSnapshotBackup(enc.encode(canonicalizeJcs({...envelope, ledger:year})), options), {code:'invalid-shape'});
	await assert.rejects(decodeFullSnapshotBackup(enc.encode(canonicalizeJcs({...envelope, version:2})), options), {code:'unsupported-archive'});
});

test('a lean production backup is encrypted only and refuses the other class', async () => {
	const {syntheticOnly, ...rest} = year, ledger = {...rest, version:3, dataClass:'production'};
	await assert.rejects(encodeFullSnapshotBackup(ledger, {...lean, dataClass:'production'}), {code:'backup-password-required'});
	const password = 'Invented private password';
	const bytes = await encodeFullSnapshotBackup(ledger, {...lean, dataClass:'production', password});
	const header = unpack(bytes);
	assert.equal(header.format, 'finance-tracker-lean-ledger-backup');
	assert.equal(header.dataClass, 'production');
	assert.equal(fullSnapshotBackupDataClass(bytes), 'production');
	await assert.rejects(decodeFullSnapshotBackup(bytes, {...options, password}), {code:'data-class-mismatch'});
	assert.deepEqual(await decodeFullSnapshotBackup(bytes, {...options, dataClass:'production', password}), ledger);
});
