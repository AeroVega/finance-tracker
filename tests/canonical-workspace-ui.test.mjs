import {createDriveRequestMetrics} from '../js/drive-request-metrics.mjs';
import {webcrypto} from 'node:crypto';
import {FullSnapshotApplication} from '../js/full-snapshot-application.mjs';
import {HttpFullSnapshotDrive} from './helpers/http-full-snapshot-drive.mjs';
import {createWorkspacePages} from '../js/workspace-pages.mjs';
import {applyPositionEvent, buildFinancialPosition, buildAccountMonthCoverage, planCashBalanceBackfill} from '../js/financial-position.mjs';
import {createSyntheticFinancialPosition} from '../js/synthetic-financial-position.mjs';
import {currentMonth} from '../js/home-period-report.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';
import {createWorkspacePersistenceController} from '../js/workspace-persistence-controller.mjs';
import {createWorkspaceViewReader, getWorkspaceActivity, compareDecimal} from '../js/canonical-workspace-model.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';
import {googleStartupMessage} from '../js/google-startup-diagnostics.mjs';
import {recentReports} from '../js/error-reporting.mjs';
import {registerAccount, prepareCanonicalImport, applyReviewDecision, getEffectiveActivities} from '../js/canonical-import.mjs';
import {exactSignedDecimal, isCalendarDate} from '../js/import-reconciliation.mjs';
import {replayFixture, replayInput, replayRow} from './helpers/ledger-replay-fixtures.mjs';
import {pageController, deferred} from './helpers/page-controller.mjs';
import {ruleCatalog} from '../js/rule-catalog.mjs';
const records = page => page.get('transaction-rows').children.filter(row => row.className === 'transaction-record');

const recipe = await createSyntheticFinancialYear();
const positionRecipe = await createSyntheticFinancialPosition();
const text = element => [element.textContent, ...element.children.map(text)].join(' ');

async function workspacePage({ledger = recipe.ledger, overrides = {}} = {}) {
  const state = {connects:[],writes:0,snapshotReads:0,releases:0,recovers:0,connectionError:null,saveGate:null,readbackGate:null,
    loseResponse:false,failSave:false,releaseVerified:true,snapshotError:false,recoveryGate:null};
  let storage, session, browserNavigator, lifecycle, http;
  const timeouts = new Map();
  const timers = { setTimeout(callback, delay) { timeouts.set(callback, delay); return callback; }, clearTimeout(callback) { timeouts.delete(callback); } };
  const flushSearch = async () => { const callbacks = [...timeouts.keys()]; timeouts.clear(); for (const callback of callbacks) await callback(); };
  const createCopy=async(seed, format='full-snapshot-v1')=>{
    http=new HttpFullSnapshotDrive();
    lifecycle=new FullSnapshotApplication({folderId:http.folderId,format,accessToken:()=> 'invented-test-token',fetchImpl:http.fetch,cryptoImpl:webcrypto,
      lifecycleTarget:null,isOnline:()=>browserNavigator?.onLine!==false,setIntervalImpl:()=>1,clearIntervalImpl:()=>{},visibilityDelayMs:0,
      onStatus:status=>storage?.options.onStatus(status)});
    await lifecycle.start({initialize:true});
    if(seed){const initial=lifecycle.createLedgerStore();await initial.load();await initial.save(seed);}
    // Action gates/failures wrap real persisted full-snapshot operations; these
    // test controller behavior, not provider interruption timing.
    const read=lifecycle.load.bind(lifecycle),save=lifecycle.save.bind(lifecycle),recover=lifecycle.recover.bind(lifecycle);
    lifecycle.load=async()=>{
      state.snapshotReads++;
      if(state.openGate)await state.openGate.promise;
      if(state.snapshotError)throw Object.assign(new Error('Private provider body'),{code:'snapshot-unavailable'});
      return read();
    };
    lifecycle.save=async next=>{
      if(state.saveGate)await state.saveGate.promise;
      if(state.measureSave)await state.measureSave();
      if(state.failSave)throw Object.assign(new Error('Private provider detail'),{code:'base-conflict'});
      const result=await save(next);state.writes++;
      if(state.readbackGate)await state.readbackGate.promise;
      if(state.loseResponse){lifecycle.state='recovery-required';lifecycle.acceptingWrites=false;storage.options.onStatus({state:lifecycle.state});throw Object.assign(new Error('Private lost commit response'),{code:'write-unresolved'});}
      return result;
    };
    lifecycle.recover=async()=>{state.recovers++;if(state.recoveryGate)await state.recoveryGate.promise;return recover();};
  };
  await createCopy(ledger);
  class Storage {
    constructor(options) { this.options = options; this.lifecycle = null; this.accessToken = 'invented-token'; storage = this; }
    async prepare() {}
    async connect(options) {
      state.connects.push(options);
      if (state.connectionError) {
        if (state.publishCandidateFailure) {
          this.options.onStatus({state:'connecting'});
          this.options.onStatus({state:'error',code:state.connectionError});
        }
        throw Object.assign(new Error('Private provider detail'), {code:state.connectionError});
      }
      if (options.requireEmpty === true) {
        assert.equal(options.requireExisting, undefined);
        await createCopy(null, 'lean-ledger-v1');
      } else {
        assert.equal(options.requireExisting, true);
        assert.equal(options.requireEmpty, undefined);
      }
      this.lifecycle = lifecycle; lifecycle.state = 'ready'; lifecycle.acceptingWrites = true;
      this.options.onStatus({state:'ready'});
    }
    createLedgerStore(){return this.lifecycle.createLedgerStore();}
    async release() {
      state.releases++;
      if (state.releaseVerified) { await lifecycle.release(); this.lifecycle = null; this.options.onStatus({state:'disconnected'}); }
      return {released:state.releaseVerified};
    }
    async recoverStaleSession() { await lifecycle.recover(); }
  }
  class BrowserSession extends CanonicalWorkspaceSession {
    constructor(options) { super({...options, online:() => browserNavigator?.onLine !== false}); session = this; }
    async stageHistoricalReconciliation(options) {
      if (state.historyReconciliationGate) await state.historyReconciliationGate.promise;
      return super.stageHistoricalReconciliation(options);
    }
  }
  const page = await pageController('canonical-workspace', {DashboardSyntheticStorage:Storage,
    CanonicalWorkspaceSession:BrowserSession,
    createWorkspacePersistenceController:options=>createWorkspacePersistenceController({...options,
      createStorage:storageOptions=>new Storage(storageOptions),
      createSession:sessionOptions=>new BrowserSession(sessionOptions)
    }),
    createWorkspacePages, createWorkspaceViewReader: (...args) => {
      const reader = createWorkspaceViewReader(...args);
      return {...reader, view(options) {
        if (options.pageSize === 4) state.homeReads = (state.homeReads || 0) + 1;
        return reader.view(options);
      }};
    },getWorkspaceActivity,compareDecimal,getEffectiveActivities,exactSignedDecimal,isCalendarDate,buildFinancialPosition,buildAccountMonthCoverage,planCashBalanceBackfill,createSyntheticFinancialPosition,createSyntheticFinancialYear,googleStartupMessage,TypeError,...overrides},
  {htmlPath:'index.html',scriptPath:'js/canonical-workspace.mjs',timers});
  browserNavigator = page.navigator;
  return {...page,state,get manifest(){return lifecycle.engine.verifiedManifest;},storage,get lifecycle(){return lifecycle;},modelSession:session,timeouts,flushSearch,
    summary:() => text(page.get('summary-cards')),
    async search(value) { page.get('transaction-search').value = value; await page.get('transaction-search').emit('input'); await flushSearch(); },
    async detail(description = 'INVENTED UTILITY') {
      await page.navigate('#transactions');
      await page.choose('month-filter', '2025-01');
      // Text search looks through every date, so a date search keeps it to January.
      await page.choose('date-filter-mode', 'between');
      page.get('date-filter-from').value = '2025-01-01'; page.get('date-filter-to').value = '2025-01-31'; await page.get('date-filter-to').emit('change');
      page.get('transaction-search').value = description; await page.get('transaction-search').emit('input'); await flushSearch();
      const row = records(page)[0]; assert.ok(row, 'Expected an activity row');
      await row.children.at(-1).children[0].click();
    },
    async stageAmount(value = '-150.00') {
      await this.detail(); await page.choose('correction-type', 'bank-correction');
      page.get('amount').value = value;
      page.get('correction-rationale').value = 'Invented corrected utility receipt';
      await page.get('correction-rationale').emit('input');
      await page.click('stage-correction');
    },
    async replaceSavedLedger(next) { await createCopy(next); storage.lifecycle=lifecycle; },
    // Opens the invented balances and reconciliation year as a saved copy, at its as-of date and month.
    async openPosition() {
      await createCopy(positionRecipe.ledger); await page.click('open-ledger');
      page.get('position-date').value = positionRecipe.asOf; await page.get('position-date').emit('change');
      await page.choose('month-filter', positionRecipe.month);
    },
    async storedLedger() { return lifecycle.createLedgerStore().load(); },
  };
}

test('the start screen connects nothing until Open, which reads the saved copy and saves only on request', async () => {
  const h = await workspacePage();
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('release-ledger').disabled, true);
  assert.deepEqual(h.state.connects, []);
  assert.equal(h.document.body.dataset.start, 'true');
  await h.click('open-ledger'); await h.choose('month-filter', '');
  assert.deepEqual(h.state.connects, [{requireExisting:true}]);
  assert.equal(h.document.body.dataset.start, 'false');
  assert.match(h.summary(), /\$73,739\.50/);
  assert.match(h.summary(), /\$30,381\.00/);
  assert.equal(h.get('transaction-count').textContent, '253');
  assert.equal(records(h).length, 50);
  assert.equal(h.get('page-status').textContent, 'Showing 50 of 253');
  assert.match(h.get('save-state').textContent, /All changes saved and verified/);
  assert.equal(h.state.writes, 0);
  assert.equal(h.session.size, 0);
  await h.stageAmount();
  assert.match(h.get('save-state').textContent, /1 unsaved change/);
  assert.equal(h.get('save-ledger').disabled, false);
  assert.equal(h.state.writes, 0, 'staging never writes');
});

test('account and month change totals while search, review and pagination change only visible rows', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', '');
  const annual = h.summary();
  await h.search('utility');
  assert.equal(records(h).length, 12);
  assert.equal(h.summary(), annual);
  await h.search(''); await h.choose('review-only', true);
  // Unclassified rows plus unlinked transfers, which stay flagged until their other side is linked.
  assert.match(h.get('filter-count').textContent, /108 matching activities of 253/);
  assert.equal(h.summary(), annual);
  assert.equal(records(h).length, 50);
  assert.equal(h.get('show-more').hidden, false);
  assert.equal(h.get('page-status').textContent, 'Showing 50 of 108');
  assert.equal(h.summary(), annual);
  await h.choose('review-only', false); await h.choose('month-filter', '2025-01');
  assert.match(h.summary(), /\$2,471\.25/);
  assert.equal(h.get('transaction-count').textContent, '21');
  await h.choose('account-filter', recipe.accounts.card);
  assert.match(h.summary(), /\$366\.25/);
  assert.equal(h.get('transaction-count').textContent, '7');
  assert.match(h.summary(), /Cash movement Unavailable/);
  await h.choose('account-filter', recipe.accounts.investment);
  assert.equal(h.get('transaction-count').textContent, '4');
  assert.doesNotMatch(h.summary(), /\$0\.00/);
  assert.equal(h.get('summary-empty').hidden, false, 'a month with nothing counted says so instead of showing $0');
  await h.search('no-results');
  assert.equal(h.get('empty-state').hidden, false);
  assert.equal(h.get('transaction-table-wrap').hidden, true);
  assert.equal(h.get('page-status').textContent, 'No transactions to display');
  assert.equal(h.state.writes, 0);
});

test('switching to an account without selected-month coverage keeps the selected scope visible', async () => {
  let {ledger, options} = replayFixture();
  ledger = registerAccount(ledger, {institutionId:'sofi',displayName:'Invented no coverage',currency:'EUR',accountType:'savings'}, options);
  const emptyAccount = ledger.accounts.at(-1).accountId;
  const h = await workspacePage({ledger}); await h.click('open-ledger'); await h.choose('month-filter', '');
  await h.choose('month-filter', '2026-01'); await h.choose('account-filter', emptyAccount);
  assert.equal(h.get('month-filter').value, '2026-01');
  assert.match(h.get('summary-scope').textContent, /^January 2026 · Invented no coverage · No data$/);
  assert.match(h.get('coverage-summary').textContent, /^0 import runs/);
  assert.equal(h.get('summary-empty').hidden, false);
  assert.match(text(h.get('summary-empty')), /missing data, not \$0/);
  assert.equal(h.get('transaction-count').textContent, '0');
  await h.choose('month-filter', '');
  assert.match(h.get('summary-scope').textContent, /Invented no coverage · No data$/);
});

test('detail lazily exposes original evidence and staging requires an explicit later save', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  assert.deepEqual(h.state.connects, [{requireExisting:true}]);
  assert.equal(h.lifecycle.fullSnapshot, true);
  assert.equal(h.modelSession.store.valueCodec, 'full-snapshot-v1');
  assert.equal(h.state.writes, 0);
  await h.detail();
  assert.equal(h.get('activity-detail').hidden, false);
  assert.equal(h.get('detail-amount').textContent, '-$160.00');
  const evidence = h.get('detail-source').children[0].children.at(-1);
  assert.equal(evidence.tagName, 'DETAILS');
  assert.equal(evidence.children.length, 1);
  evidence.open = true; await evidence.emit('toggle');
  assert.match(text(evidence), /-165\.00/);
  assert.match(text(h.get('detail-history')), /bank correction/);
  assert.equal(h.get('stage-correction').disabled, true);
  await h.stageAmount();
  assert.equal(h.get('detail-amount').textContent, '-$150.00');
  assert.equal(h.get('save-ledger').disabled, false);
  assert.equal(h.get('save-state').dataset.state, 'dirty');
  assert.match(h.get('save-state').textContent, /1 unsaved change/);
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.modelSession.ledger.activities, recipe.ledger.activities);
  assert.deepEqual(h.modelSession.ledger.observations, recipe.ledger.observations);
  const proposed = structuredClone(h.modelSession.ledger);
  await h.click('save-ledger');
  assert.equal(h.state.writes, 1);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('save-state').textContent, 'All changes saved and verified.');
  assert.deepEqual(await h.storedLedger(), proposed);
  await h.click('reopen-ledger');
  assert.deepEqual(h.modelSession.ledger, proposed);
  assert.equal(h.state.writes, 1);
  assert.equal(h.get('activity-detail').hidden, true);
  assert.equal(h.get('action-status').dataset.kind, 'success');
});

for (const code of ['authorization-cancelled', 'picker-cancelled']) test(`${code} on the start screen opens nothing and makes no financial write`, async () => {
  const h = await workspacePage();
  h.state.connectionError = code; await h.click('open-ledger');
  assert.equal(h.storage.lifecycle, null);
  assert.equal(h.state.snapshotReads, 0);
  assert.equal(h.state.writes, 0);
  assert.equal(h.modelSession.ledger, null);
  assert.equal(h.get('action-status').dataset.kind, 'error');
  assert.doesNotMatch(h.get('action-status').textContent, /Private provider/);
  assert.equal(h.get('welcome-panel').hidden, false);
  assert.equal(h.get('open-ledger').disabled, false);
  h.state.connectionError = null; await h.click('open-ledger');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.deepEqual(h.modelSession.ledger, recipe.ledger);
});

test('cancelled draft replacement and release preserve unsaved corrections without storage actions', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const proposal = structuredClone(h.modelSession.ledger);
  const reads = h.state.snapshotReads, connects = h.state.connects.length;
  h.observed.confirm = false;
  await h.click('reopen-ledger'); await h.click('open-ledger'); await h.click('release-ledger');
  assert.equal(h.state.snapshotReads, reads);
  assert.equal(h.state.connects.length, connects);
  assert.equal(h.state.releases, 0);
  assert.equal(h.state.writes, 0);
  assert.deepEqual(h.modelSession.ledger, proposal);
  assert.equal(h.observed.confirmations.length, 3);
  assert.equal(h.get('save-state').dataset.state, 'dirty');
});

test('pending save gates repeat actions and page-exit warnings until commit and verified readback finish', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  h.state.saveGate = deferred(); h.state.readbackGate = deferred();
  const pending = h.click('save-ledger');
  await h.until(() => h.modelSession.busy);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('open-ledger').disabled, true);
  assert.equal(h.get('account-filter').disabled, true);
  await h.click('save-ledger'); await h.click('open-ledger'); await h.click('release-ledger');
  assert.equal(h.state.writes, 0);
  assert.equal(h.state.connects.length, 1);
  assert.equal(h.state.releases, 0);
  assert.notEqual(h.get('action-status').dataset.kind, 'success');
  const warning = {preventDefault() { this.prevented = true; }};
  await h.event('beforeunload', warning); assert.equal(warning.prevented, true);
  h.state.saveGate.resolve();
  await h.until(() => h.state.writes === 1);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.notEqual(h.get('action-status').dataset.kind, 'success');
  assert.equal(h.modelSession.dirty, true);
  h.state.readbackGate.resolve(); await pending;
  assert.equal(h.state.writes, 1);
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.equal(h.modelSession.dirty, false);
  assert.equal(h.intervals.size, 0);
});

for (const committed of [false, true]) test(`${committed ? 'lost commit response is automatically verified' : 'rejected save retains draft until verified reopen'}`, async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const proposed = structuredClone(h.modelSession.ledger);
  h.state.loseResponse = committed; h.state.failSave = !committed;
  await h.click('save-ledger');
  assert.equal(h.state.writes, committed ? 1 : 0);
  if(committed){assert.equal(h.modelSession.recoveryOutcome,'saved');assert.equal(h.modelSession.unverified,false);assert.deepEqual(h.modelSession.ledger,proposed);assert.equal(h.get('save-ledger').disabled,true);assert.equal(h.state.recovers,1);return;}
  // The save failed before any attempt or write and Drive still holds the base:
  // proven not saved. Blind save and edits stay blocked; only confirmed retry is offered.
  assert.equal(h.modelSession.recoveryOutcome, 'not-saved');
  assert.equal(h.get('save-state').dataset.state, 'dirty');
  assert.equal(h.get('action-status').dataset.kind, 'error');
  assert.match(h.get('save-state').textContent, /conclusively not published/);
  assert.equal(h.get('retry-save').disabled, false);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('stage-correction').disabled, true);
  assert.deepEqual(h.modelSession.ledger, proposed);
  await h.click('save-ledger');
  assert.equal(h.state.writes, committed ? 1 : 0);
  h.state.loseResponse = false; h.state.failSave = false;
  await h.click('reopen-ledger');
  assert.equal(h.get('save-state').dataset.state, 'clean');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.deepEqual(h.modelSession.ledger, committed ? proposed : recipe.ledger);
  assert.equal(h.state.writes, committed ? 1 : 0);
});

test('failed release remains selected and read-only until verified closure', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const proposed = structuredClone(h.modelSession.ledger);
  h.state.releaseVerified = false; await h.click('release-ledger');
  assert.equal(h.state.releases, 1);
  assert.equal(h.storage.lifecycle, h.lifecycle);
  assert.equal(h.get('action-status').dataset.kind, 'error');
  assert.match(h.get('action-status').textContent, /Closing the folder was not verified/);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.storage.accessToken, 'invented-token');
  assert.deepEqual(h.modelSession.ledger, proposed);
  h.state.releaseVerified = true; await h.click('release-ledger');
  assert.equal(h.storage.lifecycle, null);
  assert.equal(h.storage.accessToken, '');
  assert.equal(h.get('open-ledger').disabled, false);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('stage-correction').disabled, true);
  assert.equal(h.get('data-mode').textContent, 'No folder open');
  assert.equal(h.document.body.dataset.start, 'true', 'a released session returns to the start screen');
  assert.equal(h.modelSession.ledger, null);
  for (const id of ['transaction-rows','summary-cards','recent-activities','detail-source','detail-history','position-accounts','position-totals','review-queue']) assert.equal(h.get(id).children.length, 0, id);
  for (const id of ['detail-title','detail-description','detail-amount','amount','correction-rationale','backup-password','restore-password']) assert.equal(h.get(id).value || h.get(id).textContent, '', id);
  assert.equal(h.state.writes, 0);
});

test('offline keeps visible records but blocks saved-copy edits until online reopen', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const proposed = structuredClone(h.modelSession.ledger), summary = h.summary();
  h.navigator.onLine = false; await h.event('offline');
  assert.equal(h.summary(), summary);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('open-ledger').disabled, true);
  assert.equal(h.get('reopen-ledger').disabled, true);
  assert.equal(h.get('stage-correction').disabled, true);
  await h.click('save-ledger'); assert.equal(h.state.writes, 0);
  h.navigator.onLine = true; await h.event('online');
  assert.equal(h.get('open-ledger').disabled, false);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.deepEqual(h.modelSession.ledger, proposed);
  await h.click('reopen-ledger');
  assert.deepEqual(h.modelSession.ledger, recipe.ledger);
  assert.equal(h.modelSession.canEdit(), true);
});

test('invalid classification preserves the current graph and reports no staged change', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail();
  const before = structuredClone(h.modelSession.ledger);
  await h.choose('correction-type', 'classification'); await h.choose('classification', 'income');
  h.get('correction-rationale').value = 'Invented invalid classification'; await h.get('correction-rationale').emit('input');
  await h.click('stage-correction');
  assert.equal(h.get('action-status').dataset.kind, 'error');
  assert.match(h.get('action-status').textContent, /classification conflicts with the amount/);
  assert.deepEqual(h.modelSession.ledger, before);
  assert.equal(h.modelSession.dirty, false);
  assert.equal(h.state.writes, 0);
  await h.click('close-detail');
  assert.equal(h.get('activity-detail').hidden, true);
  assert.equal(h.observed.focused, records(h)[0].children.at(-1).children[0]);
});

test('a positive spending correction stays visible in review with its financial exclusion explained', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount('160.00');
  assert.equal(h.get('detail-amount').textContent, '$160.00');
  assert.match(h.get('detail-description').textContent, /Needs review:/);
  await h.choose('review-only', true);
  assert.equal(records(h).length, 1);
  assert.match(text(h.get('transaction-rows')), /Needs review:/);
  assert.match(h.summary(), /\$2,311\.25/);
  assert.equal(h.modelSession.dirty, true);
  assert.equal(h.state.writes, 0);
});

test('cancelled reopening explicitly announces cancellation without suggesting ongoing work', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const previousSuccess=h.get('success-metrics').textContent;
  h.observed.confirm = false;
  h.get('transaction-search').value = 'nothing matches'; await h.get('transaction-search').emit('input');
  await h.click('reopen-ledger');
  assert.equal(h.timeouts.size, 0);
  assert.equal(records(h).length, 0);
  assert.match(h.get('action-status').textContent, /cancelled/i);
  assert.doesNotMatch(h.get('action-status').textContent, /Reopening and verifying/);
  assert.equal(h.modelSession.dirty, true);
  assert.equal(h.intervals.size, 0);
  assert.equal(h.get('success-metrics').textContent,previousSuccess);
});

test('recovery controls are disabled offline and reject manually dispatched clicks', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  h.lifecycle.state = 'recovery-required'; h.lifecycle.acceptingWrites = false;
  h.navigator.onLine = false; await h.event('offline');
  assert.equal(h.get('recover-ledger').disabled, true);
  await h.get('recover-ledger').emit('click');
  assert.equal(h.state.recovers, 0);
  h.lifecycle.state = 'stale-session'; await h.event('offline');
  assert.equal(h.get('recover-stale').disabled, true);
  await h.get('recover-stale').emit('click');
  assert.equal(h.state.recovers, 0);
});

test('unknown provider error codes cannot echo identifiers into the workspace status', async () => {
  const h = await workspacePage();
  h.state.connectionError = 'private-provider-account-identifier';
  await h.click('open-ledger');
  assert.equal(h.get('action-status').dataset.kind, 'error');
  assert.doesNotMatch(h.get('action-status').textContent, /private-provider-account-identifier/);
  assert.match(h.get('action-status').textContent, /Action did not complete/);
});

test('typing coalesces into one search and respects composition without changing financial totals', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', '');
  const summary = h.summary(), rows = h.get('transaction-rows').children;
  for (const value of ['u', 'ut', 'util', 'utility']) {
    h.get('transaction-search').value = value; await h.get('transaction-search').emit('input');
  }
  assert.equal(h.timeouts.size, 1);
  assert.equal([...h.timeouts.values()][0], 120);
  assert.equal(h.get('transaction-rows').children, rows);
  await h.flushSearch();
  assert.equal(records(h).length, 12);
  assert.equal(h.summary(), summary);
  await h.get('transaction-search').emit('compositionstart');
  h.get('transaction-search').value = 'unmatched invented'; await h.get('transaction-search').emit('input');
  assert.equal(h.timeouts.size, 0);
  assert.equal(records(h).length, 12);
  await h.get('transaction-search').emit('compositionend');
  assert.equal(h.timeouts.size, 1); await h.flushSearch();
  assert.equal(records(h).length, 0);
  assert.equal(h.summary(), summary);
});

test('Activity date and amount search look through every date, show as chips, and clear with the other filters', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#transactions'); await h.choose('month-filter', '2025-01');
  const januaryRows = records(h).length;
  assert.equal(h.get('amount-filter-value-field').hidden, true, 'Any amount needs no amount field');
  await h.choose('amount-filter-comparison', 'between');
  assert.equal(h.get('amount-filter-max-field').hidden, false);
  assert.equal(h.get('amount-filter-currency-field').hidden, true, 'one currency needs no currency choice');
  h.get('amount-filter-value').value = '$400'; await h.get('amount-filter-value').emit('input');
  assert.match(h.get('amount-filter-help').textContent, /Enter amounts/, 'an incomplete range says what it needs and filters nothing yet');
  h.get('amount-filter-max').value = '400.00'; await h.get('amount-filter-max').emit('input');
  assert.ok(records(h).length > 0);
  assert.ok(records(h).every(row => /\$400\.00/.test(text(row))), 'Between includes both ends');
  assert.ok(records(h).some(row => !/2025-01-/.test(text(row))), 'an amount search is not limited to the chosen month');
  assert.match(h.get('filter-count').textContent, /across every date/);
  assert.equal(h.get('amount-facet-summary').textContent, '$400.00 to $400.00');
  await h.choose('date-filter-mode', 'on');
  const day = records(h).map(row => text(row).match(/2025-\d\d-\d\d/)[0])[0];
  h.get('date-filter-from').value = day; await h.get('date-filter-from').emit('change');
  assert.ok(records(h).length > 0 && records(h).every(row => text(row).includes(day)), 'date and amount combine');
  const chips = h.get('active-filter-chips').children.map(item => item.dataset.kind);
  assert.deepEqual(chips, ['date', 'amount']);
  assert.equal(h.get('filter-badge').textContent, '2');
  // Removing the date chip keeps the amount search.
  await h.get('active-filter-chips').children[0].children[0].click();
  assert.equal(h.get('date-filter-mode').value, '');
  assert.deepEqual(h.get('active-filter-chips').children.map(item => item.dataset.kind), ['amount']);
  await h.click('clear-activity-filters');
  assert.equal(h.get('amount-filter-comparison').value, '');
  assert.equal(records(h).length, januaryRows, 'with no search, the list is the chosen period again');
  assert.match(h.get('filter-count').textContent, /in this account and period/);
  assert.equal(h.state.writes, 0);
});

test('account and period selections consume the latest pending search without a delayed stale render', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', '');
  h.get('transaction-search').value = 'utility'; await h.get('transaction-search').emit('input');
  await h.choose('month-filter', '2025-01');
  assert.equal(h.timeouts.size, 0);
  assert.equal(records(h).length, 12, 'a text search looks through every date, not only the chosen month');
  assert.match(h.get('filter-count').textContent, /across every date/);
  assert.match(h.summary(), /\$2,471\.25/, 'Home keeps the chosen month');
  await h.flushSearch();
  assert.equal(records(h).length, 12);
  await h.choose('account-filter', recipe.accounts.investment);
  assert.equal(records(h).length, 0);
  assert.equal(h.get('summary-empty').hidden, false);
});

test('filter changes preserve staged draft and a failed reopen preserves the last visible financial view', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const proposal = structuredClone(h.modelSession.ledger);
  await h.search(''); await h.choose('month-filter', ''); await h.click('show-more');
  await h.choose('account-filter', recipe.accounts.card); await h.search('purchase');
  assert.deepEqual(h.modelSession.ledger, proposal);
  assert.equal(h.modelSession.dirty, true);
  const summary = h.summary(), count = h.get('filter-count').textContent;
  h.state.snapshotError = true; await h.click('reopen-ledger');
  assert.deepEqual(h.modelSession.ledger, proposal);
  assert.equal(h.summary(), summary);
  assert.equal(h.get('filter-count').textContent, count);
  assert.match(h.get('action-status').textContent, /Your unsaved changes remain/);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('stage-correction').disabled, true);
  h.state.snapshotError = false; await h.click('reopen-ledger');
  assert.deepEqual(h.modelSession.ledger, recipe.ledger);
  assert.equal(h.modelSession.canEdit(), true);
});

test('pending operations disable review controls and ignore queued repeated actions', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const inspect = records(h)[0].children.at(-1).children[0];
  const selected = h.get('detail-title').textContent;
  h.state.saveGate = deferred(); const pending = h.click('save-ledger');
  await h.until(() => h.modelSession.busy);
  assert.equal(inspect.disabled, true);
  assert.equal(h.get('close-detail').disabled, true);
  assert.equal(h.get('transactions').attributes['aria-busy'], 'true');
  await inspect.emit('click'); await h.get('close-detail').emit('click');
  await h.get('stage-correction').emit('click'); await h.get('release-ledger').emit('click');
  assert.equal(h.get('activity-detail').hidden, false);
  assert.equal(h.get('detail-title').textContent, selected);
  assert.equal(h.state.releases, 0);
  h.state.saveGate.resolve(); await pending;
  assert.equal(h.state.writes, 1);
  assert.equal(h.get('transactions').attributes['aria-busy'], 'false');
});

test('recovery keeps the draft and duplicate clicks cannot repeat recovery before verified reopen', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  const proposal = structuredClone(h.modelSession.ledger);
  h.state.loseResponse = true; await h.click('save-ledger'); h.state.loseResponse = false;
  h.state.recoveryGate = deferred(); const pending = h.click('recover-ledger');
  await h.until(() => h.state.recovers === 1);
  await h.get('recover-ledger').emit('click'); await h.get('reopen-ledger').emit('click');
  assert.equal(h.state.recovers, 1);
  assert.deepEqual(h.modelSession.ledger, proposal);
  h.state.recoveryGate.resolve(); await pending;
  assert.equal(h.get('stage-correction').disabled, true);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.deepEqual(h.modelSession.ledger, proposal);
  await h.click('reopen-ledger');
  assert.equal(h.modelSession.canEdit(), true);
  assert.deepEqual(h.modelSession.ledger, proposal);
  assert.equal(h.state.writes, 1);
});

test('closing detail returns keyboard focus to its review button, or search if that row was filtered out', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail();
  assert.equal(h.observed.focused, h.get('detail-title'));
  const review = records(h)[0].children.at(-1).children[0];
  assert.equal(review.attributes['aria-controls'], 'activity-detail');
  await h.click('close-detail'); assert.equal(h.observed.focused, review);
  await h.detail(); await h.search('no results'); await h.click('close-detail');
  assert.equal(h.observed.focused, h.get('transaction-search'));
});

test('workspace status and paging markup expose atomic announcements and labelled correction context', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of ['action-status', 'filter-count', 'page-status']) {
    const tag = html.match(new RegExp(`<[^>]+id="${id}"[^>]*>`))[0];
    assert.match(tag, /role="status"/); assert.match(tag, /aria-live="polite"/); assert.match(tag, /aria-atomic="true"/);
  }
  assert.match(html, /id="correction-form"[^>]+aria-describedby="correction-help"/);
  assert.match(html, /id="transaction-table-wrap"[^>]+tabindex="0"[^>]+aria-label=/);
});

test('unresolved source preview reports full scoped count and refreshes after resolved records reopen', async () => {
  let {ledger, options} = replayFixture();
  const account = ledger.accounts[0];
  const invalid = Array.from({length:13}, (_, index) => replayRow(index, {
    valid:false, errorCode:'invented-missing-evidence', effectiveDate:index < 12 ? '2026-01-15' : '2026-02-15'
  }));
  ledger = prepareCanonicalImport(ledger, replayInput(account, invalid, 'invented-review-preview'), options).ledger;
  ledger = registerAccount(ledger, {institutionId:'sofi',displayName:'Invented second account',currency:'USD',accountType:'checking'}, options);
  const emptyAccount = ledger.accounts.at(-1).accountId;
  const h = await workspacePage({ledger}); await h.click('open-ledger'); await h.choose('month-filter', '2026-01');
  assert.match(h.get('review-summary').textContent, /12 source observations await a decision/);
  assert.match(text(h.get('review-queue')), /Source decisions: page 1 of 2. 12 unresolved/);
  assert.equal(h.get('review-queue').children.filter(item => item.tagName === 'ARTICLE').length, 10);
  assert.equal(h.get('transaction-count').textContent, '1');
  await h.search('nothing matches');
  assert.match(text(h.get('review-queue')), /Source decisions: page 1 of 2. 12 unresolved/);
  assert.match(text(h.get('review-queue')), /Search does not filter this queue/);
  await h.choose('month-filter', '2026-02');
  assert.match(h.get('review-summary').textContent, /1 source observations await a decision/);
  assert.equal(h.get('review-queue').children.filter(item => item.tagName === 'ARTICLE').length, 1);
  await h.choose('account-filter', emptyAccount);
  assert.match(h.get('review-summary').textContent, /0 source observations await a decision/);
  assert.match(text(h.get('review-queue')), /No decisions waiting/);
  assert.match(text(h.get('review-queue')), /Check balances against your bank/);
  const rejected = ledger.observations.find(item => item.disposition === 'rejected');
  ledger = applyReviewDecision(ledger, {observationId:rejected.observationId, action:'reject', rationale:'Invented decision from advanced workbench'}, options);
  await h.replaceSavedLedger(ledger); await h.click('reopen-ledger'); await h.choose('month-filter', '2026-01');
  assert.match(h.get('review-summary').textContent, /11 source observations await a decision/);
  assert.match(text(h.get('review-queue')), /Source decisions: page 1 of 2. 11 unresolved and 1 resolved/);
  assert.equal(h.modelSession.ledger.activities.length, 1);
  assert.equal(h.state.writes, 0);
});


test('Create a new folder seeds a synthetic folder with the invented year and verifies an independent reopen', async () => {
  const h = await workspacePage();
  await h.click('create-ledger');
  assert.deepEqual(h.state.connects, [{requireEmpty:true}]);
  assert.equal(h.state.writes, 1);
  assert.equal(h.modelSession.mode, 'saved');
  assert.equal(h.modelSession.dirty, false);
  assert.match(h.get('action-status').textContent, /Synthetic folder created with the invented 2025 year and independently verified/);
  assert.deepEqual(await h.storedLedger(), recipe.ledger);
  assert.equal(h.get('create-ledger').disabled, true, 'a connected session must be released before another create');
});

test('workspace undo-last and revert-all controls only change the local staged proposal', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount('-150.00');
  assert.equal(h.get('undo-last-change').disabled, false);
  assert.equal(h.get('revert-all-changes').disabled, false);
  await h.choose('correction-type', 'bank-correction');
  h.get('amount').value = '-140.00';
  h.get('correction-rationale').value = 'Invented second correction to undo';
  await h.get('correction-rationale').emit('input');
  await h.click('stage-correction');
  assert.equal(h.get('detail-amount').textContent, '-$140.00');
  await h.click('undo-last-change');
  assert.equal(h.get('detail-amount').textContent, '-$150.00');
  assert.equal(h.modelSession.dirty, true);
  assert.equal(h.get('save-ledger').disabled, false);
  await h.click('revert-all-changes');
  assert.equal(h.get('detail-amount').textContent, '-$160.00');
  assert.equal(h.modelSession.dirty, false);
  assert.equal(h.get('save-ledger').disabled, true);
  assert.equal(h.get('undo-last-change').disabled, true);
  assert.equal(h.get('revert-all-changes').disabled, true);
  assert.equal(h.state.writes, 0);
  assert.equal(h.manifest.revision, '1');
  assert.equal(h.get('action-status').dataset.kind, 'success');
});

test('revert-all restores the saved year without storage writes', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount('-150.00');
  await h.click('revert-all-changes');
  assert.equal(h.modelSession.mode, 'saved');
  assert.equal(h.modelSession.dirty, false);
  assert.equal(h.get('detail-amount').textContent, '-$160.00');
  assert.equal(h.state.connects.length, 1);
  assert.equal(h.state.writes, 0);
});


test('financial position is dated separately from activity month and old ledgers show missing balances', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  assert.match(text(h.get('position-accounts')), /Unavailable/);
  assert.equal((text(h.get('position-totals')).match(/Unavailable/g) || []).length, 3);
  assert.match(h.get('position-warning').textContent, /Incomplete/);
  h.get('position-date').value = '2025-01-31'; await h.get('position-date').emit('change');
  await h.choose('month-filter', '2025-02');
  assert.match(h.get('scope-position-title').textContent, /As of 2025-01-31/);
  assert.match(text(h.get('position-scope')), /Known net worth\s+Unavailable\s+· partial: a balance is missing/);
});

test('synthetic position preview stages balances, resolves contradictory evidence and undoes without storage', async () => {
  const h = await workspacePage(); await h.openPosition();
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.match(text(h.get('position-totals')), /9,700.00/);
  const accountId = h.modelSession.ledger.accounts.find(account => account.accountType === 'checking').accountId;
  await h.choose('balance-account', accountId);
  h.get('balance-date').value = '2025-01-31'; h.get('balance-amount').value = '2300.00';
  h.get('balance-source').value = 'INVENTED corrected January statement'; await h.get('balance-source').emit('input');
  await h.click('stage-balance');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.match(text(h.get('position-accounts')), /Conflicting balances/);
  assert.equal(h.get('account-title').textContent, 'Invented checking', 'staging evidence opens that account');
  const card = h.get('account-conflict').children[0];
  const input = card.children.find(child => child.tagName === 'INPUT'); input.value = 'INVENTED statement supersedes the prior balance';
  const candidates = card.children.find(child => child.tagName === 'UL').children;
  assert.deepEqual(candidates.map(row => row.children[0].children[0].textContent), ['$2,200.00', '$2,300.00']);
  const button = candidates[1].children.find(child => child.tagName === 'BUTTON');
  assert.equal(button.textContent, 'Use this balance'); assert.equal(button.attributes['aria-label'], 'Use $2,300.00 from INVENTED corrected January statement');
  await button.emit('click');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.match(text(h.get('position-totals')), /9,800.00/);
  await h.click('undo-last-change');
  assert.match(text(h.get('position-accounts')), /Conflicting balances/);
  await h.click('undo-last-change');
  assert.match(text(h.get('position-totals')), /9,700.00/);
  assert.equal(h.state.writes, 0);
});


test('balance evidence survives explicit save and independent reopen; the statement page lists investments and loans only', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  h.get('position-date').value = fixture.asOf; await h.get('position-date').emit('change');
  await h.choose('month-filter', fixture.month);
  await h.choose('balance-account', fixture.accounts.mortgage);
  h.get('balance-date').value = '2025-02-28'; h.get('balance-amount').value = '98000.00';
  h.get('balance-source').value = 'INVENTED February mortgage statement'; await h.get('balance-source').emit('input');
  await h.click('stage-balance');
  assert.equal(h.modelSession.dirty, true);
  const proposal = structuredClone(h.modelSession.ledger);
  await h.click('save-ledger'); await h.click('reopen-ledger');
  assert.deepEqual(h.modelSession.ledger, proposal);
  await h.choose('month-filter', fixture.month);
  assert.equal(h.get('reconcile-account').children.some(option => option.value === fixture.accounts.checking), false);
  assert.equal(h.get('reconcile-account').children.some(option => option.value === fixture.accounts.mortgage), true);
  const checking = buildAccountMonthCoverage(h.modelSession.ledger, {month:fixture.month, accountIds:[fixture.accounts.checking]}).accounts[0];
  assert.equal(checking.complete, true);
  assert.equal(h.state.writes, 1);
});

test('account closure requires explicit zero evidence and preserves account history across undo', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  assert.equal(h.get('stage-closure').disabled, true);
  assert.equal(h.get('reconcile-account').children.some(option => option.value === fixture.accounts.mortgage), true);
  await h.choose('balance-account', fixture.accounts.autoLoan);
  h.get('balance-date').value = '2025-02-28'; h.get('balance-amount').value = '0.00';
  h.get('balance-source').value = 'INVENTED paid-off auto statement'; await h.get('balance-source').emit('input');
  await h.click('stage-balance');
  const zero = h.modelSession.ledger.positionEvents.at(-1);
  await h.choose('closure-anchor', zero.eventId);
  assert.equal(h.get('stage-closure').disabled, true);
  h.get('closure-source').value = 'INVENTED account closure confirmation'; await h.get('closure-source').emit('input');
  await h.click('stage-closure');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).eventType, 'account-closure');
  assert.equal(h.modelSession.ledger.accounts.length, fixture.ledger.accounts.length);
  h.get('position-date').value = '2025-03-01'; await h.get('position-date').emit('change');
  assert.match(text(h.get('position-accounts')), /Closed Feb 28, 2025/);
  await h.click('undo-last-change');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).eventType, 'balance-snapshot');
  assert.equal(h.state.writes, 0);
});

function editorFields(h, container) {
  return h.get(container).children.at(-1).children.filter(child => child.tagName === 'LABEL').map(label => label.children[0]);
}

test('manual holdings corrections resolve with audit evidence, undo, save and reopen', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  h.get('position-date').value = fixture.asOf; await h.get('position-date').emit('change');
  await h.choose('holdings-account', fixture.accounts.brokerage);
  await h.choose('holdings-scope', 'complete');
  h.get('holdings-date').value = fixture.asOf;
  h.get('holdings-source').value = 'INVENTED replacement holdings statement'; await h.get('holdings-source').emit('input');
  await h.click('add-holding');
  const [symbol,type,quantity,value] = editorFields(h,'holdings-rows');
  symbol.value = 'INVENTED-ETF'; type.value = 'etf'; quantity.value = '12.5000'; value.value = '5000.00';
  await h.click('stage-holdings');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).holdings[0].quantity, '12.5000');
  assert.match(text(h.get('holdings-accounts')), /Conflicting holdings statements/);
  const card = h.get('holdings-accounts').children.find(card => text(card).includes('Invented brokerage'));
  card.children.find(child => child.tagName === 'INPUT').value = 'INVENTED corrected statement verified';
  await card.children.find(child => child.tagName === 'BUTTON' && child.textContent.includes('replacement holdings')).emit('click');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).eventType, 'holdings-resolution');
  assert.doesNotMatch(text(h.get('holdings-accounts')), /Conflicting holdings statements/);
  await h.click('undo-last-change');
  assert.match(text(h.get('holdings-accounts')), /Conflicting holdings statements/);
  const restoredCard = h.get('holdings-accounts').children.find(card => text(card).includes('Invented brokerage'));
  restoredCard.children.find(child => child.tagName === 'INPUT').value = 'INVENTED selection confirmed after undo';
  await restoredCard.children.find(child => child.tagName === 'BUTTON' && child.textContent.includes('replacement holdings')).emit('click');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).eventType, 'holdings-resolution');
  const proposal = structuredClone(h.modelSession.ledger);
  await h.click('save-ledger'); await h.click('reopen-ledger');
  assert.deepEqual(h.modelSession.ledger, proposal);
  assert.equal(h.state.writes, 1);
});

test('manual loan statements distinguish partial evidence from declared complete month and reject blank components', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  await h.choose('balance-account', fixture.accounts.mortgage);
  h.get('balance-date').value = '2024-12-31'; h.get('balance-amount').value = '100000.00';
  h.get('balance-source').value = 'INVENTED opening mortgage statement'; await h.get('balance-source').emit('input'); await h.click('stage-balance');
  await h.choose('month-filter', '2025-01'); await h.choose('reconcile-account', fixture.accounts.mortgage);
  const anchors = h.modelSession.ledger.positionEvents.filter(event => event.eventType === 'balance-snapshot' && event.accountId === fixture.accounts.mortgage);
  await h.choose('reconcile-opening', anchors.find(event => event.effectiveDate === '2024-12-31').eventId);
  await h.choose('reconcile-closing', anchors.find(event => event.effectiveDate === '2025-01-31').eventId);
  h.get('reconcile-source').value = 'INVENTED complete January mortgage statement'; await h.get('reconcile-source').emit('input');
  await h.click('add-component');
  const [kind,amount,reference] = editorFields(h,'component-rows');
  kind.value = 'principal-change'; amount.value = '-1000.00';
  const before = h.modelSession.ledger.positionEvents.length;
  await h.click('stage-reconciliation');
  assert.equal(h.get('action-status').dataset.kind, 'error'); assert.equal(h.modelSession.ledger.positionEvents.length, before);
  reference.value = 'INVENTED principal movement on statement'; await h.click('stage-reconciliation');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).statementCoverage, undefined);
  assert.equal(buildAccountMonthCoverage(h.modelSession.ledger,{month:'2025-01',accountIds:[fixture.accounts.mortgage]}).complete,false);
  h.get('statement-full-month').checked = true; await h.click('stage-reconciliation');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.deepEqual(h.modelSession.ledger.positionEvents.at(-1).statementCoverage,{start:'2025-01-01',end:'2025-01-31'});
  assert.equal(buildAccountMonthCoverage(h.modelSession.ledger,{month:'2025-01',accountIds:[fixture.accounts.mortgage]}).complete,true);
  assert.equal(h.get('statement-full-month').checked, false);
  h.get('statement-full-month').checked = true; amount.value = '-999.00'; await h.click('stage-reconciliation');
  assert.equal(buildAccountMonthCoverage(h.modelSession.ledger,{month:'2025-01',accountIds:[fixture.accounts.mortgage]}).complete,false);
  await h.click('undo-last-change');
  assert.equal(buildAccountMonthCoverage(h.modelSession.ledger,{month:'2025-01',accountIds:[fixture.accounts.mortgage]}).complete,true);
});

test('a new synthetic mortgage can receive dated evidence and undo each stage without CSV activity', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  const initialCount = h.modelSession.ledger.accounts.length;
  h.get('new-account-name').value = 'Invented second mortgage'; h.get('new-account-currency').value = 'USD';
  await h.choose('new-account-type','mortgage'); await h.get('new-account-name').emit('input');
  await h.click('stage-account');
  assert.equal(h.get('action-status').dataset.kind,'success');
  assert.equal(h.get('new-account-name').value, '');
  assert.equal(h.get('stage-account').disabled, true);
  const account = h.modelSession.ledger.accounts.at(-1);
  await h.choose('balance-account',account.accountId);
  h.get('balance-date').value = '2026-06-30'; h.get('balance-amount').value = '50000.00';
  h.get('balance-source').value = 'INVENTED new mortgage statement'; await h.get('balance-source').emit('input'); await h.click('stage-balance');
  await h.choose('account-filter',account.accountId); await h.choose('month-filter','2026-06');
  assert.equal(h.get('reconcile-account').children.some(option => option.value === account.accountId), true);
  await h.click('undo-last-change'); await h.click('undo-last-change');
  assert.equal(h.get('action-status').dataset.kind, 'success');
  assert.equal(h.get('account-filter').value, '');
  assert.equal(h.modelSession.ledger.accounts.length,initialCount);
  assert.equal(h.state.writes,0);
});


test('statement declaration is invalidated by account, month and ledger replacement', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  await h.choose('month-filter','2025-01'); await h.choose('reconcile-account',fixture.accounts.mortgage);
  h.get('statement-full-month').checked = true; await h.click('add-component');
  await h.choose('reconcile-account',fixture.accounts.autoLoan);
  assert.equal(h.get('statement-full-month').checked,false); assert.equal(h.get('component-rows').children.length,0);
  h.get('statement-full-month').checked = true; await h.choose('month-filter','2024-12');
  assert.equal(h.get('statement-full-month').checked,false);
  assert.match(h.get('statement-coverage-period').textContent,/2024-12/);
  h.get('statement-full-month').checked = true; await h.click('add-component'); await h.click('reopen-ledger');
  assert.equal(h.get('statement-full-month').checked,false); assert.equal(h.get('component-rows').children.length,0);
});

test('reconciliation offers only required month-end anchors and explains missing evidence', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  await h.choose('month-filter', '2025-01'); await h.choose('reconcile-account', fixture.accounts.mortgage);
  const byId = new Map(h.modelSession.ledger.positionEvents.map(event => [event.eventId,event]));
  for (const option of h.get('reconcile-opening').children.filter(option => option.value)) assert.equal(byId.get(option.value).effectiveDate,'2024-12-31');
  for (const option of h.get('reconcile-closing').children.filter(option => option.value)) assert.equal(byId.get(option.value).effectiveDate,'2025-01-31');
  assert.match(h.get('reconcile-anchor-help').textContent,/2024-12-31.*2025-01-31/);
  assert.match(h.get('reconcile-anchor-help').textContent,/Add.*opening/);
  assert.equal(h.get('stage-reconciliation').disabled,true);
});

test('backfill preview stages provisional estimates as one local change',async()=>{
  const fixture=await createSyntheticFinancialPosition(),accountId=fixture.accounts.checking;
  const institutionId=fixture.ledger.accounts.find(account=>account.accountId===accountId).institutionId;
  let ledger=prepareCanonicalImport(fixture.ledger,{syntheticOnly:true,parsed:{sourceFormat:'sofi-csv-v1',institutionId,fileFingerprint:'INVENTED-BACKFILL-COVERAGE',rowsSeen:0,ignoredCount:0,sourceAccountKeys:['INVENTED-EMPTY-ACCOUNT'],records:[]},accountMappings:{'INVENTED-EMPTY-ACCOUNT':accountId},coverageByAccount:{[accountId]:{start:'2025-01-01',end:'2025-04-15',provenance:'user-confirmed'}}}).ledger;
  const h=await workspacePage({ledger});await h.click('open-ledger');
  await h.choose('balance-account',accountId);
  h.get('balance-date').value='2025-04-15';h.get('balance-amount').value='2200.00';h.get('balance-source').value='INVENTED current balance';
  await h.get('balance-source').emit('input');await h.click('stage-balance');
  const anchor=h.modelSession.ledger.positionEvents.at(-1);
  assert.equal(anchor.effectiveDate,'2025-04-15');
  assert.equal(h.get('account-title').textContent,'Invented checking');
  await h.choose('backfill-anchor',anchor.eventId);await h.click('preview-balance-backfill');
  assert.match(text(h.get('balance-backfill-preview')),/month-end estimates can be added/);
  assert.match(text(h.get('balance-backfill-preview')),/2025-03-31/);
  await h.click('stage-balance-backfill');
  const estimates=h.modelSession.ledger.positionEvents.filter(event=>event.eventType==='balance-snapshot'&&event.basis==='derived');
  assert.deepEqual(estimates.map(event=>event.effectiveDate),['2025-02-28','2025-03-31']);
  assert.equal(h.modelSession.ledger.positionEvents.filter(event=>event.eventType==='reconciliation').length,fixture.ledger.positionEvents.filter(event=>event.eventType==='reconciliation').length);
  assert.equal(h.modelSession.dirty,true);assert.equal(h.state.writes,0);assert.equal(h.modelSession.canUndo(),true);
  await h.click('undo-last-change');assert.equal(h.modelSession.ledger.positionEvents.some(event=>event.basis==='derived'),false);
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).effectiveDate,'2025-04-15');
});

test('holding row add and removal keep keyboard focus in the editor', async () => {
  const h = await workspacePage(); await h.openPosition();
  await h.click('add-holding');
  assert.equal(h.observed.focused,editorFields(h,'holdings-rows')[0]);
  const row = h.get('holdings-rows').children[0];
  await row.children.at(-1).emit('click');
  assert.equal(h.observed.focused,h.get('add-holding'));
});

test('holding validation gives local actionable feedback without losing entered evidence', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  await h.choose('holdings-account',fixture.accounts.brokerage);
  h.get('holdings-date').value = fixture.asOf; h.get('holdings-source').value = 'INVENTED negative holding';
  await h.get('holdings-source').emit('input'); await h.click('add-holding');
  const [symbol,type,quantity,value] = editorFields(h,'holdings-rows');
  symbol.value='INVENTED'; type.value='etf'; quantity.value='1'; value.value='-1.00';
  await h.click('stage-holdings');
  assert.match(h.get('holdings-form-status').textContent,/nonnegative/);
  assert.equal(h.observed.focused,h.get('holdings-form-status'));
  assert.equal(value.value,'-1.00'); assert.equal(h.modelSession.dirty,false); assert.equal(h.state.writes,0);
});

test('activity search preserves open position evidence and unfinished conflict decisions', async () => {
  const h = await workspacePage(); await h.openPosition();
  await h.choose('balance-account',h.modelSession.ledger.accounts.find(account => account.accountType === 'checking').accountId);
  h.get('balance-date').value = '2025-01-31'; h.get('balance-amount').value = '2300.00'; h.get('balance-source').value = 'INVENTED conflict';
  await h.get('balance-source').emit('input'); await h.click('stage-balance');
  const card = h.get('account-conflict').children.find(card => card.children.some(child => child.tagName === 'INPUT'));
  assert.ok(card);
  const reason = card.children.find(child => child.tagName === 'INPUT'); reason.value = 'INVENTED reason still being checked';
  const details = card.children.find(child => child.tagName === 'UL').children[0].children.find(child => child.tagName === 'DETAILS'); details.open = true; await details.emit('toggle');
  await h.search('INVENTED');
  assert.ok(h.get('account-conflict').children.includes(card));
  assert.equal(reason.value,'INVENTED reason still being checked'); assert.equal(details.open,true);
  await h.choose('review-only',true);
  assert.ok(h.get('account-conflict').children.includes(card));
});

test('switching the balance account cannot silently reuse another account evidence', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  await h.choose('balance-account',fixture.accounts.checking);
  h.get('balance-date').value = fixture.asOf; h.get('balance-amount').value = '42.00'; h.get('balance-source').value = 'INVENTED checking statement';
  h.observed.confirm = false;
  await h.choose('balance-account',fixture.accounts.mortgage);
  assert.equal(h.get('balance-account').value,fixture.accounts.checking); assert.equal(h.get('balance-amount').value,'42.00');
  h.observed.confirm = true;
  await h.choose('balance-account',fixture.accounts.mortgage);
  assert.equal(h.get('balance-amount').value,''); assert.equal(h.get('balance-source').value,'');
  assert.equal(h.get('stage-balance').disabled,true); assert.equal(h.modelSession.dirty,false);
});

test('reconciliation scope changes can be cancelled without losing components or statement evidence', async () => {
  const h = await workspacePage(); await h.openPosition();
  const mortgage = h.modelSession.ledger.accounts.find(account => account.accountType === 'mortgage').accountId;
  const loan = h.modelSession.ledger.accounts.find(account => account.accountType === 'auto-loan').accountId;
  await h.choose('reconcile-account',mortgage); await h.click('add-component');
  const [kind,amount,reference] = editorFields(h,'component-rows');
  amount.value='-1000.00'; reference.value='INVENTED component';
  h.get('reconcile-source').value='INVENTED January statement'; h.get('statement-full-month').checked=true;
  h.observed.confirm=false;
  await h.choose('reconcile-account',loan);
  assert.equal(h.get('reconcile-account').value,mortgage); assert.equal(editorFields(h,'component-rows')[1],amount);
  await h.choose('month-filter','2024-12');
  assert.equal(h.get('month-filter').value,'2025-01'); assert.equal(amount.value,'-1000.00'); assert.equal(h.get('statement-full-month').checked,true);
  h.observed.confirm=true; await h.choose('month-filter','2024-12');
  assert.equal(h.get('component-rows').children.length,0); assert.equal(h.get('reconcile-source').value,'');
});

test('anchor guidance handles leap February and December rollover', async () => {
  const h = await workspacePage(); await h.openPosition();
  const account = h.modelSession.ledger.accounts.find(account => account.accountType === 'mortgage').accountId;
  await h.choose('reconcile-account',account);
  for (const [month,opening,closing] of [['2024-02','2024-01-31','2024-02-29'],['2024-12','2024-11-30','2024-12-31'],['2025-01','2024-12-31','2025-01-31']]) {
    // Inject a legitimate month selection without relying on fixture activity coverage.
    h.get('month-filter').value=month; await h.get('month-filter').emit('change');
    assert.match(h.get('reconcile-anchor-help').textContent,new RegExp(opening+'.*'+closing));
  }
});

test('invalid as-of date and negative debt give actionable feedback without changing the ledger', async () => {
  const h = await workspacePage(); await h.openPosition();
  const previous=h.get('position-date').value;
  h.get('position-date').value=''; await h.get('position-date').emit('change');
  assert.equal(h.get('position-date').value,previous); assert.match(h.get('action-status').textContent,/valid position date/);
  await h.choose('balance-account',h.modelSession.ledger.accounts.find(account => account.accountType === 'mortgage').accountId);
  h.get('balance-date').value='2025-01-31'; h.get('balance-amount').value='-1.00'; h.get('balance-source').value='INVENTED negative debt';
  await h.get('balance-source').emit('input'); await h.click('stage-balance');
  assert.match(h.get('position-form-status').textContent,/nonnegative amount owed/); assert.equal(h.modelSession.dirty,false);
});

test('holding account changes protect row evidence and clear complete-scope declaration only on confirmation', async () => {
  const h = await workspacePage(); await h.openPosition();
  const account = h.modelSession.ledger.accounts.find(account => account.accountType === 'brokerage').accountId;
  await h.choose('holdings-account',account); await h.choose('holdings-scope','complete'); await h.click('add-holding');
  const [symbol] = editorFields(h,'holdings-rows'); symbol.value='INVENTED-ETF';
  h.observed.confirm=false; await h.choose('holdings-account','');
  assert.equal(h.get('holdings-account').value,account); assert.equal(symbol.value,'INVENTED-ETF');
  h.observed.confirm=true; await h.choose('holdings-account','');
  assert.equal(h.get('holdings-rows').children.length,0); assert.equal(h.get('holdings-scope').value,'partial');
});

test('focused pages preserve pending transaction editor text and selection across navigation and history', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail();
  await h.choose('correction-type','bank-correction');
  h.get('amount').value = '-123.456'; h.get('correction-rationale').value = 'INVENTED unfinished correction';
  await h.get('correction-rationale').emit('input');
  assert.equal(h.location.hash, '#activity-detail');
  assert.equal(h.get('transactions').hidden, true);
  assert.equal(h.get('activity-detail').hidden, false);
  const ledger = h.modelSession.ledger;
  for (const hash of ['#position','#reconciliation','#storage','#overview','#transactions']) {
    await h.navigate(hash);
    assert.equal(h.get(hash.slice(1)).hidden, false);
    assert.equal(h.get('activity-detail').hidden, true);
    assert.equal(h.modelSession.ledger, ledger);
    assert.equal(h.get('amount').value, '-123.456');
    assert.equal(h.get('correction-rationale').value, 'INVENTED unfinished correction');
  }
  await h.navigate('#activity-detail');
  assert.equal(h.get('stage-correction').disabled, false);
  await h.back(); assert.equal(h.get('transactions').hidden, false);
  await h.forward(); assert.equal(h.get('activity-detail').hidden, false);
  assert.equal(h.get('amount').value, '-123.456');
  assert.equal(h.state.writes, 0); assert.equal(h.state.connects.length, 1);
});

test('balances, holdings and statement drafts survive page changes with their distinct scope', async () => {
  const h = await workspacePage(); await h.openPosition();
  const fixture = h.modelSession.ledger;
  const mortgage = fixture.accounts.find(account => account.accountType === 'mortgage').accountId;
  await h.choose('reconcile-account',mortgage); await h.click('add-component'); await h.click('add-holding');
  const component = editorFields(h,'component-rows'), holding = editorFields(h,'holdings-rows');
  component[1].value = '-100.00'; component[2].value = 'INVENTED pending mortgage evidence';
  holding[0].value = 'INVENTED-ETF'; holding[2].value = '0.000123'; holding[3].value = '12.0001';
  h.get('statement-full-month').checked = true;
  h.get('balance-amount').value = '123.4567'; h.get('balance-source').value = 'INVENTED pending balance';
  const month = h.get('month-filter').value, date = h.get('position-date').value;
  for (const hash of ['#account','#storage','#reconciliation','#overview','#position']) {
    await h.navigate(hash);
    assert.equal(h.get('balance-amount').value, '123.4567');
    assert.equal(component[1].value, '-100.00'); assert.equal(holding[2].value, '0.000123');
    assert.equal(h.get('statement-full-month').checked, true);
    assert.equal(h.get('month-filter').value, month); assert.equal(h.get('position-date').value, date);
  }
  assert.equal(h.get('month-scope').hidden, true);
  assert.equal(h.get('position-date-scope').hidden, false);
  assert.equal(h.state.writes, 0);
});

test('staged changes persist across pages and explicit save remains available without five sticky actions', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount('-150.00');
  const proposed = structuredClone(h.modelSession.ledger);
  assert.equal(h.get('draft-bar').hidden, false);
  assert.match(h.get('draft-summary').textContent, /1 unsaved change/);
  // The bar opens the list of unsaved changes in place.
  const hash = h.location.hash;
  assert.equal(h.get('draft-changes').hidden, true);
  await h.click('draft-status-link');
  assert.equal(h.get('draft-changes').hidden, false);
  assert.equal(h.get('draft-status-link').attributes['aria-expanded'], 'true');
  assert.equal(h.location.hash, hash, 'opening the list does not navigate');
  const steps = h.get('draft-changes-list').children;
  assert.equal(steps.length, 1);
  assert.match(text(steps[0]), /Changed a transaction/);
  await h.click('draft-status-link');
  assert.equal(h.get('draft-changes').hidden, true);
  for (const page of ['#storage','#account','#reconciliation','#overview']) await h.navigate(page);
  assert.deepEqual(h.modelSession.ledger, proposed); assert.equal(h.state.writes, 0);
  await h.click('save-ledger');
  assert.equal(h.state.writes, 1); assert.equal(h.get('draft-bar').hidden, true, 'a clean verified save leaves nothing to save');
  assert.equal(h.location.hash, '#overview');
  assert.deepEqual(await h.storedLedger(), proposed);
});

test('page navigation after automatically recovered save preserves verified ledger without duplicate writes', async () => {
  const h=await workspacePage();await h.click('open-ledger');await h.stageAmount();const draft=structuredClone(h.modelSession.ledger);
  h.state.loseResponse=true;await h.click('save-ledger');assert.equal(h.modelSession.recoveryOutcome,'saved');assert.equal(h.modelSession.unverified,false);
  const writes=h.state.writes;await h.navigate('#position');await h.navigate('#storage');
  assert.deepEqual(h.modelSession.ledger,draft);assert.equal(h.state.writes,writes);assert.equal(h.get('save-ledger').disabled,true);assert.equal(h.get('draft-bar').hidden,true);
});

test('retired review links open the Needs review list, and opening a folder leaves the start screen for Home', async () => {
  const h = await workspacePage();
  assert.equal(h.get('workspace-scope').hidden,true);
  assert.equal(h.get('welcome-panel').hidden,false);
  await h.click('open-ledger'); await h.choose('month-filter', '');
  assert.equal(h.location.hash,'#overview');
  assert.equal(h.get('welcome-panel').hidden,true);
  assert.equal(h.get('workspace-scope').hidden,false);
  await h.navigate('#review'); await new Promise(setImmediate);
  assert.equal(h.location.hash,'#transactions');
  assert.equal(h.get('transactions').hidden,false);
  assert.equal(h.get('review-only').checked,true);
  assert.match(h.get('filter-count').textContent,/108 matching activities of 253/);
  assert.equal(records(h).every(row => row.attributes['data-review'] === 'true'),true);
  // Only activity decisions are waiting, so the source-row section stays out of the way.
  assert.equal(h.get('review-section').hidden,true);
  assert.equal(h.state.writes,0); assert.equal(h.state.connects.length,1);
});

test('closing detail and loading a replacement ledger never leaves a blank detail route', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail();
  await h.click('close-detail');
  assert.equal(h.location.hash,'#transactions');
  assert.equal(h.get('resume-detail').hidden,true);
  await h.navigate('#activity-detail');
  assert.equal(h.location.hash,'#transactions');
  await h.detail(); await h.navigate('#storage'); await h.openPosition();
  await h.navigate('#activity-detail');
  assert.equal(h.get('transactions').hidden,false);
  assert.equal(h.get('activity-detail').hidden,true);
});


test('a completed ledger open respects navigation chosen while verification was pending', async () => {
  const h = await workspacePage(); await h.navigate('#storage');
  h.state.openGate = deferred();
  const opening = h.click('open-ledger');
  await h.until(() => h.state.snapshotReads === 1);
  await h.navigate('#review');
  h.state.openGate.resolve(); await opening;
  assert.equal(h.location.hash, '#transactions');
  assert.equal(h.get('transactions').hidden, false);
  assert.equal(h.modelSession.mode, 'saved');
  assert.equal(h.state.writes, 0);
});

test('unknown posting status opens the usable editor and explicit evidence clears only that review reason', async () => {
  const h=await workspacePage();await h.click('open-ledger');
  await h.detail('INVENTED BROKERAGE FEE');
  assert.equal(h.get('correction-type').value,'posting-status-correction');
  assert.equal(h.get('posting-status-field').hidden,false);
  assert.equal(h.get('posting-status').value,'unknown');
  assert.equal(h.get('posting-date-field').hidden,true);
  assert.equal(h.get('posting-date').value,'');
  h.get('correction-rationale').value='Invented January statement confirms the fee posted';
  await h.get('correction-rationale').emit('input');
  await h.choose('posting-status','posted');
  assert.equal(h.get('posting-date-field').hidden,false);
  assert.equal(h.get('posting-date').required,true);
  assert.equal(h.get('stage-correction').disabled,true);
  h.get('posting-date').value='2025-02-30';await h.get('posting-date').emit('input');
  assert.equal(h.get('stage-correction').disabled,true);
  h.get('posting-date').value='2025-01-26';await h.get('posting-date').emit('input');
  assert.equal(h.get('stage-correction').disabled,false);
  await h.click('stage-correction');
  assert.match(h.get('detail-description').textContent,/posted/);
  assert.doesNotMatch(h.get('detail-description').textContent,/Posting status unknown/);
  assert.match(h.get('detail-description').textContent,/Not classified/);
  assert.match(text(h.get('detail-history')),/unknown \(no posting date\).*posted \(2025-01-26\)/);
  assert.match(text(h.get('detail-history')),/Invented January statement/);
  assert.equal(h.state.writes,0);
  assert.deepEqual(h.modelSession.ledger.activities,recipe.ledger.activities);
  assert.deepEqual(h.modelSession.ledger.observations,recipe.ledger.observations);
  await h.choose('correction-type','classification');await h.choose('classification','spending');
  h.get('correction-rationale').value='Invented fee is an expense';await h.get('correction-rationale').emit('input');
  await h.click('stage-correction');
  assert.doesNotMatch(h.get('detail-description').textContent,/Needs review/);
  const proposal=structuredClone(h.modelSession.ledger);
  await h.click('save-ledger');assert.equal(h.state.writes,1);
  assert.deepEqual(await h.storedLedger(),proposal);
  await h.click('reopen-ledger');await h.detail('INVENTED BROKERAGE FEE');
  assert.equal(h.get('posting-status').value,'posted');assert.equal(h.get('posting-date').value,'2025-01-26');
  assert.doesNotMatch(h.get('detail-description').textContent,/Needs review/);
});

test('posting editor preserves unfinished fields across navigation and rejects no-op without staging', async () => {
  const h=await workspacePage();await h.click('open-ledger');await h.detail('INVENTED BROKERAGE FEE');
  h.get('correction-rationale').value='Invented unchanged unknown status';await h.get('correction-rationale').emit('input');
  const before=structuredClone(h.modelSession.ledger);
  await h.click('stage-correction');
  assert.match(h.get('action-status').textContent,/unchanged/);assert.deepEqual(h.modelSession.ledger,before);
  await h.choose('posting-status','posted');h.get('posting-date').value='2025-01-26';await h.get('posting-date').emit('input');
  h.get('correction-rationale').value='Invented date waiting for review';await h.get('correction-rationale').emit('input');
  await h.navigate('#overview');await h.back();
  assert.equal(h.get('posting-status').value,'posted');assert.equal(h.get('posting-date').value,'2025-01-26');
  assert.equal(h.get('correction-rationale').value,'Invented date waiting for review');
  assert.deepEqual(h.modelSession.ledger,before);assert.equal(h.state.writes,0);
  await h.click('close-detail');assert.deepEqual(h.modelSession.ledger,before);
});

test('pending or unknown corrections clear effective posting date and never submit a hidden date', async () => {
  const h=await workspacePage();await h.click('open-ledger');await h.detail('INVENTED BROKERAGE FEE');
  await h.choose('posting-status','posted');h.get('posting-date').value='2025-01-26';await h.get('posting-date').emit('input');
  h.get('correction-rationale').value='Invented confirmation';await h.get('correction-rationale').emit('input');await h.click('stage-correction');
  for(const status of ['pending','unknown']) {
    await h.choose('posting-status',status);
    assert.equal(h.get('posting-date-field').hidden,true);assert.equal(h.get('posting-date').disabled,true);
    assert.equal(h.get('posting-date').required,false);
    h.get('correction-rationale').value='Invented status corrected to '+status;await h.get('correction-rationale').emit('input');
    await h.click('stage-correction');
    assert.deepEqual(h.modelSession.ledger.events.at(-1).proposedValues,{lifecycleStatus:status,postedDate:null});
    assert.equal(h.get('posting-date').value,'');
  }
  assert.match(h.get('detail-description').textContent,/Posting status unknown/);
  await h.click('undo-last-change');assert.equal(h.get('posting-status').value,'pending');
  assert.equal(h.state.writes,0);
});

test('Storage warns on full-snapshot v1 and hides the notice for a new lean-ledger v1 folder', async () => {
  const h = await workspacePage();
  assert.match(h.get('storage-format').textContent, /No saved format currently verified/);
  await h.click('open-ledger');
  assert.match(h.get('storage-format').textContent, /Last verified saved format: full-snapshot-v1/);
  assert.equal(h.get('storage-deprecation-notice').hidden, false);
  await h.click('storage-migration-link');
  assert.equal(h.get('full-snapshot-migration').open, true);
  await h.click('release-ledger');
  assert.match(h.get('storage-format').textContent, /No saved format currently verified/);
  assert.equal(h.get('storage-deprecation-notice').hidden, true);
  await h.click('create-ledger');
  assert.match(h.get('storage-format').textContent, /Last verified saved format: lean-ledger-v1/);
  assert.equal(h.get('storage-deprecation-notice').hidden, true);
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /Move a full-snapshot v1 folder to lean ledger v1/);
  assert.match(html, /Download an encrypted backup/);
  assert.match(html, /Restore backup to new empty folder/);
  assert.match(html, /The app compares the restored ledger and report data with the backup/);
  assert.match(html, /does not change the source's saved records or delete the folder/);
});

test('Activity can group by transaction type without changing Home totals', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#transactions'); await h.choose('month-filter', '');
  const summary = text(h.get('summary-cards'));
  await h.choose('activity-grouping', 'type');
  const rows = records(h), headers = h.get('transaction-rows').children.filter(row => row.className.includes('type-group'));
  assert.ok(headers.length > 1);
  assert.equal(new Set(rows.map(row => row.attributes['data-kind'])).size > 1, true);
  assert.deepEqual(rows.map(row => row.attributes['data-kind']), [...rows.map(row => row.attributes['data-kind'])].sort());
  assert.deepEqual(headers.map(row => row.attributes['data-group-type']), [...new Set(rows.map(row => row.attributes['data-kind']))]);
  assert.ok(headers.every(row => text(row).toLowerCase().includes(row.attributes['data-group-type'].replaceAll('-', ' '))));
  assert.equal(text(h.get('summary-cards')), summary);
  await h.choose('activity-grouping', 'month');
  assert.equal(h.get('transaction-rows').children.some(row => row.className.includes('type-group')), false);
});


test('Home recent activity ignores Activity search, review filter and pagination, and returns focus after inspection', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', '');
  const recent = h.get('recent-activities');
  assert.equal(recent.children.length, 4);
  const original = text(recent), count = h.get('attention-count').textContent;
  await h.navigate('#transactions');
  await h.search('a deliberately unmatched invented phrase');
  await h.choose('review-only', true);
  assert.equal(records(h).length, 0);
  assert.equal(text(recent), original);
  assert.equal(h.get('attention-count').textContent, count);
  await h.navigate('#overview');
  const button = recent.children[0];
  await button.click(); assert.equal(h.location.hash, '#activity-detail');
  assert.match(h.get('detail-description').textContent, /Invented/i);
  await h.click('close-detail');
  assert.equal(h.location.hash, '#overview'); assert.equal(h.observed.focused, button);
  assert.equal(h.state.writes, 0); assert.equal(h.state.connects.length, 1);
});

test('Home recent records follow account and month scope and preserve exact displayed source amounts', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  await h.choose('month-filter', '2025-01');
  const account = h.get('account-filter').children.find(option => option.value && /checking/i.test(option.textContent));
  await h.choose('account-filter', account.value);
  const recent = h.get('recent-activities');
  assert.ok(recent.children.length > 0 && recent.children.length <= 4);
  for (const button of recent.children) {
    assert.match(text(button), /2025-01-/);
    assert.ok(text(button).includes(account.textContent));
    assert.match(text(button), /\$[\d,]+\.\d{2}/);
  }
  assert.match(h.get('overview-review-title').textContent, /needs? a decision|Nothing to review/);
  assert.equal(h.state.writes, 0);
});


test('transaction rows open from their text while selection and bubbled button clicks remain safe', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  const row = records(h)[0], button = row.children.at(-1).children[0];
  h.window.getSelection = () => ({toString: () => 'Selected source description'});
  await row.emit('click', {target:row.children[1]});
  assert.equal(h.location.hash, '#transactions');
  h.window.getSelection = () => ({toString: () => ''});
  await row.emit('click', {target:row.children[1]});
  assert.equal(h.location.hash, '#activity-detail');
  await h.click('close-detail'); assert.equal(h.location.hash, '#transactions');
  await row.emit('click', {target:button});
  assert.equal(h.location.hash, '#transactions');
  await button.click(); assert.equal(h.location.hash, '#activity-detail');
  assert.equal(h.state.writes, 0);
});

test('an account with no activity shows an honest Home empty state and a separate coverage action', async () => {
  const h = await workspacePage(); await h.openPosition();
  const loan = h.get('account-filter').children.find(option => /auto loan/i.test(option.textContent));
  await h.choose('account-filter', loan.value);
  assert.match(text(h.get('recent-activities')), /No activity/);
  assert.equal(h.get('attention-count').textContent, '0');
  assert.match(h.get('overview-review-title').textContent, /Coverage still needs separate reconciliation/);
  assert.match(text(h.get('review-queue')), /Check balances against your bank/);
  assert.equal(h.state.writes, 0);
});

test('adversarial: reopening the same Home record preserves an unfinished transaction edit', async () => {
  const h = await workspacePage(); await h.openPosition();
  await h.get('recent-activities').children[0].click();
  h.get('correction-rationale').value = 'INVENTED unfinished explanation';
  await h.get('correction-rationale').emit('input');
  await h.navigate('#overview'); await h.get('recent-activities').children[0].click();
  assert.equal(h.get('correction-rationale').value, 'INVENTED unfinished explanation');
  assert.equal(h.observed.confirmations.length, 0);
  assert.equal(h.state.writes, 0);
});

test('adversarial: cancelling replacement or close keeps the unfinished editor and staged graph', async () => {
  const h = await workspacePage(); await h.openPosition();
  const recent = h.get('recent-activities'); await recent.children[0].click();
  const title = h.get('detail-title').textContent, graph = structuredClone(h.modelSession.ledger);
  h.get('correction-rationale').value = 'INVENTED keep this unfinished edit';
  await h.get('correction-rationale').emit('input');
  h.observed.confirm = false;
  await h.navigate('#overview'); await recent.children[1].click();
  assert.equal(h.get('detail-title').textContent, title);
  assert.equal(h.get('correction-rationale').value, 'INVENTED keep this unfinished edit');
  await recent.children[0].click(); await h.click('close-detail');
  assert.equal(h.location.hash, '#activity-detail');
  assert.ok(h.observed.confirmations.length >= 2);
  h.observed.confirm = true; await h.click('close-detail');
  assert.equal(h.location.hash, '#overview');
  assert.deepEqual(h.modelSession.ledger, graph); assert.equal(h.state.writes, 0);
});

test('adversarial: Home identifies unknown posting status as excluded rather than just needing review', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail('INVENTED BROKERAGE FEE');
  const broker = h.modelSession.ledger.accounts.find(account => account.accountType === 'brokerage');
  await h.choose('account-filter', broker.accountId); await h.navigate('#overview');
  assert.match(text(h.get('recent-activities')), /Unknown status · excluded/);
  assert.equal(h.state.writes, 0);
});

test('adversarial: pending classified spending is labeled as excluded in both Home and Activity', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail('INVENTED BROKERAGE FEE');
  await h.choose('posting-status', 'pending');
  h.get('correction-rationale').value = 'INVENTED pending evidence'; await h.get('correction-rationale').emit('input');
  await h.click('stage-correction');
  await h.choose('correction-type', 'classification'); await h.choose('classification', 'spending');
  h.get('correction-rationale').value = 'INVENTED fee classification'; await h.get('correction-rationale').emit('input');
  await h.click('stage-correction');
  const broker = h.modelSession.ledger.accounts.find(account => account.accountType === 'brokerage');
  await h.choose('account-filter', broker.accountId);
  assert.match(text(h.get('recent-activities')), /Pending · excluded/);
  assert.match(text(h.get('transaction-rows')), /Pending · excluded/);
  assert.equal(h.state.writes, 0);
});

test('adversarial: unstaged editor text participates in replacement and unload guards, clean editors do not', async () => {
  const h = await workspacePage(); await h.openPosition();
  await h.get('recent-activities').children[0].click();
  let prevented = false;
  await h.event('beforeunload', {preventDefault() { prevented = true; }});
  assert.equal(prevented, false);
  h.get('correction-rationale').value = 'INVENTED unsent explanation';
  await h.get('correction-rationale').emit('input');
  await h.event('beforeunload', {preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  const graph = structuredClone(h.modelSession.ledger);
  h.observed.confirm = false; await h.click('open-ledger');
  assert.deepEqual(h.modelSession.ledger, graph);
  assert.equal(h.get('correction-rationale').value, 'INVENTED unsent explanation');
  h.observed.confirm = true; await h.click('close-detail');
  prevented = false;
  await h.event('beforeunload', {preventDefault() { prevented = true; }});
  assert.equal(prevented, false); assert.equal(h.state.writes, 0);
});


test('Home reads stay cached during Activity filtering and invalidate with scope or ledger changes', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  const initial = h.state.homeReads;
  await h.search('INVENTED'); await h.click('show-more');
  await h.choose('review-only', true); await h.search('UTILITY');
  assert.equal(h.state.homeReads, initial);
  await h.choose('month-filter', '2025-01');
  assert.equal(h.state.homeReads, initial + 1);
  const account = h.get('account-filter').children.find(option => option.value && /checking/i.test(option.textContent));
  await h.choose('account-filter', account.value);
  assert.equal(h.state.homeReads, initial + 2);
  await h.choose('review-only', false);
  const beforeEdit = h.state.homeReads;
  await h.stageAmount('-151.00');
  assert.equal(h.state.homeReads, beforeEdit + 1);
  assert.equal(h.modelSession.dirty, true);
});

test('developer diagnostics self-test stays local and exposes copyable context', async () => {
  const p = await workspacePage();
  await p.get('diagnostic-self-test').click();
  const panels = p.diagnostics();
  const find = (node, tag) => node.tagName === tag ? node : node.children.map(child => find(child, tag)).find(Boolean);
  const report = JSON.parse(find(panels.at(-1), 'TEXTAREA').value);
  assert.equal(report.error.code, 'diagnostic-self-test');
  assert.equal(report.where.actionId, 'diagnostic-self-test');
  assert.equal(report.where.page, 'storage');
  assert.equal(p.state.writes, 0);
  assert.equal(p.state.connects.length, 0);
  assert.ok(p.get('recent-problems').children.length > 0);
});

// The report must distinguish one save from requests accumulated while connected.
test('failed save reports its own request window and clears it before the next action', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.stageAmount();
  let time = 0;
  const metrics = createDriveRequestMetrics({now: () => time});
  h.lifecycle.requestMetrics = metrics;
  const fetch = metrics.wrapFetch(async () => { time += 20; return {status:200}; });
  await fetch('https://example.invalid', {method:'GET'});
  time += 1000;
  h.state.measureSave = () => fetch('https://example.invalid', {method:'PATCH'});
  h.state.failSave = true;
  await h.click('save-ledger');
  const find = (node, tag) => node.tagName === tag ? node : node.children.map(child => find(child, tag)).find(Boolean);
  const report = JSON.parse(find(h.diagnostics().at(-1), 'TEXTAREA').value);
  assert.equal(report.where.actionId, 'save-ledger');
  assert.equal(report.requests.requests, 2);
  assert.equal(report.requests.elapsedMs, 1040);
  assert.equal(report.actionRequests.requests, 1);
  assert.equal(report.actionRequests.patch, 1);
  assert.equal(report.actionRequests.elapsedMs, 20);
  // A later action must never inherit the failed save's measurements.
  await h.get('diagnostic-self-test').click();
  const next = JSON.parse(find(h.diagnostics().at(-1), 'TEXTAREA').value);
  assert.equal(next.error.code, 'diagnostic-self-test');
  assert.equal(next.actionRequests, undefined);
  h.state.snapshotError = true;
  await h.click('open-ledger');
  const reopened = JSON.parse(find(h.diagnostics().at(-1), 'TEXTAREA').value);
  assert.equal(reopened.where.actionId, 'open-ledger');
  assert.equal(reopened.actionRequests.requests, 0);
});

test('successful storage timing stays tab-local, labels unavailable counts and clears explicitly',async()=>{
 const h=await workspacePage();await h.click('open-ledger');
 const summary=JSON.parse(h.get('success-metrics').textContent);
 assert.equal(summary.action,'open');assert.equal(summary.requestCoverage,'unavailable');
 assert.equal(summary.requests,null);assert.equal(summary.manifestPatches,null);assert.equal(summary.path,'unavailable');
 assert.equal(h.session.size,0);assert.doesNotMatch(JSON.stringify(summary),/invented|ledgerId|copyId|rootHash|https:/);
 await h.click('clear-success-metrics');assert.match(h.get('success-metrics').textContent,/No successful action/);
});

test('privacy close clears financial display and unfinished forms only after explicit confirmation', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.detail();
  h.get('correction-rationale').value = 'Invented unfinished private note';
  for (const id of ['balance-source','balance-amount','holdings-source','new-account-name','backup-password','backup-password-confirm','restore-password']) h.get(id).value = 'Invented private form value';
  h.observed.confirm = false;
  await h.click('release-ledger');
  assert.equal(h.state.releases, 0);
  assert.equal(h.get('correction-rationale').value, 'Invented unfinished private note');
  assert.notEqual(h.modelSession.ledger, null);
  h.observed.confirm = true;
  await h.click('release-ledger');
  assert.equal(h.modelSession.ledger, null);
  for (const id of ['correction-rationale','balance-source','balance-amount','holdings-source','new-account-name','backup-password','backup-password-confirm','restore-password']) assert.equal(h.get(id).value, '', id);
  for (const id of ['detail-title','detail-description','detail-amount']) assert.equal(h.get(id).textContent, '', id);
  assert.match(h.observed.confirmations.at(-1), /cleared from this tab/);
  assert.match(h.get('action-status').textContent, /does not erase browser or device traces/);
  assert.equal(h.get('activity-detail').hidden, true);
  assert.equal(h.get('overview-loaded').hidden, true);
  assert.equal(h.get('welcome-panel').hidden, false);
});

for (const action of ['release-ledger','open-ledger']) test(`${action} protects unfinished position evidence even when the saved ledger is clean`, async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  const ledger = h.modelSession.ledger;
  h.get('balance-amount').value = '123.45';
  h.get('balance-source').value = 'Invented unstaged statement';
  h.observed.confirm = false;
  const connections = h.state.connects.length;
  await h.click(action);
  assert.equal(h.observed.confirmations.length, 1);
  assert.equal(h.state.releases, 0);
  assert.equal(h.state.connects.length, connections);
  assert.equal(h.modelSession.ledger, ledger);
  assert.equal(h.get('balance-amount').value, '123.45');
  assert.equal(h.get('balance-source').value, 'Invented unstaged statement');
});

test('unavailable storage actions stay visible, explain prerequisites and reject activation', async () => {
  const h = await workspacePage();
  const actions = ['export-backup','backup-save-first','backup-saved-only','restore-backup','verify-save-outcome','retry-save','recover-ledger','recover-stale','save-ledger'];
  for (const id of actions) {
    assert.equal(Boolean(h.get(id).hidden), false, id + ' stays visible within its contextual panel');
    assert.equal(h.get(id).disabled, true, id + ' is disabled');
    assert.equal(h.get(id).attributes['aria-describedby'], id + '-help');
    assert.ok(h.get(id + '-help').textContent.length > 10, id + ' explains prerequisite');
    await h.get(id).emit('click');
  }
  assert.equal(h.state.connects.length, 0); assert.equal(h.state.writes, 0); assert.equal(h.state.recovers, 0);
  await h.click('open-ledger');
  assert.equal(h.get('save-ledger').hidden, false); assert.equal(h.get('save-ledger').disabled, true);
  assert.match(h.get('save-ledger-help').textContent, /make a change before saving/i);
});

test('visible recovery actions keep state and offline gates, with readable explanations', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  for (const id of ['restore-backup','retry-save','recover-ledger','recover-stale','backup-save-first','backup-saved-only']) {
    assert.equal(h.get(id).hidden, false, id); assert.equal(h.get(id).disabled, true, id);
  }
  h.modelSession.recoveryOutcome = 'not-saved';
  h.modelSession.unverified = true;
  await h.event('online');
  assert.equal(h.get('retry-save').disabled, false);
  assert.match(h.get('retry-save-help').textContent, /explicit confirmation/);
  h.navigator.onLine = false; await h.event('offline');
  for (const id of ['retry-save','verify-save-outcome','recover-ledger','recover-stale','release-ledger']) {
    assert.equal(h.get(id).hidden, false, id); assert.equal(h.get(id).disabled, true, id);
    assert.match(h.get(id + '-help').textContent, /internet/, id);
    await h.get(id).emit('click');
  }
  assert.equal(h.state.releases, 0); assert.equal(h.state.recovers, 0); assert.equal(h.state.writes, 0);
});

test('release stays visible but disabled until ownership and save outcome permit verified closure', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  const coordinator = h.lifecycle.coordinator;
  const original = Object.getOwnPropertyDescriptor(coordinator, 'canWrite');
  Object.defineProperty(coordinator, 'canWrite', {configurable:true,value:false});
  await h.event('online');
  assert.equal(h.get('release-ledger').disabled, true);
  assert.match(h.get('release-ledger-help').textContent, /no longer holds the folder/);
  await h.get('release-ledger').emit('click'); assert.equal(h.state.releases, 0);
  if (original) Object.defineProperty(coordinator, 'canWrite', original); else delete coordinator.canWrite;
  Object.defineProperty(h.lifecycle.engine, 'recoveryRequired', {configurable:true,value:true}); await h.event('online');
  assert.equal(h.get('release-ledger').disabled, true);
  assert.match(h.get('release-ledger-help').textContent, /interrupted save/);
  delete h.lifecycle.engine.recoveryRequired;
  h.modelSession.pendingSave = {lifecycle:h.lifecycle,priorSequence:0};
  Object.defineProperty(h.lifecycle.engine, 'saveAttempt', {configurable:true,value:{sequence:1,authorityDispatched:true}});
  await h.event('online');
  assert.equal(h.get('release-ledger').disabled, true);
  assert.match(h.get('release-ledger-help').textContent, /save outcome/);
  await h.get('release-ledger').emit('click'); assert.equal(h.state.releases, 0);
  delete h.lifecycle.engine.saveAttempt; h.modelSession.pendingSave = null;
  h.modelSession.recoveryOutcome = 'not-saved';
  await h.event('online');
  assert.equal(h.get('release-ledger').disabled, false, 'verified not-saved draft can be explicitly discarded');
});

const inventedHistory = (workbook = 'Invented monthly records.xlsx', amount = '123.4500') => ({
  format:'finance-tracker-historical-monthly-summaries',version:1,
  expectedMonthRange:{start:'2023-01',end:'2023-03'},
  records:[{
    month:'2023-01',
    summary:{incomeTotal:{amount,currency:'USD'},expenseTotal:{amount:'0.00',currency:'USD'},netWorthSnapshot:{amount:'912.34',currency:'USD'}},
    provenance:{workbook,worksheet:'Monthly',mapping:'invented-v1'},scope:{kind:'aggregate'}
  }]
});
function historyTestFile(data, gate) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  return {size:bytes.byteLength,async arrayBuffer() { if (gate) await gate.promise; return bytes.buffer; }};
}
async function selectHistoryFile(h, file) {
  const picker = h.get('historical-summary-file');
  picker.files = [file]; picker.value = 'invented.json';
  await picker.emit('change');
}

test('Storage history preview shows gaps and conflicts, then stages locally and independently reopens saved data', async () => {
  const h = await workspacePage();
  await h.navigate('#workbook');
  assert.equal(h.get('historical-summary-stage').disabled,true);
  await h.click('open-ledger');
  await h.navigate('#workbook');
  const file = inventedHistory('<img src="invalid">');
  file.records.push({...inventedHistory('Other invented source.xlsx','20.00').records[0]});
  await selectHistoryFile(h,historyTestFile(file));
  await h.click('historical-summary-preview');
  assert.match(h.get('historical-preview-status').textContent,/2 expected month\(s\) absent/);
  assert.match(text(h.get('historical-summary-workflow')),/overlapping month summaries/);
  assert.match(text(h.get('historical-preview-rows')),/<img src="invalid">/);
  assert.match(text(h.get('historical-preview-rows')),/Expenses: 0.00 USD/);
  for (const [choice, rationale] of [['accept','Verified synthetic primary source'],['accept','Overlapping alternate source']].entries()) {
    await h.choose('historical-record-' + choice + '-action',rationale[0]);
    const field = h.get('historical-record-' + choice + '-reason');
    field.value = rationale[1]; await field.emit('input');
  }
  assert.equal(h.get('historical-summary-stage').disabled,true);
  assert.match(h.get('historical-stage-help').textContent,/at most one source/);
  await h.choose('historical-record-1-action','exclude');
  assert.equal(h.state.writes,0);
  assert.equal(h.get('historical-summary-stage').disabled,false);
  await h.click('historical-summary-stage');
  assert.equal(h.state.writes,0);
  assert.equal(h.modelSession.dirty,true);
  assert.match(text(h.get('historical-month-view')),/Historical workbook summary/);
  assert.match(text(h.get('historical-month-view')),/123.4500 USD/);
  assert.match(text(h.get('historical-month-view')),/Net-worth snapshot \(workbook\): 912.34 USD/);
  assert.match(text(h.get('historical-month-view')),/Other invented source.xlsx/);
  assert.equal(h.get('historical-reconcile-stage').disabled,true);
  assert.match(h.get('historical-reconcile-help').textContent,/workbook summary remains the source/);
  await h.click('save-ledger');
  assert.equal(h.state.writes,1);
  const saved = await h.storedLedger();
  assert.deepEqual(saved.historicalSummaryBatches[0].entries.map(row => row.action),['accept','exclude']);
  await h.click('reopen-ledger');
  assert.match(text(h.get('historical-month-view')),/123.4500 USD/);
  assert.equal(h.modelSession.dirty,false);
  await h.click('release-ledger');
  assert.doesNotMatch(text(h.get('historical-summary-workflow')),/123.4500|Other invented source/);
  assert.equal(h.get('historical-summary-stage').disabled,true);
});

test('Home shows workbook spending its categories do not cover as a hatched Not broken down row', async () => {
  const h = await workspacePage();
  await h.click('open-ledger');
  await h.navigate('#workbook');
  const file = inventedHistory('Invented workbook.xlsx', '900.00');
  // The fixture imports cover 2025. An import that overlaps a workbook month replaces it (history-migration.test.mjs).
  file.records[0].month = '2024-12'; file.expectedMonthRange = {start:'2024-12', end:'2024-12'};
  file.records[0].summary.expenseTotal.amount = '600.00';
  file.records[0].breakdowns = {expenseCategories:{complete:false, items:[{label:'Invented living', amount:{amount:'450.00', currency:'USD'}}]}};
  await selectHistoryFile(h, historyTestFile(file));
  await h.click('historical-summary-preview');
  await h.choose('historical-record-0-action', 'accept');
  const reason = h.get('historical-record-0-reason');
  reason.value = 'Verified invented source'; await reason.emit('input');
  await h.click('historical-summary-stage');
  await h.navigate('#overview');
  await h.choose('month-filter', '2025-01');
  assert.doesNotMatch(h.get('summary-scope').textContent, /Reported/, 'an imported month never uses the workbook');
  await h.click('period-prev');
  assert.equal(h.get('month-filter').value, '2024-12');
  assert.match(h.get('summary-scope').textContent, /Reported/, 'a workbook month with no overlapping import keeps the workbook');
  const rows = h.get('category-legend').children.map(item => item.children[0]);
  assert.deepEqual(rows.map(row => row.attributes['aria-label']),
    ['Invented living, $450.00, 75% of spending', 'Not broken down, $150.00, 25% of spending'], 'the uncovered amount stays visible, never dropped');
  assert.equal(findText(rows[1], child => child.className === 'swatch').dataset.slot, 'none', 'missing detail is hatched, not a category colour');
  await rows[1].click();
  assert.match(text(h.get('category-readout')), /History totals without a category for this amount/);
  assert.equal(findText(h.get('category-readout'), child => child.tagName === 'BUTTON'), null, 'there are no records to open in Activity');
  assert.equal(h.state.writes, 0);
});

test('late historical file reads cannot overwrite a newer selection or resurrect discarded preview after navigation', async () => {
  const h = await workspacePage();
  await h.click('open-ledger');
  await h.navigate('#workbook');
  const first = deferred();
  await selectHistoryFile(h,historyTestFile(inventedHistory('Old file.xlsx'),first));
  const stale = h.click('historical-summary-preview');
  await selectHistoryFile(h,historyTestFile(inventedHistory('New file.xlsx','42.00')));
  await h.click('historical-summary-preview');
  first.resolve(); await stale;
  assert.match(text(h.get('historical-preview-rows')),/New file.xlsx/);
  assert.doesNotMatch(text(h.get('historical-preview-rows')),/Old file.xlsx/);
  const next = deferred();
  await selectHistoryFile(h,historyTestFile(inventedHistory('Removed file.xlsx'),next));
  const pending = h.click('historical-summary-preview');
  await h.navigate('#overview');
  next.resolve(); await pending;
  await h.navigate('#workbook');
  assert.equal(h.get('historical-summary-file').value,'');
  assert.equal(h.get('historical-summary-stage').disabled,true);
  assert.doesNotMatch(text(h.get('historical-summary-workflow')),/(New|Removed) file.xlsx/);
  assert.equal(h.state.writes,0);
});

test('Storage reconciliation switches only cash-flow source, preserves net worth and requires explicit confirmation', async () => {
  const {ledger} = replayFixture();
  const setupSession = new CanonicalWorkspaceSession({storage:{lifecycle:null},online:()=>true});
  setupSession.preview(ledger);
  setupSession.correct({activityId:ledger.activities[0].activityId,type:'classification',activityKind:'spending',rationale:'Invented source reviewed'});
  const h = await workspacePage({ledger:setupSession.ledger});
  await h.click('open-ledger');
  await h.navigate('#workbook');
  const file = inventedHistory();
  file.expectedMonthRange = {start:'2026-01',end:'2026-01'};
  file.records[0].month = '2026-01';
  file.records[0].scope = {kind:'accounts',accountIds:[ledger.accounts[0].accountId]};
  await selectHistoryFile(h,historyTestFile(file));
  await h.click('historical-summary-preview');
  await h.choose('historical-record-0-action','accept');
  const reviewReason = h.get('historical-record-0-reason');
  reviewReason.value = 'Verified invented source'; await reviewReason.emit('input');
  await h.click('historical-summary-stage');
  assert.match(text(h.get('historical-month-view')),/Historical workbook summary/);
  assert.match(text(h.get('historical-month-view')),/Invented replay account/);
  const button = h.get('historical-reconcile-stage');
  assert.equal(button.disabled,true);
  for (const [field, value] of [['reason','All in-scope source records checked'],['evidence','Invented January records']]) {
    const control = h.get('historical-reconcile-' + field);
    assert.equal(control.disabled,false);
    control.value = value; await control.emit('input');
  }
  assert.equal(button.disabled,true);
  await h.choose('historical-reconcile-confirm',true);
  assert.equal(button.disabled,false);
  const gate = deferred();
  h.state.historyReconciliationGate = gate;
  const staleReconciliation = h.click('historical-reconcile-stage');
  await h.navigate('#overview');
  gate.resolve(); await staleReconciliation;
  assert.equal(h.modelSession.ledger.historicalReconciliations.length,0);
  await h.navigate('#workbook');
  await h.until(() => /Historical workbook summary/.test(text(h.get('historical-month-view'))));
  h.state.historyReconciliationGate = null;
  for (const [field, value] of [['reason','All in-scope source records checked'],['evidence','Invented January records']]) {
    const control = h.get('historical-reconcile-' + field);
    control.value = value; await control.emit('input');
  }
  await h.choose('historical-reconcile-confirm',true);
  await h.click('historical-reconcile-stage');
  await h.until(() => /Reconciled transaction detail/.test(text(h.get('historical-month-view'))));
  assert.equal(h.state.writes,0);
  assert.match(text(h.get('historical-month-view')),/Expenses: 12.34 USD/);
  assert.match(text(h.get('historical-month-view')),/Net-worth snapshot \(workbook\): 912.34 USD/);
  assert.match(text(h.get('historical-month-view')),/All in-scope source records checked/);
  assert.equal(button.disabled,true);
});

async function chooseHistoricalReview(h, index, value) {
  await h.choose('historical-record-' + index + '-action','accept');
  const field = h.get('historical-record-' + index + '-reason');
  field.value = value; await field.emit('input');
}


for (const saveAction of ['save-ledger','backup-save-first']) test(saveAction + ' preserves unfinished history review when it verifies the same ledger in the same folder',async () => {
  const {ledger} = replayFixture();
  const setupSession = new CanonicalWorkspaceSession({storage:{lifecycle:null},online:()=>true});
  setupSession.preview(ledger);
  setupSession.correct({activityId:ledger.activities[0].activityId,type:'classification',activityKind:'spending',rationale:'Reviewed invented purchase'});
  const h = await workspacePage({ledger:setupSession.ledger});
  await h.click('open-ledger'); await h.navigate('#workbook');
  const first = inventedHistory();
  first.expectedMonthRange = {start:'2026-01',end:'2026-01'};
  first.records[0].month = '2026-01';
  first.records[0].scope = {kind:'accounts',accountIds:[ledger.accounts[0].accountId]};
  await selectHistoryFile(h,historyTestFile(first));
  await h.click('historical-summary-preview');
  await chooseHistoricalReview(h,0,'First batch reviewed');
  await h.click('historical-summary-stage');
  await h.until(() => !h.get('historical-reconcile-reason').disabled);
  for (const [field, value] of [['reason','Reviewed January coverage'],['evidence','Invented January source']]) {
    const control = h.get('historical-reconcile-' + field);
    control.value = value; await control.emit('input');
  }
  await h.choose('historical-reconcile-confirm',true);
  const second = historyTestFile(inventedHistory('Invented second batch.xlsx'));
  await selectHistoryFile(h,second);
  await h.click('historical-summary-preview');
  await chooseHistoricalReview(h,0,'Second batch reviewed');
  const original = h.modelSession.ledger;
  await h.click(saveAction);
  assert.equal(h.state.writes,1);
  assert.notEqual(h.modelSession.ledger,original);
  assert.deepEqual(h.modelSession.ledger,original);
  assert.match(h.get('action-status').textContent,saveAction === 'save-ledger' ? /Changes saved and independently verified/ : /Backup download requested/);
  assert.equal(h.get('historical-summary-file').files[0],second);
  assert.equal(h.get('historical-record-0-action').value,'accept');
  assert.equal(h.get('historical-record-0-reason').value,'Second batch reviewed');
  assert.equal(h.get('historical-summary-stage').disabled,false);
  assert.equal(h.get('historical-reconcile-reason').value,'Reviewed January coverage');
  assert.equal(h.get('historical-reconcile-evidence').value,'Invented January source');
  assert.equal(h.get('historical-reconcile-confirm').checked,true);
  assert.equal(h.get('historical-reconcile-stage').disabled,false);
  if (saveAction === 'save-ledger') {
    await h.click('release-ledger');
    assert.equal(h.get('historical-summary-file').value,'');
    assert.equal(h.get('historical-preview-rows').children.length,0);
    assert.equal(h.get('historical-reconcile-reason').value,'');
    assert.equal(h.get('historical-reconcile-confirm').checked,false);
  } else {
    // Staging after rebinding must use the newly verified ledger reference.
    await h.click('historical-summary-stage');
    assert.equal(h.modelSession.ledger.historicalSummaryBatches.length,2);
    assert.equal(h.state.writes,1);
    await selectHistoryFile(h,historyTestFile(inventedHistory('Invented third batch.xlsx')));
    await h.click('historical-summary-preview');
    await chooseHistoricalReview(h,0,'Unstaged third batch');
    await h.click('undo-last-change');
    assert.equal(h.modelSession.ledger.historicalSummaryBatches.length,1);
    assert.equal(h.get('historical-summary-file').value,'');
    assert.equal(h.get('historical-preview-rows').children.length,0);
  }
});

test('a file read pending during an equivalent verified save refreshes against the new ledger',async () => {
  const h = await workspacePage();
  await h.click('open-ledger'); await h.navigate('#workbook');
  await selectHistoryFile(h,historyTestFile(inventedHistory()));
  await h.click('historical-summary-preview');
  await chooseHistoricalReview(h,0,'First batch reviewed');
  await h.click('historical-summary-stage');
  const firstRead = deferred();
  const content = new TextEncoder().encode(JSON.stringify(inventedHistory('Invented pending workbook.xlsx')));
  let calls = 0;
  await selectHistoryFile(h,{size:content.byteLength,async arrayBuffer() {
    if (++calls === 1) await firstRead.promise;
    return content.buffer;
  }});
  const pending = h.click('historical-summary-preview');
  await h.click('save-ledger');
  await h.until(() => /Invented pending workbook.xlsx/.test(text(h.get('historical-preview-rows'))));
  firstRead.resolve(); await pending;
  assert.equal(calls,2);
  assert.match(text(h.get('historical-preview-rows')),/Invented pending workbook.xlsx/);
  await chooseHistoricalReview(h,0,'Reviewed after save');
  await h.click('historical-summary-stage');
  assert.equal(h.modelSession.ledger.historicalSummaryBatches.length,2);
  assert.equal(h.state.writes,1);
});

test('redesigned shell keeps one connect panel, one save action per mode, and a trend that drills into Activity', async () => {
  const h = await workspacePage();
  assert.equal(h.get('draft-bar').hidden, true, 'nothing to save before a ledger opens');
  await h.click('open-ledger');
  assert.ok(h.get('more-connect').children.includes(h.get('ledger-entry')), 'open ledger: Open and Reconnect stay reachable in More');
  assert.equal(h.get('create-ledger').disabled, true, 'release the open folder before creating another');
  assert.equal(h.get('save-ledger-option').hidden, true);
  assert.equal(h.get('draft-bar').hidden, true, 'an unchanged copy has nothing to save');
  // A ledger otherwise opens on the current calendar month. The invented year has
  // no data there, so Home says so and offers the latest month that has data.
  await h.click('open-ledger');
  assert.equal(h.get('month-filter').value, currentMonth());
  assert.equal(h.get('period-month').attributes['aria-pressed'], 'true');
  assert.equal(h.get('summary-empty').hidden, false);
  assert.equal(h.get('summary-cards').hidden, true);
  assert.match(text(h.get('summary-empty')), /missing data, not \$0/);
  await h.get('summary-empty').children.find(child => child.tagName === 'BUTTON').click();
  assert.equal(h.get('month-filter').value, '2025-12');
  assert.match(h.get('period-title').textContent, /December 2025/);
  assert.match(h.get('summary-scope').textContent, /^December 2025 · All accounts · Partial$/);
  assert.match(h.summary(), /Money in/);
  const months = h.get('home-trend-months').children;
  assert.equal(months.length, 6);
  assert.deepEqual(months.map(item => item.children[0].dataset.month), ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']);
  assert.match(h.get('home-trend-context').textContent, /USD · All accounts\. Imported transactions, labelled Checked when bank balances confirm them and Partial otherwise\. A gap means no data, not zero\./);
  // Categories: a ranked legend, inspected in place, then opened in Activity on request.
  const legend = h.get('category-legend').children.map(item => item.children[0]);
  assert.ok(legend.length > 1, 'the month has spending categories');
  await legend[0].click();
  assert.equal(h.location.hash, '#overview', 'choosing a category inspects it without navigating');
  assert.equal(h.get('category-legend').children[0].children[0].attributes['aria-pressed'], 'true');
  const show = findText(h.get('category-readout'), child => child.tagName === 'BUTTON');
  assert.match(show.textContent, /in Activity$/);
  await show.click();
  assert.equal(h.location.hash, '#transactions');
  assert.equal(h.get('month-filter').value, '2025-12', 'the category opens for the same period');
  assert.notEqual(h.get('category-facet-summary').textContent, '', 'Activity filters on that category');
  await h.click('clear-activity-filters'); await h.navigate('#overview');
  // Year shows that year's months and steps by year; Lifetime shows years.
  await h.click('period-year');
  assert.equal(h.get('month-filter').value, '2025');
  assert.equal(h.get('home-trend-title').textContent, '2025 by month');
  assert.equal(h.get('home-trend-months').children.length, 12);
  assert.match(h.get('summary-scope').textContent, /^2025 · All accounts · 12 months · 12 partial$/);
  assert.match(h.summary(), /No comparison: 2024 has months without data/);
  await h.click('period-lifetime');
  assert.equal(h.get('month-filter').value, '');
  assert.equal(h.get('period-prev').hidden, true);
  assert.equal(h.get('home-trend-title').textContent, 'By year');
  const years = h.get('home-trend-months').children.map(item => item.children[0]);
  // Lifetime runs from the fixture's first year through the local current year, even when the current year has no data.
  const currentYear=Number(currentMonth().slice(0,4));
  const expectedYears=Array.from({length:currentYear-2025+1},(_,i)=>String(2025+i));
  assert.deepEqual(years.map(column => column.dataset.month),expectedYears);
  await years[0].click();
  await findText(h.get('home-trend-readout'), child => child.tagName === 'BUTTON').click();
  assert.equal(h.get('month-filter').value, '2025', 'a year column opens that year');
  await h.click('period-month');
  assert.equal(h.get('month-filter').value, '2025-12', 'Month returns to the last month chosen in that year');
  await h.click('period-prev');
  assert.equal(h.get('month-filter').value, '2025-11');
  const november = h.get('home-trend-months').children.find(item => item.children[0].dataset.month === '2025-11').children[0];
  await november.click();
  assert.match(text(h.get('home-trend-readout')), /November 2025/);
  await findText(h.get('home-trend-readout'), child => child.tagName === 'BUTTON').click();
  assert.equal(h.location.hash, '#transactions');
  assert.equal(h.get('month-filter').value, '2025-11');
  assert.equal(h.get('clear-activity-filters').hidden, true);
  await h.search('INVENTED');
  assert.equal(h.get('clear-activity-filters').hidden, false);
  await h.click('clear-activity-filters');
  assert.equal(h.get('transaction-search').value, '');
  assert.equal(h.get('review-only').checked, false);
  assert.equal(h.get('clear-activity-filters').hidden, true);
  assert.equal(h.state.writes, 0);
});

// Narrow Needs review to unclassified rows, so a test decides a brokerage fee rather than a transfer.
async function onlyUnclassified(h) {
  const option = h.get('type-options').children.find(item => item.children[0].value === 'unclassified').children[0];
  option.checked = true; await option.emit('change');
}
const findText = (root, predicate) => {
  if (predicate(root)) return root;
  for (const child of root.children || []) { const found = findText(child, predicate); if (found) return found; }
  return null;
};

test('type and category facets, status chips and sort change rows only and clear back to the full list', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  const annual = h.summary();
  const typeOption = id => h.get('type-options').children.find(option => option.children[0].value === id).children[0];
  const spending = typeOption('spending'); spending.checked = true; await spending.emit('change');
  assert.match(h.get('filter-count').textContent, /^108 matching activities of 253/);
  assert.equal(records(h).every(row => row.attributes['data-kind'] === 'spending'), true);
  assert.equal(h.get('type-facet-summary').textContent, 'Spending');
  assert.equal(h.summary(), annual, 'filters never change the period totals');
  const groceries = h.get('category-options').children.find(option => option.children[0].value === 'groceries').children[0];
  groceries.checked = true; await groceries.emit('change');
  assert.match(h.get('filter-count').textContent, /^24 matching/);
  assert.equal(h.get('active-filters').hidden, false);
  assert.deepEqual(h.get('active-filter-chips').children.map(item => text(item).trim()), ['Spending', 'Groceries']);
  // Month headers say they total the matching rows only while filters are active.
  const header = h.get('transaction-rows').children[0];
  assert.equal(header.className, 'month-group');
  assert.match(text(header), /December 2025.*2 activities.*Shown.*\$194\.75/);
  await h.get('active-filter-chips').children[0].children[0].click();
  assert.match(h.get('filter-count').textContent, /^24 matching/, 'removing the type chip keeps the category filter');
  await h.choose('activity-sort', 'largest-out');
  assert.equal(h.get('transaction-rows').children.some(row => row.className === 'month-group'), false, 'amount order is one ranked list');
  await h.click('clear-activity-filters');
  assert.match(h.get('filter-count').textContent, /^253 matching/);
  assert.equal(h.get('activity-sort').value, 'newest');
  assert.equal(h.get('active-filters').hidden, true);
  assert.equal(h.summary(), annual);
  assert.equal(h.state.writes, 0);
});

test('month headers total posted rows with the report rule and Show more continues the list', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  const header = h.get('transaction-rows').children[0];
  assert.match(text(header), /December 2025.*21 activities.*In.*\$7,613\.00.*Out.*\$2,826\.75.*4 not counted/);
  assert.doesNotMatch(text(header), /Shown/, 'an unfiltered header is the month total for this scope');
  assert.equal(records(h).length, 50);
  assert.equal(h.get('show-more').hidden, false);
  assert.equal(h.get('show-more').textContent, 'Show 50 more');
  await h.click('show-more');
  assert.equal(records(h).length, 100);
  assert.equal(h.get('page-status').textContent, 'Showing 100 of 253');
  assert.equal(h.observed.focused, records(h)[50].children.at(-1).children[0], 'focus continues at the first new row');
  while (!h.get('show-more').hidden) await h.click('show-more');
  assert.equal(records(h).length, 253);
  assert.equal(h.get('show-more').hidden, true);
  const months = h.get('transaction-rows').children.filter(row => row.className === 'month-group');
  assert.equal(months.length, 12, 'each month heads its rows once');
  const transfers = h.get('type-options').children.find(option => option.children[0].value === 'transfer').children[0];
  transfers.checked = true; await transfers.emit('change');
  assert.match(text(h.get('transaction-rows').children[0]), /No income or spending/, 'transfers never read as $0.00 in or out');
  assert.doesNotMatch(text(h.get('transaction-rows').children[0]), /\$0\.00/);
});

test('inline decision stages type and category without leaving the list, then moves to the next flagged row', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  await h.choose('review-only', true); await onlyUnclassified(h);
  const first = records(h)[0];
  const decide = findText(first, node => node.className === 'decide-button');
  assert.ok(decide, 'flagged rows offer an inline decision');
  assert.equal(decide.textContent, 'Decide');
  await decide.click();
  assert.equal(h.location.hash, '#transactions');
  assert.equal(h.observed.focused, h.get('quick-type'));
  assert.deepEqual(h.get('quick-type').children.map(option => option.value), ['spending', 'transfer'], 'money out offers only compatible types');
  // The invented brokerage fee comes from a Fidelity export, so its Run Date is offered as the confirmed posting date.
  assert.doesNotMatch(h.get('quick-help').textContent, /Still needs the full view/);
  assert.equal(h.get('quick-posted').checked, true);
  assert.equal(h.get('quick-posted-date').value, '2025-12-26');
  h.get('quick-category').value = '__new'; await h.get('quick-category').emit('change');
  const stage = findText(h.get('quick-review'), node => node.textContent === 'Apply decision');
  assert.equal(stage.disabled, true, 'a new category needs a name');
  const input = findText(h.get('quick-review'), node => node.tagName === 'INPUT' && node.type === 'text');
  input.value = 'Brokerage costs'; await input.emit('input');
  assert.equal(stage.disabled, false);
  const second = records(h)[1];
  await stage.click();
  const fee = getEffectiveActivities(h.modelSession.ledger).find(activity => activity.sourceDescription === 'INVENTED BROKERAGE FEE' && activity.effectiveDate === '2025-12-26');
  assert.equal(fee.activityKind, 'spending');
  assert.equal(fee.categoryId, 'brokerage-costs');
  assert.deepEqual([fee.lifecycleStatus, fee.postedDate], ['posted', '2025-12-26'], 'the same step confirms the posting date');
  assert.equal(h.modelSession.stagedHistory.length, 1, 'one undoable step');
  assert.equal(h.modelSession.dirty, true);
  assert.equal(h.state.writes, 0, 'staging never saves');
  assert.match(h.get('action-status').textContent, /Decision applied/);
  const secondDescription = text(second.children[1]);
  const nextRow = records(h).find(item => text(item.children[1]) === secondDescription);
  assert.equal(h.observed.focused, findText(nextRow, node => node.className === 'decide-button'));
  // Classified and posted, the fee leaves Needs review.
  const unclassified = h.get('type-options').children.find(item => item.children[0].value === 'unclassified').children[0];
  unclassified.checked = false; await unclassified.emit('change');
  assert.equal(records(h).some(item => /INVENTED BROKERAGE FEE/.test(text(item)) && /2025-12-26/.test(text(item))), false);
});

test('Cancel closes an inline decision and discards its draft', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  await h.choose('review-only', true); await onlyUnclassified(h);
  await findText(records(h)[0], node => node.className === 'decide-button').click();
  h.get('quick-category').value = 'groceries'; await h.get('quick-category').emit('change');
  await findText(h.get('quick-review'), node => node.textContent === 'Cancel').click();
  assert.equal(h.get('transaction-rows').children.some(row => row.className === 'quick-review'), false);
  await findText(records(h)[0], node => node.className === 'decide-button').click();
  assert.equal(h.get('quick-category').value, '', 'a cancelled draft is not restored');
  assert.equal(h.modelSession.dirty, false);
});

test('verified release clears facet labels, counts, chips and filters that could name records', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  const groceries = h.get('category-options').children.find(option => option.children[0].value === 'groceries').children[0];
  groceries.checked = true; await groceries.emit('change');
  await h.choose('review-only', true);
  assert.equal(h.get('category-facet-summary').textContent, 'Groceries');
  assert.notEqual(h.get('review-facet-count').textContent, '');
  h.state.releaseVerified = true; await h.click('release-ledger');
  assert.equal(h.modelSession.ledger, null);
  for (const id of ['type-facet-summary', 'category-facet-summary', 'review-facet-count', 'pending-facet-count', 'filter-badge']) assert.equal(h.get(id).textContent, '', id);
  for (const id of ['type-options', 'category-options', 'active-filter-chips', 'transaction-rows', 'review-queue']) assert.equal(h.get(id).children.length, 0, id);
  assert.equal(h.get('apply-filter-sheet').textContent, 'Show results');
  assert.equal(h.get('review-only').checked, false);
  assert.equal(h.get('active-filters').hidden, true);
  assert.equal(h.state.writes, 0);
});

test('inline notes follow the change until edited, and Make a rule opens the rule editor filled in', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  await h.choose('review-only', true); await onlyUnclassified(h);
  await findText(records(h)[0], node => node.className === 'decide-button').click();
  const panel = h.get('quick-review');
  const note = findText(panel, node => node.tagName === 'LABEL' && node.textContent === 'Note for the history').children[0];
  const ruleField = findText(panel, node => /quick-rule/.test(node.className || ''));
  const rule = ruleField.children[0];
  assert.equal(note.value, 'Reviewed in Activity: classified as spending (was unclassified); confirmed as posted on 2025-12-26 (the Fidelity Run Date).');
  await h.choose('quick-posted', false);
  assert.equal(note.value, 'Reviewed in Activity: classified as spending (was unclassified).', 'the note follows the posting choice too');
  assert.equal(ruleField.hidden, false, 'a decision can become a rule');
  assert.equal(rule.checked, false, 'rules are opt-in');
  h.get('quick-category').value = 'fees-and-interest'; await h.get('quick-category').emit('change');
  assert.equal(note.value, 'Reviewed in Activity: classified as spending (was unclassified); category set to Fees and interest (was no category).');
  h.get('quick-type').value = 'transfer'; await h.get('quick-type').emit('change');
  assert.match(h.get('quick-help').textContent, /Choose the account on the other side of this transfer/, 'a transfer names its other account');
  await h.choose('quick-transfer-account', recipe.accounts.checking);
  assert.equal(findText(panel, node => node.tagName === 'LABEL' && node.textContent === 'Category').hidden, true, 'a transfer has no category');
  assert.match(note.value, /^Reviewed in Activity: classified as transfer \(was unclassified\); to Invented /);
  assert.doesNotMatch(note.value, /category/);
  rule.checked = true; await rule.emit('change');
  assert.doesNotMatch(note.value, /later imports/, 'the note records the decision, not the rule');
  await findText(panel, node => node.textContent === 'Apply decision').click();
  const fee = getEffectiveActivities(h.modelSession.ledger).find(activity => activity.sourceDescription === 'INVENTED BROKERAGE FEE' && activity.effectiveDate === '2025-12-26');
  assert.deepEqual([fee.activityKind, fee.categoryId ?? null], ['transfer', null]);
  const events = h.modelSession.ledger.events.filter(event => event.activityId === fee.activityId);
  assert.ok(events.every(event => event.evidence.rationale === note.value));
  assert.ok(events.every(event => !event.prospectiveRule?.enabled), 'no correction rule is created');
  assert.equal(h.location.hash, '#rules');
  assert.equal(h.get('rule-editor').hidden, false);
  assert.equal(h.get('rule-contains').value, 'INVENTED BROKERAGE FEE');
  assert.deepEqual([h.get('rule-kind').value, h.get('rule-category-field').hidden, h.get('rule-transfer-account').value], ['transfer', true, recipe.accounts.checking]);
  // An edited note is the owner's own words and is never overwritten.
  await h.navigate('#transactions');
  await findText(records(h).find(item => findText(item, node => node.className === 'decide-button')), node => node.className === 'decide-button').click();
  const second = findText(h.get('quick-review'), node => node.tagName === 'LABEL' && node.textContent === 'Note for the history').children[0];
  second.value = 'Invented owner reason'; await second.emit('input');
  h.get('quick-category').value = 'groceries'; await h.get('quick-category').emit('change');
  assert.equal(second.value, 'Invented owner reason');
});

test('the full correction form suggests a note from the change and defaults to no rule', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  await h.detail('GROCER 1');
  assert.equal(h.get('category-rule-field').hidden, true);
  await h.choose('correction-type', 'category-correction');
  assert.equal(h.get('category-rule-field').hidden, false);
  assert.equal(h.get('category-rule').checked, false);
  assert.equal(h.get('correction-rationale').value, '', 'no change, no note');
  assert.equal(h.get('stage-correction').disabled, true);
  h.get('category').value = 'dining'; await h.get('category').emit('input');
  assert.equal(h.get('correction-rationale').value, 'Changed category from Groceries to Dining.');
  assert.equal(h.get('stage-correction').disabled, false);
  await h.click('stage-correction');
  const event = h.modelSession.ledger.events.at(-1);
  assert.equal(event.evidence.rationale, 'Changed category from Groceries to Dining.');
  assert.deepEqual([event.prospectiveRule.requested, event.prospectiveRule.enabled], [false, false]);
  assert.match(text(h.get('detail-history')), /This transaction only\. No rule for later imports\./);
  await h.choose('correction-type', 'bank-correction');
  h.get('amount').value = '-12.00'; await h.get('amount').emit('input');
  assert.match(h.get('correction-rationale').value, /^Corrected amount from -\$[\d,]+\.\d{2} to -\$12\.00\.$/);
});

const accountRow = (h, name) => h.get('position-accounts').children.flatMap(group => group.children.filter(child => child.tagName === 'UL').flatMap(list => list.children.map(item => item.children[0])))
  .find(row => text(row).includes(name));

test('accounts are grouped by institution and the detail opens on the account and month that need attention', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  h.get('position-date').value = fixture.asOf; await h.get('position-date').emit('change');
  const groups = h.get('position-accounts').children;
  assert.deepEqual(groups.map(group => group.children[0].children[0].textContent), ['Wells Fargo', 'SoFi', 'Fidelity']);
  assert.match(text(groups[2]), /No imports yet/);
  assert.match(text(groups[0]), /Imports through Jan 31, 2025/);
  // Every balance is current, so the first account opens; checking reconciles in January.
  assert.equal(h.get('account-title').textContent, 'Invented checking');
  assert.equal(accountRow(h, 'Invented checking').attributes['aria-current'], 'true');
  const cells = h.get('account-coverage').children;
  assert.equal(cells.length, 12);
  assert.deepEqual(cells.map(cell => cell.dataset.state), [...Array(11).fill('none'), 'reconciled']);
  assert.equal(cells[11].attributes['aria-pressed'], 'true');
  assert.equal(cells[11].attributes['aria-label'], 'January 2025: Checked');
  assert.match(text(h.get('account-gap')), /January 2025 · Checked/);
  assert.match(text(h.get('account-gap')), /Balance on Jan 31: \$2,200.00 · statement/);
  assert.match(h.get('account-observations').attributes['aria-label'], /Dec 31, 2024 \$1,000.00; Jan 31, 2025 \$2,200.00/);
  // Choosing a month explains it and offers the step that would close the gap.
  await cells[10].click();
  assert.equal(cells[10].attributes['aria-pressed'], 'true'); assert.equal(cells[11].attributes['aria-pressed'], 'false');
  assert.match(text(h.get('account-gap')), /December 2024 · No data/);
  const steps = h.get('account-gap').children.find(child => child.className === 'gap-actions').children;
  assert.deepEqual(steps.map(step => step.textContent), ['Import a CSV', 'Add the Nov 30 balance']);
  assert.equal(steps[0].className, 'primary-button');
  await steps[1].click();
  assert.equal(h.get('balance-editor').open, true);
  assert.equal(h.get('balance-account').value, fixture.accounts.checking);
  assert.equal(h.get('balance-date').value, '2024-11-30');
  assert.equal(h.observed.focused, h.get('balance-amount'));
  // Unfinished evidence belongs to the account it was typed for.
  h.get('balance-amount').value = '900.00';
  h.observed.confirm = false; await accountRow(h, 'Invented savings').click();
  assert.equal(h.get('account-title').textContent, 'Invented checking');
  assert.equal(h.get('balance-amount').value, '900.00');
  h.observed.confirm = true; await accountRow(h, 'Invented savings').click();
  assert.equal(h.get('account-title').textContent, 'Invented savings');
  assert.equal(h.get('balance-amount').value, ''); assert.equal(h.get('balance-account').value, fixture.accounts.savings);
  assert.equal(h.state.writes, 0);
});

test('investment accounts show dated holdings in their detail and #holdings opens them', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  h.get('position-date').value = fixture.asOf; await h.get('position-date').emit('change');
  assert.equal(h.get('account-holdings').hidden, true);
  await h.navigate('#holdings');
  assert.equal(h.get('account-title').textContent, 'Invented brokerage');
  assert.equal(h.get('account-holdings').hidden, false); assert.equal(h.get('holdings-editor').hidden, false);
  assert.match(h.get('holdings-meta').textContent, /Complete statement, Jan 31, 2025/);
  assert.match(text(h.get('holdings-accounts')), /INVENTED.*stock · 46 units.*\$4,600.00/);
  assert.match(text(h.get('holdings-accounts')), /Never added to it again/);
  assert.equal(h.get('holdings-account').value, fixture.accounts.brokerage);
  // A dated balance without imports is not coverage, and the next step reconciles from statements, not CSV.
  assert.match(text(h.get('account-gap')), /January 2025 · No data/);
  assert.doesNotMatch(text(h.get('account-gap')), /Import a CSV/);
  assert.match(text(h.get('account-gap')), /Add Dec 31 opening balance/);
});

test('an investment gap with both balances opens the statement check for that account and month', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  h.get('position-date').value = fixture.asOf; await h.get('position-date').emit('change');
  await accountRow(h, 'Invented brokerage').click();
  let steps = h.get('account-gap').children.find(child => child.className === 'gap-actions').children;
  assert.deepEqual(steps.map(step => step.textContent), ['Add Dec 31 opening balance']);
  await steps[0].click();
  h.get('balance-amount').value = '4800.00'; h.get('balance-source').value = 'INVENTED December brokerage statement';
  await h.get('balance-source').emit('input'); await h.click('stage-balance');
  assert.equal(h.get('balance-amount').value, '', 'a staged record clears the form');
  assert.equal(h.get('account-title').textContent, 'Invented brokerage');
  assert.match(h.get('account-observations').attributes['aria-label'], /Dec 31, 2024 \$4,800\.00; Jan 31, 2025 \$5,000\.00/);
  steps = h.get('account-gap').children.find(child => child.className === 'gap-actions').children;
  assert.deepEqual(steps.map(step => step.textContent), ['Check the January statement']);
  await steps[0].click();
  assert.equal(h.location.hash, '#reconciliation');
  assert.equal(h.get('month-filter').value, '2025-01');
  assert.equal(h.get('reconcile-account').value, fixture.accounts.brokerage);
  assert.match(h.get('reconcile-anchor-help').textContent, /opening 2024-12-31; closing 2025-01-31/);
  assert.equal(h.state.writes, 0);
});

test('reviewing a month from Accounts sets the period and review filter but keeps the account scope', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  h.get('position-date').value = '2025-12-31'; await h.get('position-date').emit('change');
  await h.navigate('#position');
  assert.equal(h.get('account-filter').value, '');
  await accountRow(h, 'Invented investment').click();
  const actions = h.get('account-gap').children.find(child => child.className === 'gap-actions');
  const review = actions.children.find(button => /^Review .+ in Activity$/.test(button.textContent));
  assert.ok(review, 'a month with unresolved activity offers review');
  const month = h.get('account-coverage').children.find(cell => cell.attributes['aria-pressed'] === 'true').dataset.month;
  await review.click();
  assert.equal(h.location.hash, '#transactions');
  assert.equal(h.get('month-filter').value, month);
  assert.equal(h.get('review-only').checked, true);
  assert.equal(h.get('account-filter').value, '', 'the account scope is not changed behind the owner');
  assert.match(h.get('action-status').textContent, /account scope is unchanged/);
  await h.navigate('#position');
  assert.equal(h.get('position-accounts').children.flatMap(group => group.children.filter(child => child.tagName === 'UL')).flatMap(list => list.children).length,
    h.modelSession.ledger.accounts.length, 'Accounts still lists every account');
  assert.equal(h.state.writes, 0);
});

test('#holdings before anything is open waits and opens the investment account once accounts render', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger});
  await h.navigate('#holdings');
  assert.equal(h.location.hash, '#position', 'no account detail exists yet');
  assert.equal(h.diagnostics().length, 0);
  await h.click('open-ledger');
  h.get('position-date').value = fixture.asOf; await h.get('position-date').emit('change');
  assert.equal(h.get('account-title').textContent, 'Invented brokerage');
  assert.equal(h.get('account-holdings').hidden, false);
  // The request is consumed once: a later render keeps the owner's own choice.
  await accountRow(h, 'Invented savings').click();
  h.get('position-date').value = '2025-01-30'; await h.get('position-date').emit('change');
  assert.equal(h.get('account-title').textContent, 'Invented savings');
});

test('History migration page stages a typed year with one confirmation, saves it, and resumes after reopen', async () => {
  const h = await workspacePage();
  const type = async (id, value) => { const node = h.get(id); node.value = value; await node.emit('input'); };
  assert.equal(h.get('home-migration-link').hidden, true);
  await h.click('open-ledger');
  assert.equal(h.get('home-migration-link').hidden, false);
  await h.navigate('#migration');
  assert.equal(h.get('page-title').textContent, 'History migration');
  assert.equal(h.get('migration-last').value, '2026-08', 'the owner’s last month is the default');
  await type('migration-workbook', 'Invented finances.xlsx');
  await type('migration-opening', '1,000.00');
  const last = h.get('migration-last'); last.value = '2023-03'; await last.emit('change');
  const account = h.modelSession.ledger.accounts.find(item => item.institutionId !== 'fidelity');
  await h.choose('migration-account-' + account.accountId, true);
  await type('migration-income-label-r0', 'Invented pay');
  await type('migration-expenses-label-r1', 'Invented living');
  assert.equal(h.get('migration-stage').disabled, true);
  assert.match(h.get('migration-stage-help').textContent, /Fill every cell for 2023/);
  for (const month of ['2023-01', '2023-02', '2023-03']) {
    await type(`migration-cell-${month}-income-r0`, '$100');
    await type(`migration-cell-${month}-expenses-r1`, '40.00');
  }
  await type('migration-cell-2023-03-expenses-r1', '-40.00');
  await h.get('migration-cell-2023-03-expenses-r1').emit('blur');
  assert.equal(h.get('migration-cell-2023-03-expenses-r1').attributes['aria-invalid'], 'true');
  assert.match(text(h.get('migration-year-problems')), /March, Invented living: Remove the minus sign\. Expense columns are money out/);
  await type('migration-cell-2023-03-expenses-r1', '40.00');
  await type('migration-check-2023-02', '1060.00');
  await type('migration-check-2023-03', '1100.00');
  assert.match(text(h.get('migration-grid-wrap')), /Matches/);
  assert.match(text(h.get('migration-grid-wrap')), /Off by 20.00/);
  assert.match(h.get('migration-stage-help').textContent, /Confirm that you compared/);
  await h.choose('migration-confirm', true);
  assert.equal(h.get('migration-stage').disabled, false);
  await h.click('migration-stage');
  assert.equal(h.state.writes, 0, 'staging never writes');
  assert.equal(h.modelSession.dirty, true);
  assert.match(text(h.get('migration-progress-summary')), /0 of 3 months saved\s+· 3 added, not saved yet/);
  await h.click('save-ledger');
  assert.equal(h.state.writes, 1);
  assert.match(text(h.get('migration-progress-summary')), /3 of 3 months saved/);
  assert.equal(h.get('home-migration-link').hidden, true, 'the Home link disappears once every month is saved');
  const saved = await h.storedLedger();
  const batch = saved.historicalSummaryBatches.at(-1);
  assert.equal(batch.version, 2);
  assert.deepEqual(batch.entries.map(entry => [entry.record.month, entry.action, entry.reason]), ['2023-01', '2023-02', '2023-03']
    .map(month => [month, 'accept', 'Typed by hand from the 2023 sheet of Invented finances.xlsx.']));
  assert.deepEqual(batch.entries[0].record.summary.netWorthSnapshot, {amount:'1060.00', currency:'USD'});
  assert.deepEqual(batch.entries[1].record.scope, {kind:'accounts', accountIds:[account.accountId]});
  assert.equal(JSON.stringify(saved).includes('1100.00'), false, 'workbook check values are never stored');
  await h.click('reopen-ledger');
  await h.navigate('#migration');
  assert.match(text(h.get('migration-progress-summary')), /3 of 3 months saved/);
  assert.equal(h.get('migration-workbook').value, 'Invented finances.xlsx');
  assert.equal(h.get('migration-stage').disabled, true);
  assert.match(h.get('migration-stage-help').textContent, /already saved/);
  await h.click('release-ledger');
  assert.doesNotMatch(text(h.get('history-migration')), /Invented finances|Invented pay/);
});

test('the JSON history file review is refused in a private-database session; migration stays the only private path', async () => {
  const h = await workspacePage();
  await h.click('open-ledger');
  h.storage.dataClass = 'production';
  await h.navigate('#storage');
  assert.equal(h.get('historical-summary-file').disabled, true);
  assert.equal(h.get('historical-summary-preview').disabled, true);
  assert.match(h.get('historical-preview-help').textContent, /invented test data only.*History migration/);
  assert.match(h.get('historical-stage-help').textContent, /invented test data only/);
  h.storage.dataClass = undefined;
  await h.navigate('#overview'); await h.navigate('#storage');
  assert.equal(h.get('historical-summary-file').disabled, false, 'synthetic sessions keep the file review');
});

const categoryRow = (h, direction, name) => h.get(`category-list-${direction}`).children.find(item => findText(item, node => node.className === 'category-name' && node.textContent === name));
const button = (root, name) => findText(root, node => node.tagName === 'BUTTON' && node.textContent === name);

test('Categories adds a subcategory that review offers under its parent', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#categories');
  assert.equal(h.get('activity-navigation').hidden, false, 'Categories is an Activity view');
  assert.ok(categoryRow(h, 'income', 'Paycheck'), 'income has its own list');
  assert.equal(h.get('category-add').disabled, true, 'a category needs a name');
  h.get('category-add-name').value = 'Pets'; await h.get('category-add-name').emit('input');
  await h.choose('category-add-parent', 'household');
  await h.click('category-add');
  assert.match(h.get('category-form-status').textContent, /Household › Pets added/);
  assert.equal(button(categoryRow(h, 'spending', 'Household'), 'Delete').disabled, true, 'a category with children cannot be deleted');
  assert.match(text(categoryRow(h, 'spending', 'Household')), /Delete its subcategories first/, 'the disabled action explains why');
  const list = h.get('category-list-spending').children.map(item => text(item));
  const household = list.findIndex(item => /Household/.test(item));
  assert.match(list[household + 1], /Pets/, 'a subcategory sits under its parent');
  assert.equal(h.state.writes, 0, 'staging never saves');
  await h.navigate('#transactions'); await h.choose('month-filter', ''); await h.choose('review-only', true);
  await findText(records(h)[0], node => node.className === 'decide-button').click();
  assert.ok(h.get('quick-category').children.some(option => option.value === 'pets' && option.textContent === 'Household › Pets'));
  assert.equal(h.get('quick-category').children.at(-1).textContent, 'Create new category…');
  await button(categoryRow(h, 'spending', 'Pets'), 'Delete').click();
  assert.equal(button(categoryRow(h, 'spending', 'Household'), 'Delete').disabled, false, 'deleting the last child enables the parent');
  assert.doesNotMatch(text(categoryRow(h, 'spending', 'Household')), /Delete its subcategories first/);
});

test('Categories renames in place and deletes in one tap, sending its transactions to Needs review, and the save bar undoes it', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#categories');
  await button(categoryRow(h, 'spending', 'Dining'), 'Edit').click();
  const name = h.get('category-edit-name');
  name.value = 'Eating out'; await name.emit('input');
  await button(h.get('category-list-spending'), 'Save').click();
  assert.ok(categoryRow(h, 'spending', 'Eating out'));
  assert.equal(categoryRow(h, 'spending', 'Dining'), undefined);
  const used = getEffectiveActivities(h.modelSession.ledger).filter(activity => activity.active && activity.categoryId === 'dining').length;
  const asked = h.observed.confirmations.length;
  await button(categoryRow(h, 'spending', 'Eating out'), 'Delete').click();
  assert.equal(h.observed.confirmations.length, asked, 'a staged, undoable delete asks nothing');
  assert.equal(categoryRow(h, 'spending', 'Eating out'), undefined);
  assert.match(h.get('action-status').textContent, new RegExp(`Eating out deleted\\. ${used} transactions moved to Needs review\\. Choose Undo`));
  assert.doesNotMatch(h.get('action-status').textContent, /budget/, 'no budget ended, so none is mentioned');
  assert.equal(h.get('draft-undo').hidden, false, 'Undo sits beside Save');
  assert.equal(h.get('draft-undo').disabled, false);
  await h.navigate('#transactions'); await h.choose('month-filter', ''); await h.choose('review-only', true);
  assert.ok(records(h).some(row => /Category was deleted/.test(text(row))));
  // Undo in the save bar restores the category in one step.
  await h.click('draft-undo');
  await h.navigate('#categories');
  assert.ok(categoryRow(h, 'spending', 'Eating out'));
});

test('Categories hide and show subcategories, search names, lists, colors and rule text, and save a chosen color', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#categories');
  h.get('category-add-name').value = 'Invented pets'; await h.get('category-add-name').emit('input');
  await h.choose('category-add-parent', 'household');
  await h.click('category-add');
  const toggle = () => categoryRow(h, 'spending', 'Household').children[0];
  assert.equal(toggle().getAttribute?.('aria-expanded') ?? toggle().attributes['aria-expanded'], 'true', 'subcategories start shown');
  assert.equal(toggle().attributes['aria-label'], 'Hide the 1 subcategory of Household');
  await toggle().click();
  assert.equal(categoryRow(h, 'spending', 'Invented pets'), undefined, 'hidden under its parent');
  assert.equal(toggle().attributes['aria-expanded'], 'false');
  assert.equal(h.observed.focused, toggle(), 'focus stays on the toggle');
  // Search finds a hidden subcategory by its parent's name, and brings the parent along.
  h.get('category-search').value = 'household'; await h.get('category-search').emit('input');
  assert.ok(categoryRow(h, 'spending', 'Invented pets'));
  assert.equal(categoryRow(h, 'spending', 'Household').children[0].className.includes('category-toggle'), false, 'search shows every match, so no toggle');
  assert.equal(h.get('category-section-income').hidden, true, 'a list with no match is hidden');
  h.get('category-search').value = 'income'; await h.get('category-search').emit('input');
  assert.ok(categoryRow(h, 'income', 'Paycheck'), 'the list name is searchable');
  assert.equal(h.get('category-section-spending').hidden, true);
  // A rule's description text finds the category it files into.
  await h.navigate('#rules');
  await h.click('rule-new');
  h.get('rule-contains').value = 'invented kibble'; await h.get('rule-contains').emit('input');
  await h.choose('rule-category', 'invented-pets');
  await h.click('rule-save');
  await h.navigate('#categories');
  h.get('category-search').value = 'kibble'; await h.get('category-search').emit('input');
  assert.match(text(categoryRow(h, 'spending', 'Invented pets')), /Rule text: "invented kibble"/);
  assert.equal(h.get('category-search-count').textContent, '1 category match.');
  h.get('category-search').value = 'no such invented text'; await h.get('category-search').emit('input');
  assert.equal(h.get('category-search-empty').hidden, false);
  h.get('category-search').value = ''; await h.get('category-search').emit('input');
  assert.equal(categoryRow(h, 'spending', 'Invented pets'), undefined, 'clearing the search keeps the parent hidden');
  await toggle().click();
  // A chosen color is saved with the category and shown beside its name.
  await button(categoryRow(h, 'spending', 'Invented pets'), 'Edit').click();
  const color = findText(h.get('category-list-spending'), node => node.tagName === 'SELECT' && node.children.some(option => option.value === 'violet'));
  assert.match(color.children[0].textContent, /^Automatic \(/, 'automatic names the color it gives');
  color.value = 'violet'; await color.emit('change');
  await button(h.get('category-list-spending'), 'Save').click();
  assert.equal(h.modelSession.ledger.categoryEvents.at(-1).color, 'violet');
  const swatch = findText(categoryRow(h, 'spending', 'Invented pets'), node => node.className === 'category-swatch');
  assert.equal(swatch.dataset.color, 'violet');
  assert.equal(swatch.attributes['aria-hidden'], 'true', 'the name carries the meaning; the color is decoration');
  assert.match(text(categoryRow(h, 'spending', 'Invented pets')), /Violet/, 'the color is also named in words');
});

test('the full correction form picks from the list or creates a category in the same step', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  await h.detail('GROCER 1');
  await h.choose('correction-type', 'category-correction');
  assert.equal(h.get('category').children[0].textContent, 'Keep Groceries');
  assert.equal(h.get('category-new-fields').hidden, true);
  await h.choose('category', '__new');
  assert.equal(h.get('category-new-fields').hidden, false);
  h.get('category-new-name').value = 'Farmers market'; await h.get('category-new-name').emit('input');
  await h.choose('category-new-parent', 'groceries');
  assert.equal(h.get('correction-rationale').value, 'Changed category from Groceries to new category Farmers market.');
  const before = h.modelSession.stagedHistory.length;
  await h.click('stage-correction');
  assert.equal(h.modelSession.stagedHistory.length, before + 1, 'one undoable step');
  assert.equal(h.modelSession.ledger.categoryEvents.at(-1).parentId, 'groceries');
  assert.equal(h.modelSession.ledger.events.at(-1).categoryId, 'farmers-market');
});

const ruleRow = (h, position) => h.get('rule-list').children[position - 1];

test('Rules saves a rule, previews what it would file, and changes nothing until Apply', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#rules');
  assert.equal(h.get('activity-navigation').hidden, false, 'Rules is an Activity view');
  assert.equal(h.get('rule-empty').hidden, false);
  await h.click('rule-new');
  assert.equal(h.get('rule-editor').hidden, false);
  assert.equal(h.get('rule-save').disabled, true, 'a rule needs text to match');
  h.get('rule-contains').value = 'brokerage fee'; await h.get('rule-contains').emit('input');
  await h.choose('rule-category', 'fees-and-interest');
  assert.match(h.get('rule-editor-matches').textContent, /^Matches 12 transactions that need review now\./);
  const before = structuredClone(h.modelSession.ledger.events);
  await h.click('rule-save');
  assert.deepEqual(h.modelSession.ledger.events, before, 'saving a rule changes no transaction');
  assert.equal(h.get('rule-preview').hidden, false);
  assert.match(h.get('rule-preview-title').textContent, /^Rule 1 would file 12 transactions that need review$/);
  assert.match(text(h.get('rule-preview-list').children[0]), /INVENTED BROKERAGE FEE .* → Spending › Fees and interest/);
  assert.equal(h.get('rule-apply').textContent, 'Apply to 12 transactions');
  await h.click('rule-apply');
  assert.match(h.get('rule-form-status').textContent, /^12 transactions filed by rule\./);
  const fees = getEffectiveActivities(h.modelSession.ledger).filter(activity => activity.sourceDescription === 'INVENTED BROKERAGE FEE');
  assert.ok(fees.every(activity => activity.activityKind === 'spending' && activity.categoryId === 'fees-and-interest'));
  assert.match(text(ruleRow(h, 1)), /No transaction that needs review matches/);
  assert.equal(h.state.writes, 0, 'staging never saves');
});

test('Rules run first to last, move, turn off, delete in one tap, and come back with Undo', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#rules');
  for (const [contains, category] of [['brokerage', 'other'], ['brokerage fee', 'fees-and-interest']]) {
    await h.click('rule-new');
    h.get('rule-contains').value = contains; await h.get('rule-contains').emit('input');
    await h.choose('rule-category', category);
    await h.click('rule-save');
  }
  assert.match(text(ruleRow(h, 1)), /Matches 12 transactions/, 'the broad rule wins while it is first, and spending never files money in');
  assert.match(text(ruleRow(h, 2)), /No transaction that needs review matches/);
  await button(ruleRow(h, 2), 'Move up').click();
  assert.match(text(ruleRow(h, 1)), /1\. Description contains "brokerage fee".*Matches 12 transactions/);
  await button(ruleRow(h, 1), 'Turn off').click();
  assert.match(text(ruleRow(h, 1)), /Off/);
  assert.match(text(ruleRow(h, 2)), /Matches 12 transactions/);
  assert.equal(h.get('rules-apply-all').textContent, 'Apply all rules (12)');
  const asked = h.observed.confirmations.length;
  await button(ruleRow(h, 1), 'Delete').click();
  assert.equal(h.observed.confirmations.length, asked, 'a staged, undoable delete asks nothing');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(h.get('rule-form-status').textContent, /^Rule 1 deleted\. Transactions it already filed keep their category\. Choose Undo/);
  await h.click('draft-undo');
  assert.equal(h.get('rule-list').children.length, 2, 'Undo brings the rule back');
  await button(ruleRow(h, 1), 'Delete').click();
  assert.equal(h.get('rule-list').children.length, 1);
  await h.click('rules-apply-all');
  assert.match(h.get('rule-preview-title').textContent, /^Your rules would file 12 transactions that need review$/);
  assert.match(text(h.get('rule-preview-list')), /→ Spending › Other/);
  assert.equal(h.get('rule-preview-list').children.length, 12);
});

test('Rules can be searched and filtered without changing run order or positions', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#categories');
  h.get('category-add-name').value = 'Rule filter category'; await h.get('category-add-name').emit('input');
  await h.click('category-add');
  await h.navigate('#rules');
  const checkingName = recipe.ledger.accounts.find(account => account.accountId === recipe.accounts.checking).displayName;
  const savingsName = recipe.ledger.accounts.find(account => account.accountId === recipe.accounts.savings).displayName;
  const makeRule = async ({description, category, kind = 'spending', account}) => {
    await h.click('rule-new');
    h.get('rule-contains').value = description; await h.get('rule-contains').emit('input');
    await h.choose('rule-kind', kind);
    if (category) await h.choose('rule-category', category);
    if (account) {
      const label = h.get('rule-accounts').children.find(item => item.children[1].textContent === account);
      assert.ok(label, `Missing account ${account}`);
      label.children[0].checked = true; await label.children[0].emit('change');
    }
    await h.click('rule-save');
    if (!h.get('rule-preview').hidden) await h.click('rule-preview-cancel');
  };
  await makeRule({description:'Invented coffee', category:'fees-and-interest', account:checkingName});
  await makeRule({description:'Invented books', category:'paycheck', kind:'income', account:savingsName});
  await makeRule({description:'Unmatched invented description', category:'rule-filter-category', account:checkingName});

  h.get('rules-search').value = 'fees and interest'; await h.get('rules-search').emit('input');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /1\. Description contains "Invented coffee"/);
  h.get('rules-search').value = 'Invented coffee'; await h.get('rules-search').emit('input');
  assert.equal(h.get('rule-list').children.length, 1, 'search includes description text');
  h.get('rules-search').value = savingsName; await h.get('rules-search').emit('input');
  assert.equal(h.get('rule-list').children.length, 1, 'search includes account names');
  h.get('rules-search').value = ''; await h.get('rules-search').emit('input');

  await h.choose('rules-category-filter', 'fees-and-interest');
  assert.equal(h.get('rule-list').children.length, 1);
  await h.choose('rules-category-filter', '');
  await h.choose('rules-type-filter', 'income');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /2\. Description contains "Invented books"/);
  await h.choose('rules-type-filter', '');
  await h.choose('rules-account-filter', recipe.accounts.savings);
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /2\. Description contains "Invented books"/);
  await h.choose('rules-account-filter', '');

  const off = button(h.get('rule-list').children[0], 'Turn off');
  await off.click();
  await h.navigate('#categories');
  await button(categoryRow(h, 'spending', 'Rule filter category'), 'Delete').click();
  await h.navigate('#rules');
  await h.choose('rules-status-filter', 'category-deleted');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /3\. Description contains "Unmatched invented description".*category was deleted/);
  await h.choose('rules-status-filter', '');
  await h.choose('rules-status-filter', 'off');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /1\. Description contains "Invented coffee".*Off/);
  await h.choose('rules-status-filter', 'no-matches');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /2\. Description contains "Invented books".*No transaction that needs review matches/);
  assert.equal(h.get('rule-filter-empty').hidden, true);

  // Rule 2 contains rule 4's text, covers its account and type, and runs first.
  await h.choose('rules-status-filter', '');
  await makeRule({description:'Invented books club', category:'paycheck', kind:'income', account:savingsName});
  await h.choose('rules-status-filter', 'overlapped');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.match(text(h.get('rule-list').children[0]), /4\. Description contains "Invented books club".*Rule 2 runs first and matches everything this rule matches/);
  assert.equal(ruleCatalog(h.modelSession.ledger).rules.map(rule => rule.position).join(), '1,2,3,4', 'the flag never reorders rules');
});

test('Rules move to the top or bottom of the full run order, even while a filter hides rules', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#rules');
  for (const contains of ['Invented alpha', 'Invented beta', 'Invented gamma', 'Invented delta']) {
    await h.click('rule-new');
    h.get('rule-contains').value = contains; await h.get('rule-contains').emit('input');
    await h.click('rule-save');
    if (!h.get('rule-preview').hidden) await h.click('rule-preview-cancel');
  }
  const order = () => ruleCatalog(h.modelSession.ledger).rules.map(rule => rule.descriptionContains);
  const orders = () => h.modelSession.ledger.ruleEvents.filter(event => event.eventType === 'rule-order').length;
  assert.equal(button(ruleRow(h, 1), 'Move to top').disabled, true, 'the first rule cannot move up');
  assert.equal(button(ruleRow(h, 4), 'Move to bottom').disabled, true);
  h.get('rules-search').value = 'gamma'; await h.get('rules-search').emit('input');
  assert.equal(h.get('rule-list').children.length, 1);
  assert.equal(button(ruleRow(h, 1), 'Move up').disabled, false, 'a filtered rule still moves past rules the filter hides');
  await button(ruleRow(h, 1), 'Move to top').click();
  assert.deepEqual(order(), ['Invented gamma', 'Invented alpha', 'Invented beta', 'Invented delta']);
  assert.equal(orders(), 1, 'one move is one rule-order record');
  assert.match(text(ruleRow(h, 1)).trim(), /^1\. Description contains "Invented gamma"/, 'the list keeps showing run positions');
  assert.match(h.get('rule-form-status').textContent, /^Rule moved to position 1 of 4\./);
  await button(ruleRow(h, 1), 'Move down').click();
  assert.deepEqual(order(), ['Invented alpha', 'Invented gamma', 'Invented beta', 'Invented delta']);
  // The handle moves from the keyboard too: End sends the rule to the bottom.
  const grip = ruleRow(h, 1).children[0];
  assert.equal(grip.className, 'rule-grip');
  await grip.emit('keydown', {key:'End'});
  assert.deepEqual(order(), ['Invented alpha', 'Invented beta', 'Invented delta', 'Invented gamma']);
  assert.equal(orders(), 3);
  assert.equal(h.observed.focused, h.get('rule-list').children[0].children[0], 'focus stays on the moved rule');
  h.get('rules-search').value = ''; await h.get('rules-search').emit('input');
  assert.deepEqual(h.get('rule-list').children.map(item => text(item).trim().match(/^\d+\. Description contains "([^"]+)"/)[1]), order(), 'unfiltered, the list is the run order');
  await h.click('draft-undo');
  assert.deepEqual(order(), ['Invented alpha', 'Invented gamma', 'Invented beta', 'Invented delta'], 'Undo reverses one move');
});

test('a rule with an amount condition shows it, and the editor needs a valid amount before saving', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#rules');
  await h.click('rule-new');
  h.get('rule-contains').value = 'brokerage fee'; await h.get('rule-contains').emit('input');
  assert.equal(h.get('rule-amount-field').hidden, true, 'any amount needs no amount field');
  await h.choose('rule-amount-comparison', 'between');
  assert.equal(h.get('rule-amount-max-field').hidden, false);
  assert.equal(h.get('rule-amount-currency-field').hidden, true, 'one currency needs no currency choice');
  assert.equal(h.get('rule-save').disabled, true, 'Between needs both amounts');
  h.get('rule-amount').value = '$50'; await h.get('rule-amount').emit('input');
  h.get('rule-amount-max').value = '5'; await h.get('rule-amount-max').emit('input');
  assert.equal(h.get('rule-save').disabled, true, 'the first amount must not be more than the second');
  assert.match(h.get('rule-editor-matches').textContent, /first amount must not be more than the second/);
  h.get('rule-amount').value = '0'; await h.get('rule-amount').emit('input');
  h.get('rule-amount-max').value = '1,000'; await h.get('rule-amount-max').emit('input');
  assert.match(h.get('rule-editor-matches').textContent, /^Matches 12 transactions/);
  await h.click('rule-save');
  const [rule] = ruleCatalog(h.modelSession.ledger).rules;
  assert.deepEqual(rule.amountCondition, {comparison:'between', currency:'USD', amount:'0', maxAmount:'1000'});
  assert.match(text(ruleRow(h, 1)), /Description contains "brokerage fee", amount between \$0\.00 and \$1,000\.00/);
  await button(ruleRow(h, 1), 'Turn off').click();
  assert.deepEqual(ruleCatalog(h.modelSession.ledger).rules[0].amountCondition, rule.amountCondition, 'turning a rule off keeps its amount');
  h.get('rules-search').value = 'between'; await h.get('rules-search').emit('input');
  assert.equal(h.get('rule-list').children.length, 1, 'search includes the amount condition');
});

test('an inline transfer decision names the other account and links the matching row', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', '2025-12'); await h.navigate('#transactions');
  await h.choose('review-only', true);
  const row = records(h).find(item => /INVENTED SAVINGS TRANSFER OUT/.test(text(item)));
  assert.match(text(row), /Transfer needs its other account/);
  assert.match(text(row), /Other account not named/);
  await findText(row, node => node.className === 'decide-button').click();
  assert.equal(h.get('quick-type').value, 'transfer');
  const stage = findText(h.get('quick-review'), node => node.textContent === 'Apply decision');
  assert.equal(stage.disabled, true, 'a transfer needs its other account');
  await h.choose('quick-transfer-account', recipe.accounts.savings);
  const link = h.get('quick-transfer-link');
  assert.equal(link.checked, false, 'a matching amount is a suggestion; linking is the owner\'s choice');
  await h.choose('quick-transfer-link', true);
  assert.match(text(findText(h.get('quick-review'), node => /quick-link/.test(node.className || ''))), /Link with INVENTED SAVINGS TRANSFER IN on 2025-12-/);
  await stage.click();
  const out = getEffectiveActivities(h.modelSession.ledger).find(activity => activity.sourceDescription === 'INVENTED SAVINGS TRANSFER OUT' && activity.effectiveDate.startsWith('2025-12'));
  const into = getEffectiveActivities(h.modelSession.ledger).find(activity => activity.activityId === out.transferCounterpartyActivityId);
  assert.equal(into.sourceDescription, 'INVENTED SAVINGS TRANSFER IN');
  assert.equal(into.accountId, recipe.accounts.savings);
  assert.equal(h.modelSession.stagedHistory.length, 1);
  assert.equal(records(h).some(item => /INVENTED SAVINGS TRANSFER (OUT|IN)/.test(text(item))), false, 'both sides leave Needs review');
  await h.choose('review-only', false);
  const linked = records(h).find(item => /INVENTED SAVINGS TRANSFER OUT/.test(text(item)));
  assert.match(text(linked), /Invented .* → Invented .*/);
  // A transfer takes no category, so the detail form does not offer a category correction.
  await linked.children.at(-1).children[0].click();
  assert.equal(h.get('correction-type-category').disabled, true);
  assert.notEqual(h.get('correction-type').value, 'category-correction');
});

test('Match transfers opens from Needs review, previews Link all, and links every pair as one undoable step', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#transactions');
  assert.equal(h.get('transfer-match-open').hidden, true, 'the button belongs to the Needs review list');
  await h.choose('review-only', true);
  assert.equal(h.get('transfer-match-open').hidden, false);
  assert.equal(h.get('transfer-match-count').textContent, '36');
  assert.equal(h.get('transfer-match-open').attributes['aria-label'], 'Match transfers: 36 suggested pairs');
  await h.navigate('#transfers');
  assert.equal(h.get('transfers').hidden, false);
  assert.equal(h.get('transfer-pairs').children.length, 36);
  const first = h.get('transfer-pairs').children[0];
  assert.match(text(first), /INVENTED SAVINGS TRANSFER OUT.*Out of Invented .*2025-01-16.*-\$.*INVENTED SAVINGS TRANSFER IN.*Into Invented /, 'both sides of the pair are shown');
  assert.equal(h.get('transfer-choices-section').hidden, true);
  assert.equal(h.get('transfer-link-all').textContent, 'Link all (36)');
  await h.click('transfer-link-all');
  assert.equal(h.get('transfer-link-preview').hidden, false, 'Link all previews first');
  assert.equal(h.get('transfer-preview-list').children.length, 36);
  assert.equal(h.modelSession.stagedHistory.length, 0, 'the preview changes nothing');
  await h.click('transfer-link-cancel');
  assert.equal(h.get('transfer-link-preview').hidden, true);
  await h.click('transfer-link-all');
  assert.equal(h.get('transfer-link-confirm').textContent, 'Link 36 pairs');
  await h.click('transfer-link-confirm');
  assert.equal(h.modelSession.stagedHistory.length, 1, 'one undoable step');
  assert.match(h.get('transfer-form-status').textContent, /^36 transfer pairs linked\. Choose Undo/);
  assert.equal(h.get('transfer-pairs').children.length, 0);
  assert.equal(h.get('transfer-empty').hidden, false);
  assert.equal(h.state.writes, 0, 'saving stays separate');
  await h.click('draft-undo');
  assert.equal(h.get('transfer-pairs').children.length, 36, 'Undo brings every pair back');
  // One pair links by itself.
  await findText(h.get('transfer-pairs').children[0], node => node.tagName === 'BUTTON' && node.textContent === 'Link').click();
  assert.equal(h.get('transfer-pairs').children.length, 35);
  assert.equal(h.modelSession.stagedHistory.length, 1);
});

test('a failed Match transfers action records the existing diagnostic action ID', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#transfers');
  const before = new Set(recentReports().map(report => report.id));
  h.modelSession.linkTransfers = () => { throw Object.assign(new Error('Invented transfer failure'), {code:'transfer-pair-unavailable'}); };
  await findText(h.get('transfer-pairs').children[0], node => node.tagName === 'BUTTON' && node.textContent === 'Link').click();
  const diagnostic = recentReports().find(report => !before.has(report.id) && report.code === 'transfer-pair-unavailable');
  assert.ok(diagnostic, 'a rejected link records a diagnostic');
  assert.equal(JSON.parse(diagnostic.report).where.actionId, 'link-transfer');
  assert.equal(h.state.writes, 0);
});

test('Workbook history lists migrated months apart from imported transactions, without changing either', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.navigate('#transactions'); await h.choose('month-filter', '');
  assert.equal(h.get('sub-history').hidden, true, 'no workbook months, no Workbook view');
  const transactions = h.modelSession.ledger.activities.length, rows = h.get('filter-count').textContent;
  const fixture = JSON.parse(await readFile(new URL('../fixtures/historical-monthly-summary.synthetic.json', import.meta.url), 'utf8'));
  h.modelSession.stageHistoricalSummaries({expectedLedger:h.modelSession.ledger, input:fixture,
    decisions:fixture.records.map((_, recordIndex) => ({recordIndex, action:'accept', reason:'Invented review'}))});
  await h.choose('month-filter', '2025-01'); await h.choose('month-filter', '');
  assert.equal(h.get('sub-history').hidden, false);
  assert.equal(h.modelSession.ledger.activities.length, transactions, 'migrated months add no transactions');
  assert.equal(h.get('filter-count').textContent, rows, 'the Activity list is unchanged');
  assert.equal(records(h).some(row => /Invented living|Invented contract work/.test(text(row))), false);
  await h.navigate('#history');
  assert.equal(h.get('activity-navigation').hidden, false, 'Workbook history is an Activity view');
  await h.until(() => h.get('workbook-history-years').children.length > 0);
  assert.equal(h.get('workbook-history-summary').textContent, '2 months from the old workbook, January 2023 to March 2023.');
  const january = findText(h.get('workbook-history-years'), node => node.tagName === 'LI' && /January 2023/.test(text(node)));
  assert.match(text(january), /In \$1,000\.00 · Out \$600\.00/);
  assert.match(text(january), /Workbook totals/);
  assert.match(text(january), /Money out by category .*Invented living .*\$600\.00/);
  assert.match(text(january), /Net worth at the end of the month: \$25,000\.00/);
  assert.match(text(january), /Reviewed from a history file/);
  assert.equal(h.get('workbook-history-empty').hidden, true);
  assert.equal(h.state.writes, 0);
  await h.click('draft-undo');
  await h.navigate('#transactions');
  assert.equal(h.get('sub-history').hidden, true, 'undo removes the months and the view');
});

test('release with an inline decision open clears it without a failure', async () => {
  const h = await workspacePage(); await h.click('open-ledger'); await h.choose('month-filter', ''); await h.navigate('#transactions');
  await h.choose('review-only', true);
  await findText(records(h)[0], node => node.className === 'decide-button').click();
  assert.equal(h.get('transaction-rows').children.some(row => row.className === 'quick-review'), true);
  // A chosen category makes the panel read the category list when it refreshes.
  await h.choose('quick-category', 'groceries');
  h.state.releaseVerified = true; await h.click('release-ledger');
  assert.equal(h.modelSession.ledger, null);
  assert.deepEqual(h.diagnostics(), [], 'no failure report after release');
  assert.doesNotMatch(h.get('action-status').textContent, /failed|check/i);
});

test('the balance check shows each check, and a gap can be declared as days with no transactions', async () => {
  const fixture = await createSyntheticFinancialPosition();
  const h = await workspacePage({ledger:fixture.ledger}); await h.click('open-ledger');
  h.get('position-date').value = '2025-03-31'; await h.get('position-date').emit('change');
  await accountRow(h, 'Invented checking').click();
  assert.equal(h.get('balance-check').hidden, false);
  assert.equal(h.get('balance-check-summary').textContent, 'Checked Jan 1, 2025 to Jan 31, 2025');
  assert.match(text(h.get('balance-check-list')), /Matches/);
  // A bank balance two months later: no import covers February and March.
  await h.choose('balance-account', fixture.accounts.checking);
  h.get('balance-date').value = '2025-03-31'; h.get('balance-amount').value = '2200.00'; await h.get('balance-amount').emit('input');
  assert.equal(h.get('stage-balance').disabled, false, 'a note is optional');
  await h.click('stage-balance');
  assert.equal(h.modelSession.ledger.positionEvents.at(-1).source.reference, 'Statement balance');
  assert.equal(h.get('balance-check-summary').textContent, '1 of 2 checks match');
  assert.match(text(h.get('balance-check-list')), /No import covers Feb 1, 2025 to Mar 31, 2025/);
  const find = (element, label) => element.textContent === label ? element : element.children.map(child => find(child, label)).find(Boolean);
  await find(h.get('balance-check-list'), 'No transactions on these days').click();
  const quiet = h.modelSession.ledger.positionEvents.at(-1);
  assert.deepEqual([quiet.eventType, quiet.start, quiet.end], ['quiet-period', '2025-02-01', '2025-03-31']);
  assert.equal(h.get('balance-check-summary').textContent, 'Checked Jan 1, 2025 to Mar 31, 2025');
  assert.match(text(h.get('balance-check-quiet')), /Feb 1, 2025 to Mar 31, 2025/);
  await h.click('draft-undo');
  assert.equal(h.get('balance-check-summary').textContent, '1 of 2 checks match');
  assert.equal(h.state.writes, 0);
});

test('an empty database names its first steps on every tab until the first import', async () => {
  const {createLedger} = await import('../js/canonical-import.mjs');
  const empty = createLedger({now:'2026-12-01T00:00:00.000Z', idFactory:() => 'f00d0004-0000-4000-8000-000000000001'});
  const h = await workspacePage({ledger:empty}); await h.click('open-ledger');
  // Home: the checklist, and no currency or "no issues" reason for an empty database.
  assert.equal(h.get('first-run').hidden, false);
  assert.deepEqual([h.get('first-run-account').dataset.done, h.get('first-run-import').dataset.done], ['false', 'false']);
  assert.match(text(h.get('summary-empty')), /No accounts yet/);
  assert.equal(h.get('summary-cards').hidden, true);
  assert.match(text(h.get('category-legend')), /No accounts yet/);
  assert.doesNotMatch(text(h.get('category-legend')), /currencies/);
  assert.equal(h.get('home-quality-link-text').textContent, 'Data quality: no accounts yet');
  assert.match(h.get('quality-meta').textContent, /No accounts yet, so nothing is checked/);
  assert.match(text(h.get('insights-withheld')), /Insights need an account with imported transactions/);
  assert.doesNotMatch(text(h.get('insights-withheld')), /more than one/);
  // Activity points to Import; Import points to Accounts; Accounts opens its form.
  await h.navigate('#transactions');
  assert.equal(h.get('empty-state').textContent, 'No transactions yet. Choose Import to add a CSV file from your bank.');
  const importNote = () => h.get('provider-import-workflow').children.find(child => /no accounts yet/.test(child.textContent));
  assert.equal(importNote().hidden, false);
  assert.equal(h.get('add-account').open, true);
  h.get('add-account').open = false;
  await h.navigate('#add-account'); await new Promise(setImmediate);
  assert.equal(h.get('add-account').open, true);
  assert.equal(h.observed.focused, h.get('new-account-name'));
  h.get('new-account-name').value = 'Invented first checking'; await h.get('new-account-name').emit('input');
  h.get('new-account-currency').value = 'USD'; await h.get('new-account-currency').emit('input');
  await h.click('stage-account');
  assert.equal(h.modelSession.ledger.accounts.length, 1);
  assert.deepEqual([h.get('first-run-account').dataset.done, h.get('first-run-import').dataset.done], ['true', 'false']);
  assert.equal(h.get('first-run').hidden, false, 'the checklist stays until the first import');
  assert.equal(importNote().hidden, true);
});

test('a database with imports shows no first-run checklist', async () => {
  const h = await workspacePage(); await h.click('open-ledger');
  assert.equal(h.get('first-run').hidden, true);
});

test('Insights and Data quality say they failed, not that nothing is open', async () => {
  const fail = () => { throw Object.assign(new Error('Invented calculation failure'), {code:'invalid-canonical-ledger'}); };
  const h = await workspacePage({overrides:{buildInsights:fail, buildDataQuality:fail}}); await h.click('open-ledger');
  assert.match(h.get('insights-meta').textContent, /Insights could not be calculated/);
  assert.match(text(h.get('home-insights-body')), /Insights could not be calculated/);
  assert.match(h.get('quality-meta').textContent, /Data quality could not be checked/);
  assert.match(text(h.get('home-net-worth-body')), /Net worth could not be calculated/);
  // The open still succeeds; the report stays under Recent problems.
  assert.ok(text(h.get('recent-problems')).length > 0);
});
test('detail duplicate control retains the chosen transaction through save and reopen',async()=>{
 const row=replayRow();
 const {ledger}=replayFixture(2,[row,{...row,rowOrdinal:2,physicalLine:3}]);
 const h=await workspacePage({ledger});await h.click('open-ledger');await h.choose('month-filter','');
 await h.navigate('#transactions');await h.search(row.sourceDescription);
 assert.equal(records(h).length,2);
 await records(h)[0].children.at(-1).children[0].click();
 assert.equal(h.get('duplicate-panel').hidden,false);
 assert.equal(h.get('merge-duplicate').disabled,true);
 const keep=h.get('duplicate-keep').children.find(option=>option.value).value;
 await h.choose('duplicate-keep',keep);
 assert.equal(h.get('merge-duplicate').disabled,false);
 await h.click('merge-duplicate');
 assert.equal(h.state.writes,0);
 assert.equal(getEffectiveActivities(h.modelSession.ledger).filter(a=>a.active).length,1);
 assert.equal(h.modelSession.ledger.observations.every(o=>o.activityId===keep),true);
 await h.click('undo-last-change');assert.equal(getEffectiveActivities(h.modelSession.ledger).filter(a=>a.active).length,2);
 await h.navigate('#transactions');await h.search(row.sourceDescription);
 await records(h)[0].children.at(-1).children[0].click();
 await h.choose('duplicate-keep',h.get('duplicate-keep').children.find(option=>option.value).value);
 await h.click('merge-duplicate');await h.click('save-ledger');await h.click('reopen-ledger');
 assert.equal(getEffectiveActivities(h.modelSession.ledger).filter(a=>a.active).length,1);
 await h.click('release-ledger');assert.equal(h.get('duplicate-keep').children.length,0);
});
test('Activity detail offers a same-reference SoFi transfer with a different separator',async()=>{
 const first=replayRow(0,{sourceDescription:'To Savings - 9876',normalizedDescription:'to savings - 9876',sourceAction:'Transfer'});
 const second=replayRow(1,{sourceDescription:'To Savings \u2022 9876',normalizedDescription:'to savings \u2022 9876',sourceAction:'Transfer'});
 const {ledger}=replayFixture(2,[first,second]);
 const h=await workspacePage({ledger});await h.click('open-ledger');await h.choose('month-filter','');
 await h.navigate('#transactions');await h.search('To Savings');
 assert.equal(records(h).length,2);
 await records(h)[0].children.at(-1).children[0].click();
 assert.equal(h.get('duplicate-panel').hidden,false);
 const target=h.get('duplicate-keep').children.find(option=>option.value).value;
 await h.choose('duplicate-keep',target);await h.click('merge-duplicate');
 assert.equal(getEffectiveActivities(h.modelSession.ledger).filter(a=>a.active).length,1);
 assert.equal(h.modelSession.ledger.observations.every(o=>o.activityId===target),true);
});
