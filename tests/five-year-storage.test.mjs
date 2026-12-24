// The realistic history fixture behind docs/FIVE_YEAR_STORAGE_TEST.md, one
// invented year of it, through save, reopen, encrypted backup and restore.
import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {getEffectiveActivities, summarizeLedgerPeriods} from '../js/canonical-import.mjs';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';
import {FullSnapshotApplication} from '../js/full-snapshot-application.mjs';
import {categoryCatalog} from '../js/category-catalog.mjs';
import {ruleCatalog} from '../js/rule-catalog.mjs';
import {buildFinancialPosition} from '../js/financial-position.mjs';
import {encodeLeanSnapshot, LEAN_LEDGER_LIMITS} from '../js/lean-ledger-codec.mjs';
import {canonicalizeJcs} from '../js/transaction-protocol.mjs';
import {fiveYearHistoryFixture} from './helpers/five-year-history-fixture.mjs';
import {HttpFullSnapshotDrive} from './helpers/http-full-snapshot-drive.mjs';

const first = await fiveYearHistoryFixture({years:1, seed:7});
const {ledger} = first;

function driveStorage(drive) {
  const create = () => new FullSnapshotApplication({folderId:drive.http.folderId, format:'lean-ledger-v1',
    accessToken:() => 'invented-test-token', fetchImpl:drive.http.fetch, cryptoImpl:webcrypto, visibilityDelayMs:0,
    setIntervalImpl:() => 1, clearIntervalImpl:() => {}, lifecycleTarget:null, isOnline:() => true});
  return {
    lifecycle:null,
    async connect({requireExisting = false} = {}) { this.lifecycle = create(); await this.lifecycle.start({initialize:!requireExisting}); },
    createLedgerStore() { return this.lifecycle.createLedgerStore(); },
    async release() { const result = await this.lifecycle?.release(); this.lifecycle = null; return result; },
    async reopenIndependent() { await this.release(); await this.connect({requireExisting:true}); return this.lifecycle; },
  };
}
// Every report total the owner reads for the year, and the year-end position.
function reports(value) {
  const months = Array.from({length:12}, (_, i) => {
    const month = `2022-${String(i + 1).padStart(2, '0')}`, end = new Date(Date.UTC(2022, i + 1, 0)).getUTCDate();
    return {start:`${month}-01`, end:`${month}-${end}`, currency:'USD'};
  });
  return canonicalizeJcs({periods:summarizeLedgerPeriods(value, [first.range, ...months]),
    position:buildFinancialPosition(value, {asOf:first.range.end})});
}

test('the same seed builds the same ledger', async () => {
  const again = await fiveYearHistoryFixture({years:1, seed:7});
  assert.equal(canonicalizeJcs(again.ledger), canonicalizeJcs(ledger));
});

test('the fixture holds every part of the owner history it claims', () => {
  assert.equal(ledger.syntheticOnly, true);
  assert.deepEqual(ledger.accounts.map(account => `${account.institutionId}:${account.accountType}`),
    ['sofi:checking', 'sofi:savings', 'wells-fargo:checking', 'wells-fargo:credit-card', 'fidelity:brokerage']);
  assert.equal(ledger.imports.length, 60, 'one export per account each month');
  assert.ok(ledger.observations.some(o => o.disposition === 'matched'), 'overlapping exports match earlier rows');
  assert.ok(ledger.reviewDecisions.length > 0, 'repeated purchases go to review');
  const types = new Set(ledger.events.map(event => event.eventType));
  for (const type of ['classification', 'category-correction', 'bank-correction', 'refund-link', 'transfer-link', 'lifecycle-transition']) assert.ok(types.has(type), type);
  const activities = getEffectiveActivities(ledger).filter(a => a.active !== false);
  const brokerage = ledger.accounts.find(account => account.accountType === 'brokerage').accountId;
  const banking = activities.filter(a => a.accountId !== brokerage);
  assert.ok(activities.length > 680 && activities.length < 820, `${activities.length} transactions`);
  assert.ok(banking.filter(a => a.activityKind !== 'unclassified').length / banking.length > 0.95);
  assert.equal(new Set(activities.filter(a => a.sourceDescription && a.accountId !== brokerage).map(a => a.sourceDescription.split(' ')[0])).size > 100, true);
  assert.ok(categoryCatalog(ledger).categories.length >= 40);
  assert.ok(ruleCatalog(ledger).rules.length >= 60);
  assert.equal(ledger.planningEvents.filter(e => e.eventType === 'budget-target').length, 30, 'fifteen targets, set twice');
  assert.equal(ledger.positionEvents.filter(e => e.eventType === 'balance-snapshot').length, 60);
  assert.equal(ledger.positionEvents.filter(e => e.eventType === 'holdings-snapshot').length, 12);
  assert.equal(ledger.historicalSummaryBatches[0].entries.length, 60, 'five years of workbook history');
});

test('lean ledger v1 admits the save, reopens it byte for byte, and restores its encrypted backup to a new folder', async () => {
  const encoded = await encodeLeanSnapshot(ledger);
  assert.ok(encoded.bytes.length < LEAN_LEDGER_LIMITS.storedBytes);
  const expected = canonicalizeJcs(ledger), expectedReports = reports(ledger);
  const drive = {http:new HttpFullSnapshotDrive()}, storage = driveStorage(drive);
  const session = new CanonicalWorkspaceSession({storage, online:() => true});
  try {
    session.preview(ledger);
    await session.savePreviewToNewCopy();
    assert.equal(session.mode, 'saved');
    assert.equal(session.store.base.format, 'finance-tracker-lean-ledger-manifest');
    await storage.reopenIndependent();
    await session.reopen();
    assert.equal(canonicalizeJcs(session.ledger), expected);
    assert.equal(reports(session.ledger), expectedReports);

    const password = 'Invented five-year password';
    const raw = await session.exportBackup({password});
    assert.equal(JSON.parse(new TextDecoder().decode(raw)).protection, 'aes-256-gcm');
    const source = [...drive.http.files.keys()];
    await session.release();
    await session.importBackup(raw, {password});
    const sourceDrive = drive.http;
    drive.http = new HttpFullSnapshotDrive();
    assert.equal(drive.http.files.size, 0, 'the restore folder starts empty');
    await session.restoreBackupToNewCopy();
    assert.equal(session.mode, 'saved');
    assert.equal(canonicalizeJcs(session.ledger), expected);
    assert.equal(reports(session.ledger), expectedReports);
    assert.deepEqual([...sourceDrive.files.keys()], source, 'the restore leaves the source folder unchanged');
  } finally {
    await session.release().catch(() => {});
  }
});
