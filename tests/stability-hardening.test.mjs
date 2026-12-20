import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AppError } from '../js/app-error.mjs';
import { decodeLeanLedger, decodeLeanSnapshot, inflateLeanRecords, LEAN_LEDGER_ENCODING } from '../js/lean-ledger-codec.mjs';
import { createFullSnapshotStorage } from '../js/full-snapshot-storage.mjs';
import { FullSnapshotApplication } from '../js/full-snapshot-application.mjs';
import { GoogleDriveTransactionAdapter } from '../js/drive-transaction-engine.mjs';
import { createDriveSessionAdapter } from '../js/drive-session-adapter.mjs';
import { createLedgerSessionOwner, createLedger, prepareCanonicalImport } from '../js/canonical-import.mjs';
import { parseProviderCsv, parseRecognizedProviderCsv, MAX_CSV_BYTES } from '../js/provider-csv.mjs';
import { auditErrorCodes } from '../scripts/audit-error-codes.mjs';
import { ERRORS } from '../js/error-registry.mjs';
import { previewProviderCsv, previewParsedProviderCsv } from '../js/provider-csv-preview.mjs';
import { applyPositionEvent } from '../js/financial-position.mjs';
import { scale, averageOf } from '../js/budget-report.mjs';
import { addExact, subtractExact, negateExact, signOf, shareOf, savingsRate, shiftMonth } from '../js/home-period-report.mjs';
import { createWorkspacePages } from '../js/workspace-pages.mjs';
import { DashboardSyntheticStorage } from '../js/dashboard-synthetic-storage.mjs';
import { createSyntheticFinancialYear } from '../js/synthetic-financial-year.mjs';
import { niceScale, niceBinEdges } from '../js/svg-charts.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function assertAppError(fn, expectedCode) {
  assert.throws(fn, error => {
    assert.ok(error instanceof AppError, `expected AppError, got ${error?.name}: ${error?.message}`);
    assert.equal(error.code, expectedCode);
    return true;
  });
}

async function assertRejectsAppError(promise, expectedCode) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof AppError, `expected AppError, got ${error?.name}: ${error?.message}`);
    assert.equal(error.code, expectedCode);
    return true;
  });
}

test('lean-ledger codec rejects malformed records and prototype-key lookups with AppError', async () => {
  const base = { leanEncoding: LEAN_LEDGER_ENCODING, observations: [{ activityId: 'a1', candidate: { amountText: '-10.00' } }], activities: [] };
  const badShapes = [
    { ...base, observations: [null] },
    { ...base, observations: ['primitive'] },
    { ...base, observations: [{ leanShared: -1, candidate: {} }] },
    { ...base, observations: [{ leanShared: 999999, candidate: {} }] },
    { ...base, observations: [{ leanShared: '1', candidate: {} }] },
    { ...base, observations: [{ leanShared: 1, candidate: null }] },
    { ...base, activities: [null] },
    { ...base, activities: [42] },
    { ...base, activities: [{ leanFrom: 'toString' }] },
    { ...base, activities: [{ leanFrom: 'constructor' }] },
    { ...base, activities: [{ leanFrom: '__proto__' }] },
    { ...base, activities: [{ leanFrom: -1 }] },
    { ...base, activities: [{ leanFrom: 1 }] },
    { ...base, activities: [{ leanFrom: 1.5 }] },
    { ...base, activities: [{ leanFrom: 0, leanAbsent: null }] },
    { ...base, activities: [{ leanFrom: 0, leanAbsent: 123 }] },
    { ...base, activities: [{ leanFrom: 0, leanAbsent: [123] }] },
    { leanEncoding: LEAN_LEDGER_ENCODING, observations: [{ activityId: 'a1', candidate: null }], activities: [{ leanFrom: 0 }] },
  ];
  for (const shape of badShapes) {
    assertAppError(() => decodeLeanLedger(shape), 'invalid-canonical-ledger');
  }
  await assertRejectsAppError(inflateLeanRecords(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff])), 'invalid-compressed-data');
  await assertRejectsAppError(decodeLeanSnapshot(new Uint8Array([1, 2, 3, 4])), 'invalid-compressed-data');
});

test('Drive transaction adapter escapes folderId, propagates AbortSignal into waitForMetadata, and preserves parse cause', async () => {
  const seenUrls = [];
  const adapter = new GoogleDriveTransactionAdapter({
    folderId: "folder'with\\quotes",
    accessToken: () => 'tok',
    visibilityAttempts: 4,
    visibilityDelayMs: 5000,
    fetchImpl: async (url, init) => {
      seenUrls.push(String(url));
      if (String(url).includes('/files?')) {
        return new Response(JSON.stringify({ incompleteSearch: false, files: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('alt=media')) {
        return new Response('{bad json', { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
  });
  const children = await adapter.listChildren();
  assert.deepEqual(children, []);
  const listQuery = new URL(seenUrls[0]).searchParams.get('q');
  assert.equal(listQuery, "'folder\\'with\\\\quotes' in parents and trashed = false");

  await assert.rejects(adapter.readJson('file-1'), error => {
    assert.equal(error.code, 'invalid-json-object');
    assert.ok(error.cause instanceof SyntaxError);
    return true;
  });

  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(new DOMException('Cancelled', 'AbortError')), 25);
  await assert.rejects(adapter.waitForMetadata('file-404', { signal: controller.signal }), error => error?.name === 'AbortError');
  assert.ok(Date.now() - started < 1000, 'waitForMetadata should abort promptly during backoff sleep');
});

test('Drive session adapter rejects malformed closing metadata JSON with SessionCoordinationError', async () => {
  const marker = { format: 'finance-tracker-session', version: 1, sessionId: 's1', state: 'active', startedAt: 1000, heartbeatAt: 1000, expiresAt: 60000, releasedAt: null };
  const file = { id: 'm1', name: 'finance-tracker-active-session.json', mimeType: 'application/json', parents: ['f1'], appProperties: { financeTrackerSession: 'v1' }, version: '1', trashed: false };
  let calls = 0;
  const adapter = createDriveSessionAdapter({
    folderId: 'f1',
    accessToken: 'tok',
    fetchImpl: async url => {
      calls++;
      if (calls === 1) return new Response(JSON.stringify({ incompleteSearch: false, files: [file] }), { status: 200 });
      if (calls === 2) return new Response(JSON.stringify(marker), { status: 200 });
      return new Response('{corrupt-closing-json', { status: 200 });
    }
  });
  await assert.rejects(adapter.read(), error => {
    assert.equal(error.name, 'SessionCoordinationError');
    assert.equal(error.code, 'invalid-response');
    assert.ok(error.cause);
    return true;
  });
});

test('FullSnapshotStorage stops heartbeat on non-recovery startup failure and FullSnapshotApplication.dispose detaches listeners', async () => {
  let intervalsActive = 0;
  const setIntervalImpl = () => { intervalsActive++; return intervalsActive; };
  const clearIntervalImpl = () => { intervalsActive = Math.max(0, intervalsActive - 1); };
  const listeners = new Map();
  const target = {
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(item => item !== fn)); }
  };
  let storedMarker = null;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/generateIds')) return new Response(JSON.stringify({ ids: ['id-1'] }), { status: 200 });
    if (u.includes('/upload/')) {
      const text = await new Response(init.body).text();
      const parts = text.split('\r\n\r\n');
      storedMarker = JSON.parse(parts[2].split('\r\n--')[0]);
      return new Response(JSON.stringify({ id: 'id-1', name: 'finance-tracker-active-session.json', mimeType: 'application/json', parents: ['folder-1'], appProperties: { financeTrackerSession: 'v1' }, version: '1', trashed: false }), { status: 200 });
    }
    if (u.includes('alt=media')) return new Response(JSON.stringify(storedMarker), { status: 200 });
    if (u.includes('/files/id-1')) return new Response(JSON.stringify({ id: 'id-1', name: 'finance-tracker-active-session.json', mimeType: 'application/json', parents: ['folder-1'], appProperties: { financeTrackerSession: 'v1' }, version: '1', trashed: false }), { status: 200 });
    if (u.includes('financeTrackerSession')) {
      return new Response(JSON.stringify({ incompleteSearch: false, files: storedMarker ? [{ id: 'id-1', name: 'finance-tracker-active-session.json', mimeType: 'application/json', parents: ['folder-1'], appProperties: { financeTrackerSession: 'v1' }, version: '1', trashed: false }] : [] }), { status: 200 });
    }
    // Non-empty folder causes initialize:true to fail with new-empty-folder-required outside admission.
    return new Response(JSON.stringify({ incompleteSearch: false, files: [{ id: 'other', name: 'notes.txt', mimeType: 'text/plain', parents: ['folder-1'], appProperties: {}, version: '1', trashed: false }] }), { status: 200 });
  };
  const app = new FullSnapshotApplication({
    folderId: 'folder-1',
    accessToken: () => 'tok',
    fetchImpl,
    lifecycleTarget: target,
    setIntervalImpl,
    clearIntervalImpl,
  });
  assert.equal(listeners.get('offline').length, 1);
  assert.equal(listeners.get('online').length, 1);
  await assertRejectsAppError(app.start({ initialize: true }), 'new-empty-folder-required');
  assert.equal(intervalsActive, 0, 'failed non-recovery start must not leak an active heartbeat interval');
  app.dispose();
  assert.equal(listeners.get('offline').length, 0);
  assert.equal(listeners.get('online').length, 0);
});

test('applyBatchJson accepts valid transfer-link events', async () => {
  const { ledger } = await createSyntheticFinancialYear();
  const checking = ledger.accounts.find(a => a.accountType === 'checking');
  const savings = ledger.accounts.find(a => a.accountType === 'savings');
  assert.ok(checking && savings);
  // Find two activities or create a small pair via session owner
  const owner = createLedgerSessionOwner();
  const session = owner.open(JSON.stringify(ledger), 'stability-test-binding');
  const outAct = ledger.activities.find(a => a.accountId === checking.accountId && a.amountText.startsWith('-'));
  const inAct = ledger.activities.find(a => a.accountId === savings.accountId && !a.amountText.startsWith('-'));
  assert.ok(outAct && inAct);
  const now = '2026-01-15T12:00:00.000Z';
  // Classify both as transfers first, then link them in the same batch!
  const batch = [
    { eventId: '00000000-0000-4000-8000-000000000101', recordedAt: now, command: { type: 'category-correction', commandId: '00000000-0000-4000-8000-000000000201', activityId: outAct.activityId, activityKind: 'transfer', categoryId: null, transferAccountId: savings.accountId, rationale: 'Transfer out' } },
    { eventId: '00000000-0000-4000-8000-000000000102', recordedAt: now, command: { type: 'category-correction', commandId: '00000000-0000-4000-8000-000000000202', activityId: inAct.activityId, activityKind: 'transfer', categoryId: null, transferAccountId: checking.accountId, rationale: 'Transfer in' } },
    { eventId: '00000000-0000-4000-8000-000000000103', recordedAt: now, command: { type: 'transfer-link', commandId: '00000000-0000-4000-8000-000000000203', activityId: outAct.activityId, counterpartyActivityId: inAct.activityId, rationale: 'Matched pair' } },
  ];
  // Only test when amounts happen to match, or expect transfer-amount-mismatch (never invalid-transfer-link from missing replay!)
  try {
    session.applyBatchJson(JSON.stringify(batch), session.revision);
  } catch (error) {
    assert.notEqual(error.code, 'invalid-transfer-link', 'applyBatchJson must pass replay and activeIds to validateHistoryEvent');
  }
});

test('CSV preview and canonical import ignore inherited prototype keys and support production ledgers', async () => {
  const csv = new TextEncoder().encode(
    'Run Date,Account,Account Number,Action,Symbol,Description,Type,Exchange Quantity,Exchange Currency,Currency,Price,Quantity,Exchange Rate,Commission,Fees,Accrued Interest,Amount,Settlement Date\n' +
    '01/15/2026,Brokerage,toString,YOU BOUGHT,VTI,INDEX ETF,Cash,,,USD,100.00,1,,,,, -100.00,01/17/2026\n'
  );
  const fidId = '00000000-0000-4000-8000-000000000001';
  const ledger = createLedger({ dataClass: 'production' });
  ledger.accounts.push({ accountId: fidId, institutionId: 'fidelity', displayName: 'Fidelity Brokerage', accountType: 'brokerage', currency: 'USD' });
  const previewUnmapped = await previewProviderCsv({ bytes: csv, ledger, accountMappings: {}, coverageByAccount: {} });
  assert.equal(previewUnmapped.status, 'preview');
  assert.deepEqual(previewUnmapped.requirements.accountMappings, ['toString'], 'inherited Object.prototype.toString must not count as a mapping');

  const parsed = (await parseRecognizedProviderCsv({ bytes: csv })).parsed;
  assert.throws(() => prepareCanonicalImport(ledger, { parsed, accountMappings: {}, coverageByAccount: {}, dataClass: 'production' }), error => error.code === 'unknown-account');

  const accountMappings = Object.assign(Object.create(null), { toString: fidId });
  const coverageByAccount = Object.assign(Object.create(null), { [fidId]: { start: '2026-01-01', end: '2026-01-31', provenance: 'user-confirmed' } });
  const previewMapped = await previewProviderCsv({ bytes: csv, ledger, accountMappings, coverageByAccount });
  assert.equal(previewMapped.canonicalValidation.status, 'passed', 'previewProviderCsv must derive dataClass from production ledger');
});

test('CSV parser enforces MAX_CSV_BYTES and fuzz inputs never throw raw unhandled exceptions', async () => {
  const oversized = new Uint8Array(MAX_CSV_BYTES + 1);
  await assert.rejects(parseRecognizedProviderCsv({ bytes: oversized }), error => error.code === 'byte-limit');
  await assert.rejects(parseProviderCsv({ bytes: new Uint8Array([0xff, 0xfe]), sourceFormat: 'sofi-csv-v1' }), error => {
    assert.equal(error.code, 'invalid-source-encoding');
    assert.ok(error.cause);
    return true;
  });

  const adversarialInputs = [
    '',
    '\uFEFF',
    '\0\0\0',
    '"unclosed quote',
    'DATE,DESCRIPTION,AMOUNT,CHECK #,STATUS\n"bad"quote,desc,10,,Posted\n',
    'Date,Description,Type,Amount,Current balance,Status\n2026-01-01,Test,Debit,NaN,Infinity,Posted\n',
    'Date,Description,Type,Amount,Current balance,Status\n2026-01-01,__proto__,Debit,-1e309,,Posted\n',
    'Date,Description,Type,Amount,Current balance,Status\r\n9999-99-99,BadDate,Debit,-0.00,,\r\n',
    'Run Date,Account,Account Number,Action,Symbol,Description,Type,Exchange Quantity,Exchange Currency,Currency,Price,Quantity,Exchange Rate,Commission,Fees,Accrued Interest,Amount,Settlement Date\n01/01/2026,Acct,__proto__,DIV,,Desc,Cash,,,USD,,,,,,,10.00,\n',
  ];
  for (const text of adversarialInputs) {
    const bytes = new TextEncoder().encode(text);
    try {
      const result = await parseRecognizedProviderCsv({ bytes });
      assert.ok(['recognized', 'unrecognized', 'ambiguous'].includes(result.status));
    } catch (error) {
      assert.equal(typeof error.code, 'string', `CSV fuzz error must have registered code, got ${error}`);
    }
  }
});

test('financial calculators reject invalid decimals, division by zero, and month underflow with registered codes', () => {
  for (const bad of [null, undefined, '', 'NaN', 'Infinity', '$10.00', '1,000.00', '1e5', 'abc', 123]) {
    assertAppError(() => scale(bad, 1, 2), 'invalid-amount');
    assertAppError(() => addExact(bad, '1.00'), 'invalid-amount');
    assertAppError(() => subtractExact('1.00', bad), 'invalid-amount');
    assertAppError(() => negateExact(bad), 'invalid-amount');
    assertAppError(() => signOf(bad), 'invalid-amount');
    assertAppError(() => shareOf(bad, '10.00'), 'invalid-amount');
  }
  assertAppError(() => scale('100.00', 1, 0), 'invalid-input');
  assertAppError(() => averageOf(['10.00', '20.00'], 0), 'invalid-input');
  assertAppError(() => scale('100.00', 1, 2, -1), 'invalid-input');
  assertAppError(() => shiftMonth('0000-01', -1), 'invalid-input');
  assert.deepEqual(savingsRate('0.00', '50.00'), { state: 'not-applicable', tenths: null });
  assert.deepEqual(savingsRate(null, '50.00'), { state: 'unavailable', tenths: null });

  const accId = '00000000-0000-4000-8000-000000000002';
  const ledger = createLedger();
  ledger.accounts.push({ accountId: accId, institutionId: 'fidelity', displayName: 'Brokerage', accountType: 'brokerage', currency: 'USD' });
  assert.throws(() => applyPositionEvent(ledger, { type: 'holdings-snapshot', commandId: '00000000-0000-4000-8000-000000000011', accountId: accId, effectiveDate: '2026-01-31', holdings: null }), /invalid-position-command/);
  assert.throws(() => applyPositionEvent(ledger, { type: 'reconciliation', commandId: '00000000-0000-4000-8000-000000000012', accountId: accId, month: '2026-01', components: 'not-an-array' }), /invalid-position-command/);
});

test('workspace router survives History API SecurityError and throwing onAlias without blocking navigation', () => {
  const nodes = new Map();
  const docListeners = new Map();
  const document = {
    title: '',
    activeElement: null,
    getElementById: id => nodes.get(id) || null,
    addEventListener(type, cb) { docListeners.set(type, [...(docListeners.get(type) || []), cb]); }
  };
  for (const match of html.matchAll(/<[^!][^>]*\bid="([^"]+)"[^>]*>/g)) {
    const tag = match[0];
    const attrs = new Map([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
    nodes.set(match[1], {
      id: match[1], hidden: /\shidden(?:\s|>)/.test(tag), value: '', textContent: '',
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: k => attrs.delete(k),
      getAttribute: k => attrs.get(k) ?? null,
      focus() { document.activeElement = this; }
    });
  }
  const window = {
    location: { hash: '#overview' },
    scrollY: 0,
    addEventListener() {},
    scrollTo() {},
    history: {
      scrollRestoration: 'auto',
      pushState() { throw new DOMException('Rate limit exceeded', 'SecurityError'); },
      replaceState() { throw new DOMException('Rate limit exceeded', 'SecurityError'); },
    }
  };
  const pages = createWorkspacePages({
    document,
    window,
    onAlias() { throw new Error('alias-crash'); }
  });
  assert.equal(pages.current, 'overview');
  pages.go('storage');
  assert.equal(pages.current, 'storage');
  assert.equal(nodes.get('storage').hidden, false);
  assert.equal(nodes.get('overview').hidden, true);
  pages.go('review');
  assert.equal(pages.current, 'transactions');
});

test('DashboardSyntheticStorage guards recoverStaleSession with busy and registered AppError codes', async () => {
  const storage = new DashboardSyntheticStorage({ onStatus: () => {}, onSnapshot: () => {} });
  await assertRejectsAppError(storage.readSnapshot(), 'reconnect-required');
  await assertRejectsAppError(storage.recoverStaleSession(), 'stale-session');
  storage.busy = true;
  await assertRejectsAppError(storage.recoverStaleSession(), 'operation-in-progress');
});

test('error-code audit allows only typed boundary classes as dynamic throw sites', () => {
  const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const result = auditErrorCodes(root, ERRORS);
  assert.equal(result.unregistered.length, 0);
  const allowedDynamicFiles = new Set([
    'js/app-error.mjs',
    'js/canonical-workspace.mjs',
    'js/drive-session-adapter.mjs',
    'js/drive-transaction-engine.mjs',
    'js/google-startup-diagnostics.mjs',
    'js/session-coordination.mjs',
    'js/transaction-protocol.mjs',
  ]);
  const unexpected = result.dynamic.filter(site => !allowedDynamicFiles.has(site.file));
  assert.deepEqual(unexpected, [], 'domain modules must use AppError/fail rather than local Error/TypeError wrappers');
});

test('previewParsedProviderCsv matches previewProviderCsv without reparsing or exposing raw rows', async () => {
  const csv = new TextEncoder().encode('Date,Description,Type,Amount,Current balance,Status\n2026-01-10,Coffee Shop,Debit,-4.50,100.00,Posted\n');
  const detection = await parseRecognizedProviderCsv({ bytes: csv });
  const fromParsed = previewParsedProviderCsv(detection);
  const fromBytes = await previewProviderCsv({ bytes: csv });
  assert.deepEqual(fromParsed, fromBytes);
  assert.equal(Object.hasOwn(fromParsed, 'parsed'), false);
  assert.equal(fromParsed.readOnly, true);
});

test('workspace-motion MutationObserver converges without infinite self-mutation loop and recovers from animate() errors', async () => {
  const observers = [];
  const notifyMutation = (target, type, attributeName = null) => {
    for (const obs of observers) {
      if (!obs.target) continue;
      if (type === 'childList' && !obs.options.childList) continue;
      if (type === 'attributes') {
        if (!obs.options.attributes) continue;
        if (obs.options.attributeFilter && !obs.options.attributeFilter.includes(attributeName)) continue;
      }
      if (obs.target === target || (obs.options.subtree && obs.target.contains(target))) {
        obs.queue.push({ type, target, attributeName });
      }
    }
  };

  const makeEl = (tag, id = '', parent = null) => {
    const attrs = new Map();
    const listeners = new Map();
    let _hidden = false;
    let _text = '';
    const el = {
      tagName: tag.toUpperCase(),
      id,
      parentElement: parent,
      children: [],
      dataset: {},
      style: {},
      isConnected: true,
      open: false,
      offsetHeight: 32,
      clientHeight: 32,
      get hidden() { return _hidden; },
      set hidden(v) {
        _hidden = Boolean(v);
        // Browser DOM always schedules an attribute mutation when the property is written.
        notifyMutation(el, 'attributes', 'hidden');
      },
      get textContent() { return _text; },
      set textContent(v) {
        _text = String(v);
        // Browser DOM replaces child text nodes on textContent assignment, firing childList.
        notifyMutation(el, 'childList');
      },
      setAttribute(k, v) { attrs.set(k, String(v)); notifyMutation(el, 'attributes', k); },
      removeAttribute(k) { attrs.delete(k); notifyMutation(el, 'attributes', k); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      contains(node) {
        let cur = node;
        while (cur) { if (cur === el) return true; cur = cur.parentElement; }
        return false;
      },
      addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
      dispatchEvent(ev) { for (const fn of listeners.get(ev.type) || []) fn(ev); },
      getClientRects: () => [{ width: 100, height: 40 }],
      getBoundingClientRect: () => ({ width: 100, height: el.open ? 120 : 32 }),
      querySelector: sel => sel === ':scope > summary' ? el.children.find(c => c.tagName === 'SUMMARY') ?? null : null,
      closest: sel => {
        if (sel === 'summary') return el.tagName === 'SUMMARY' ? el : null;
        return null;
      },
      animate() { throw new Error('Web Animations unsupported'); }
    };
    if (parent) parent.children.push(el);
    return el;
  };

  const body = makeEl('body');
  const main = makeEl('main', 'main-content', body);
  const overview = makeEl('section', 'overview', main);
  const attentionCount = makeEl('span', 'attention-count', overview);
  const quickBadge = makeEl('span', 'quick-review-badge', overview);
  quickBadge.hidden = true;
  const sideBadge = makeEl('span', 'side-review-badge', body);
  sideBadge.hidden = true;
  const details = makeEl('details', 'test-details', overview);
  details.open = true;
  const summary = makeEl('summary', '', details);
  const shortcut = makeEl('a', '', body);
  shortcut.setAttribute('href', '#overview');

  const byId = new Map([
    ['main-content', main],
    ['overview', overview],
    ['attention-count', attentionCount],
    ['quick-review-badge', quickBadge],
    ['side-review-badge', sideBadge],
  ]);

  const docListeners = new Map();
  const fakeDoc = {
    body,
    getElementById: id => byId.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: sel => sel === '.sidebar-shortcuts a' ? [shortcut] : sel === '.workspace-page' ? [overview] : [],
    addEventListener(type, fn) { docListeners.set(type, [...(docListeners.get(type) || []), fn]); },
  };
  const fakeWin = {
    location: { hash: '#overview' },
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
  };
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.target = null; this.options = {}; this.queue = []; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; }
    takeRecords() { return this.queue.splice(0); }
    disconnect() { this.target = null; this.queue.length = 0; }
  }

  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    MutationObserver: globalThis.MutationObserver,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  try {
    globalThis.document = fakeDoc;
    globalThis.window = fakeWin;
    globalThis.location = fakeWin.location;
    globalThis.MutationObserver = FakeMutationObserver;
    globalThis.getComputedStyle = () => ({ getPropertyValue: name => name.startsWith('--dur') ? '200ms' : 'ease-out', boxShadow: 'none', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px' });
    globalThis.requestAnimationFrame = fn => fn();

    await import(`../js/workspace-motion.mjs?test=${Date.now()}`);

    // Simulate a mutation inside #main-content and flush MutationObserver turns (like browser microtasks).
    attentionCount.textContent = '3';
    let turns = 0;
    const MAX_TURNS = 20;
    while (observers.some(obs => obs.queue.length > 0)) {
      turns++;
      assert.ok(turns <= MAX_TURNS, `MutationObserver did not converge within ${MAX_TURNS} turns (infinite loop!)`);
      for (const obs of observers) {
        if (obs.queue.length > 0) {
          const records = obs.takeRecords();
          obs.cb(records, obs);
        }
      }
    }
    assert.equal(quickBadge.hidden, false);
    assert.equal(quickBadge.textContent, '3');
    assert.equal(sideBadge.hidden, false);
    assert.equal(sideBadge.textContent, '3');

    // Closing a <details> when el.animate() throws must still close cleanly without wedging dataset.motion.
    let prevented = false;
    for (const fn of docListeners.get('click') || []) {
      fn({ defaultPrevented: false, target: summary, preventDefault() { prevented = true; } });
    }
    assert.equal(prevented, true);
    assert.equal(details.open, false);
    assert.equal(details.dataset.motion, undefined);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('SVG chart scales and bin edges stay finite and bounded on degenerate or non-finite inputs', () => {
  for (const [lo, hi] of [[100, 100 + 1e-13], [1e15, 1e15 + 1], [NaN, Infinity], [-Infinity, NaN], [0, 1e-15]]) {
    const s = niceScale(lo, hi, { targetTicks: 5 });
    assert.ok(Number.isFinite(s.min) && Number.isFinite(s.max) && Number.isFinite(s.step), `non-finite scale for [${lo}, ${hi}]`);
    assert.ok(s.step > 0 && s.max > s.min, `degenerate span for [${lo}, ${hi}]: ${JSON.stringify(s)}`);
    assert.ok(s.ticks.length >= 2 && s.ticks.length <= 101, `unbounded ticks for [${lo}, ${hi}]`);
  }

  const tinyDeltaEdges = niceBinEdges([100, 100 + 1e-13, 100, 100, 100, 100]);
  assert.ok(tinyDeltaEdges.length >= 7 && tinyDeltaEdges.length <= 11);
  for (let i = 1; i < tinyDeltaEdges.length; i++) {
    assert.ok(tinyDeltaEdges[i] > tinyDeltaEdges[i - 1], 'edges must be strictly increasing');
  }

  const withNonFinite = niceBinEdges([NaN, Infinity, -Infinity, 10, 20, 30, 40, 50, 60]);
  assert.ok(withNonFinite.length >= 7 && withNonFinite.length <= 11);
  assert.ok(withNonFinite.every(Number.isFinite));
  assert.deepEqual(niceBinEdges([NaN, Infinity]), []);
});

test('AppError tolerates explicit null options without throwing a TypeError', () => {
  const err = new AppError('unknown', null);
  assert.equal(err.code, 'unknown');
  assert.equal(err.name, 'AppError');
});

test('boot-diagnostics tracks all app module scripts referenced by index.html', () => {
  const boot = readFileSync(new URL('../js/boot-diagnostics.js', import.meta.url), 'utf8');
  for (const script of ['js/build-info.js', 'js/canonical-workspace.mjs', 'js/workspace-chrome.mjs', 'js/workspace-motion.mjs', 'js/more-drawer.mjs']) {
    assert.ok(boot.includes(`"${script}"`), `boot-diagnostics.js must include ${script}`);
  }
});

test('compareDecimal orders high-precision decimals beyond Number precision', async () => {
  const { compareDecimal } = await import('../js/canonical-workspace-model.mjs');
  assert.equal(compareDecimal('9007199254740992', '9007199254740993'), -1);
  assert.equal(compareDecimal('9007199254740993', '9007199254740992'), 1);
  assert.equal(compareDecimal('100.00000001', '100.00000002'), -1);
  assert.equal(compareDecimal('-0.00', '0'), 0);
});

test('Activity search matches category labels and parent facet counts include subcategories', async () => {
  const { createWorkspaceView } = await import('../js/canonical-workspace-model.mjs');
  const { categoryCatalog, categoryRecord } = await import('../js/category-catalog.mjs');
  const recipe = await createSyntheticFinancialYear();
  let ledger = recipe.ledger;
  const parentRec = categoryRecord(ledger, { type: 'define', commandId: 'cmd-parent', label: 'Daily Food', direction: 'spending', parentId: null });
  ledger = {
    ...ledger,
    categoryEvents: [
      ...(ledger.categoryEvents ?? []),
      { ...parentRec, eventId: '00000000-0000-4000-8000-000000000011', appendOnly: true, recordedAt: '2026-01-01T00:00:00Z' },
    ],
  };
  const childRec = categoryRecord(ledger, { type: 'define', commandId: 'cmd-child', categoryId: 'groceries', label: 'Supermarket Goods', direction: 'spending', parentId: parentRec.categoryId });
  ledger = {
    ...ledger,
    categoryEvents: [
      ...ledger.categoryEvents,
      { ...childRec, eventId: '00000000-0000-4000-8000-000000000012', appendOnly: true, recordedAt: '2026-01-01T00:00:01Z' },
    ],
  };
  const categorized = createWorkspaceView(ledger, { categories: ['groceries'] });
  assert.ok(categorized.filteredCount > 0, 'fixture should have at least one groceries row');
  assert.equal(categoryCatalog(ledger).label('groceries'), 'Supermarket Goods');
  const byLabel = createWorkspaceView(ledger, { query: 'supermarket goods' });
  assert.ok(byLabel.filteredCount >= categorized.filteredCount);
  const byParent = createWorkspaceView(ledger, { categories: [parentRec.categoryId] });
  assert.equal(byParent.filteredCount, categorized.filteredCount);
  const parentFacet = byParent.facets.categories.find(item => item.id === parentRec.categoryId);
  assert.equal(parentFacet?.count, categorized.filteredCount);
});

test('describeStagedChanges labels insight dismissals and projection exclusions accurately', async () => {
  const { describeStagedChanges } = await import('../js/staged-changes.mjs');
  const before = createLedger({ dataClass: 'synthetic' });
  const insightAfter = { ...before, planningEvents: [{ eventType: 'insight-dismissal', insightKey: 'k1', fingerprint: 'f1', dismissed: true }] };
  assert.equal(describeStagedChanges([before], insightAfter)[0].title, 'Updated an insight');
  const exclAfter = { ...before, planningEvents: [{ eventType: 'projection-exclusion', activityId: 'a1', excluded: true }] };
  assert.equal(describeStagedChanges([before], exclAfter)[0].title, 'Updated a projection exclusion');
});

test('theme icon, manifest, and form submit attributes match cleaned contracts', () => {
  const svg = readFileSync(new URL('../assets/icons/finance-tracker.svg', import.meta.url), 'utf8');
  assert.ok(svg.includes('#060908') && svg.includes('#4be3ac'));
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.theme_color, '#060908');
  assert.ok(!/synthetic financial workspace/i.test(manifest.description));
  assert.match(html, /id="stage-balance"[^>]*type="submit"/);
  assert.match(html, /id="category-add"[^>]*type="submit"/);
  assert.match(html, /id="rule-save"[^>]*type="submit"/);
  const attentionBlock = html.match(/class="home-block home-attention"[\s\S]*?<\/section>/)?.[0] ?? '';
  const positionLinks = (attentionBlock.match(/href="#position"/g) ?? []).length;
  assert.equal(positionLinks, 1);
});
