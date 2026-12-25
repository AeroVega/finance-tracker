// Multi-year scale and full-stack performance benchmark (Node CPU, storage limits,
// simulated Drive latency, and real Chromium/Edge UI/DOM/heap timings).
// Invented data only.
// Usage:
//   node scripts/bench-app.mjs [--years=1,3,5] [--quick] [--format=lean-ledger-v1|full-snapshot-v1] [--latency=phone|slow|none] [--no-browser] [--mobile] [--json] [--save=<file>] [--compare=<baseline.json>]
//   node scripts/bench-app.mjs --fixture=realistic [--years=5] [--transactions-per-year=725] [--seed=1] [--find-limit] [--saves-per-year=50] [--backup-out=<dir>]
import assert from 'node:assert/strict';
import { randomUUID, webcrypto } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { getEffectiveActivities, summarizeLedgerPeriods, validateLedger } from '../js/canonical-import.mjs';
import { createWorkspaceViewReader } from '../js/canonical-workspace-model.mjs';
import { CanonicalWorkspaceSession } from '../js/canonical-workspace-session.mjs';
import { buildDataQuality } from '../js/data-quality.mjs';
import { GoogleDriveTransactionAdapter } from '../js/drive-transaction-engine.mjs';
import { FullSnapshotApplication, inspectFullSnapshotFolder } from '../js/full-snapshot-application.mjs';
import { encodeFullSnapshotBackup } from '../js/full-snapshot-backup.mjs';
import { FULL_SNAPSHOT_LIMITS } from '../js/full-snapshot-storage.mjs';
import { buildInsights } from '../js/insights.mjs';
import { decodeLeanSnapshot, encodeLeanLedger, encodeLeanSnapshot, LEAN_LEDGER_LIMITS } from '../js/lean-ledger-codec.mjs';
import { canonicalizeJcs } from '../js/transaction-protocol.mjs';
import { denseLedgerFixture } from '../tests/helpers/dense-ledger-fixture.mjs';
import { FIVE_YEAR_FIXTURE_DEFAULTS, fiveYearHistoryFixture } from '../tests/helpers/five-year-history-fixture.mjs';
import { HttpFullSnapshotDrive } from '../tests/helpers/http-full-snapshot-drive.mjs';
import { CdpBrowser } from './lib/cdp-browser.mjs';
import { startSandboxServer } from './lib/sandbox-server.mjs';

const args = Object.fromEntries(
	process.argv.slice(2)
		.map(arg => arg.replace(/^--/, '').split('='))
		.map(([k, v]) => [k, v ?? true])
);

if (args.help) {
	console.log(`Usage: node scripts/bench-app.mjs [options]
  --years=1,3,5       Comma-separated dense fixture years (1,3,5,10)
  --quick             Shortcut for --years=1,3
  --format=<name>     lean-ledger-v1 (default) or full-snapshot-v1
  --latency=<name>    Drive model profile: phone (default), slow, or none
  --no-browser        Skip real-browser CDP measurements
  --mobile            Use 390x844 touch viewport for browser benchmarks
  --json              Emit JSON only
  --save=<file>       Save structured JSON results to <file>
  --compare=<file>    Compare current results against a saved baseline JSON
  --fixture=<name>    dense (default) or realistic, the invented five-year history
  --transactions-per-year=<n>  Realistic fixture volume (default 725)
  --seed=<n>          Realistic fixture seed (default 1)
  --find-limit        Realistic fixture: grow a year at a time to the stored-size refusal or 30 years
  --saves-per-year=<n>  Realistic fixture: saves a year for the Drive space model (default 50)
  --backup-out=<dir>  Realistic fixture: write an encrypted backup of the measured ledger to <dir>
  --breakdown         Realistic fixture: gzip each stored collection separately at the measured year`);
	process.exit(0);
}

const yearsList = args.quick
	? [1, 3]
	: String(args.years ?? '1,3,5').split(',').map(Number);
const format = typeof args.format === 'string' ? args.format : 'lean-ledger-v1';
const latencyName = typeof args.latency === 'string' ? args.latency : 'phone';
const skipBrowser = Boolean(args['no-browser']);
const mobile = Boolean(args.mobile);
const jsonOnly = Boolean(args.json);

// Realistic fixture pass lines. Owner choices, 2026-12-10, from the five-year storage test plan.
const SAVES_PER_YEAR = 50;
const PASS_SHARE = 0.5; // stored and record bytes each at or under this share of their limit at five years
const MIN_YEARS_SUPPORTED = 10;
// docs/LEAN_LEDGER_STORAGE.md: the owner's volume, about 725 transactions a year.
const OWNER_TRANSACTIONS_PER_YEAR = 725;
// docs/FULL_SNAPSHOT_BACKUP_RECOVERY.md, owner review triggers. The Drive space one was
// 100 MB (2026-11-24) and is 1 GB since 2026-12-24.
const DRIVE_REVIEW_TRIGGER_BYTES = 1_000_000_000;
const PHONE_OPEN_REVIEW_SECONDS = 60;
const FIND_LIMIT_MAX_YEARS = 30;

const LATENCY_PROFILES = {
	none: { readMs: 0, writeMs: 0, upBytesPerSecond: Infinity, downBytesPerSecond: Infinity },
	phone: { readMs: 180, writeMs: 700, upBytesPerSecond: 1_500_000, downBytesPerSecond: 6_000_000 },
	slow: { readMs: 250, writeMs: 1300, upBytesPerSecond: 1_000_000, downBytesPerSecond: 5_000_000 },
};
assert.ok(Object.hasOwn(LATENCY_PROFILES, latencyName), `Unknown latency profile "${latencyName}"`);

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function randomizeIds(ledger) {
	const map = new Map();
	return JSON.parse(JSON.stringify(ledger).replace(UUID_RE, id => {
		if (!map.has(id)) map.set(id, randomUUID());
		return map.get(id);
	}));
}

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
}

function timeMedian(fn, repeats = 3) {
	const times = [];
	let last;
	for (let i = 0; i < repeats; i++) {
		const t0 = performance.now();
		last = fn();
		times.push(performance.now() - t0);
	}
	return { ms: +(median(times)).toFixed(2), result: last };
}

class BenchDrive extends HttpFullSnapshotDrive {
	constructor({ timing, ...options }) {
		super(options);
		this.timing = timing;
		this.pendingSettlement = new Set();
		this.link = Promise.resolve();
	}
	async transfer(bytes, perSecond, signal) {
		if (!bytes || !Number.isFinite(perSecond)) return;
		signal?.throwIfAborted();
		const turn = this.link.then(() => signal?.aborted ? undefined : delay(bytes / perSecond * 1000));
		this.link = turn;
		await turn;
		signal?.throwIfAborted();
	}
	async respond(target, options, category, id, row) {
		const file = this.files.get(id);
		if (category === 'media' && this.pendingSettlement.delete(id)) {
			file.metadata.version = String(BigInt(file.metadata.version) + 1n);
		}
		const write = category === 'create' || category === 'update';
		const signal = options.signal;
		await this.transfer(row.requestBytes, this.timing.upBytesPerSecond, signal);
		const ms = write ? this.timing.writeMs : this.timing.readMs;
		if (ms > 0) await delay(ms, undefined, { signal });
		const result = await super.respond(target, options, category, id, row);
		if (write && result.ok) this.pendingSettlement.add(row.fileId);
		await this.transfer(Number(result.headers.get('Content-Length')) || 0, this.timing.downBytesPerSecond, signal);
		return result;
	}
}

async function measureDrive(ledger, years) {
	const http = new BenchDrive({ timing: LATENCY_PROFILES.none });
	const createApp = () => new FullSnapshotApplication({
		folderId: http.folderId,
		format,
		accessToken: () => 'invented-test-token',
		fetchImpl: http.fetch,
		cryptoImpl: webcrypto,
		setIntervalImpl: () => 1,
		clearIntervalImpl: () => {},
		lifecycleTarget: null,
		isOnline: () => true,
	});
	const storage = {
		lifecycle: null,
		async connect({ requireExisting = false } = {}) {
			const preflight = new GoogleDriveTransactionAdapter({
				folderId: http.folderId,
				accessToken: () => 'invented-test-token',
				fetchImpl: http.fetch,
			});
			const { admission, format: detected } = await inspectFullSnapshotFolder(preflight, {
				requireEmpty: !requireExisting,
				requireExisting,
			});
			this.lifecycle = new FullSnapshotApplication({
				folderId: http.folderId,
				format: requireExisting ? detected : format,
				accessToken: () => 'invented-test-token',
				fetchImpl: http.fetch,
				cryptoImpl: webcrypto,
				setIntervalImpl: () => 1,
				clearIntervalImpl: () => {},
				lifecycleTarget: null,
				isOnline: () => true,
			});
			await this.lifecycle.start({ initialize: !requireExisting, admission });
		},
		createLedgerStore() { return this.lifecycle.createLedgerStore(); },
		async release() { const res = await this.lifecycle.release(); this.lifecycle = null; return res; },
	};
	const session = new CanonicalWorkspaceSession({ storage, online: () => true });
	try {
		session.preview(ledger);
		await session.savePreviewToNewCopy();
		await session.release();
	} catch (error) {
		await storage.lifecycle?.release().catch(() => {});
		return { refused: error.code || error.message };
	}

	http.timing = LATENCY_PROFILES[latencyName];
	const measurePhase = async (phase, fn) => {
		http.phase = phase;
		const t0 = performance.now();
		await fn();
		const sec = +((performance.now() - t0) / 1000).toFixed(2);
		const rows = http.requests.filter(row => row.phase === phase);
		return {
			seconds: sec,
			requests: rows.length,
			downloadedKB: Math.round(rows.reduce((sum, r) => sum + (r.responseBytes || 0), 0) / 1024),
			uploadedKB: Math.round(rows.reduce((sum, r) => sum + (r.requestBytes || 0), 0) / 1024),
		};
	};

	let openMetrics, saveMetrics;
	try {
		openMetrics = await measurePhase('open', () => session.open());
		session.correct({
			activityId: session.ledger.activities[0].activityId,
			type: 'category-correction',
			categoryId: 'invented',
			rationale: `Invented benchmark ${years}y`,
		});
		saveMetrics = await measurePhase('save', () => session.save());
		await session.release();
	} catch (error) {
		await storage.lifecycle?.release().catch(() => {});
		return { refused: error.code || error.message };
	}
	return { open: openMetrics, save: saveMetrics };
}

async function measureBrowser(browser, years, ledger) {
	const server = await startSandboxServer({
		port: 0,
		driveSim: true,
		format,
		seed: `dense-${years}y`,
		seedLedger: ledger,
		autoConfirm: true,
	});
	const viewport = mobile ? { width: 390, height: 844, hasTouch: true } : { width: 1280, height: 840, hasTouch: false };
	const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
	try {
		await page.route(/^https:\/\/.*/, route => route.abort());
		await page.goto(server.subpathUrl);
		await page.waitFor(() => !document.getElementById('open-ledger')?.disabled);

		const timeStep = async fn => {
			const t0 = performance.now();
			await fn();
			return Math.round(performance.now() - t0);
		};

		const coldOpenMs = await timeStep(async () => {
			await page.click('#open-ledger');
			await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'saved' && !document.getElementById('overview-loaded')?.hidden, undefined, { timeoutMs: 60000 });
		});

		// Dense fixtures span 2015..(2014+years); switch to Lifetime so Home and Activity render populated records.
		await page.click('#period-lifetime');
		await page.waitFor(() => document.getElementById('period-lifetime')?.getAttribute('aria-pressed') === 'true');

		const navActivityMs = await timeStep(async () => {
			await page.click('#nav-transactions');
			await page.waitFor(() => !document.getElementById('transactions')?.hidden && document.querySelectorAll('#transaction-rows tr').length > 0);
		});

		const searchActivityMs = await timeStep(async () => {
			await page.fill('#transaction-search', 'SHOP 1');
			await page.waitFor(() => (document.getElementById('filter-count')?.textContent || '').includes('across every date'));
		});
		await page.fill('#transaction-search', '');
		await page.waitFor(() => !(document.getElementById('filter-count')?.textContent || '').includes('across every date'));

		const groupByTypeMs = await timeStep(async () => {
			await page.selectOption('#activity-grouping', 'type');
			await page.waitFor(() => document.querySelectorAll('#transaction-rows tr.type-group').length > 0);
		});
		await page.selectOption('#activity-grouping', 'month');

		const navAccountsMs = await timeStep(async () => {
			await page.click('#nav-position');
			await page.waitFor(() => !document.getElementById('position')?.hidden && document.querySelectorAll('#position-accounts button').length > 0);
		});

		const navPlanningMs = await timeStep(async () => {
			await page.click('#nav-planning');
			await page.waitFor(() => !document.getElementById('planning')?.hidden);
		});

		const navInsightsMs = await timeStep(async () => {
			await page.evaluate(() => { location.hash = '#insights'; });
			await page.waitFor(() => !document.getElementById('insights')?.hidden);
		});

		const navQualityMs = await timeStep(async () => {
			await page.evaluate(() => { location.hash = '#quality'; });
			await page.waitFor(() => !document.getElementById('quality')?.hidden);
		});

		// Stage one correction and save through the full UI + Drive path.
		await page.click('#nav-transactions');
		await page.waitFor(() => document.querySelectorAll('#transaction-rows td:nth-child(2)').length > 0);
		await page.click('#transaction-rows td:nth-child(2)');
		await page.waitFor(() => !document.getElementById('activity-detail')?.hidden);
		const amountText = await page.evaluate(() => document.getElementById('detail-amount')?.textContent?.trim() || '');
		await page.selectOption('#correction-type', 'bank-correction');
		await page.fill('#amount', amountText.startsWith('-') ? '-9.99' : '9.99');
		await page.fill('#correction-rationale', 'INVENTED benchmark correction');
		await page.waitFor(() => !document.getElementById('stage-correction')?.disabled);
		await page.click('#stage-correction');
		await page.waitFor(() => !document.getElementById('save-ledger')?.disabled);

		const stageAndSaveMs = await timeStep(async () => {
			await page.click('#save-ledger');
			await page.waitFor(() => document.getElementById('draft-bar')?.hidden === true && document.querySelector('#data-mode')?.dataset.mode === 'saved', undefined, { timeoutMs: 60000 });
		});

		const metrics = await page.getMetrics();
		assert.deepEqual(page.pageErrors, [], `Unexpected page errors: ${page.pageErrors.join('; ')}`);
		assert.deepEqual(page.consoleErrors, [], `Unexpected console errors: ${page.consoleErrors.join('; ')}`);
		return {
			coldOpenMs,
			navActivityMs,
			searchActivityMs,
			groupByTypeMs,
			navAccountsMs,
			navPlanningMs,
			navInsightsMs,
			navQualityMs,
			stageAndSaveMs,
			heapUsedMB: metrics.JSHeapUsedSize ? +(metrics.JSHeapUsedSize / 1048576).toFixed(1) : null,
			domNodes: metrics.Nodes ?? null,
			layoutMs: metrics.LayoutDuration !== undefined ? Math.round(metrics.LayoutDuration * 1000) : null,
		};
	} finally {
		await page.close();
		await server.close();
	}
}

function printRow(row) {
	console.log(`\n=== ${row.years}y dense ledger (${row.activities} activities, ${row.events} events) ===`);
	console.log(`  Storage: full=${row.storage.fullSnapshotMiB} MiB (${Math.round(row.storage.fullLimitShare * 100)}% of 8 MiB), lean-gzip=${row.storage.leanStoredMB} MB (random-UUID est=${row.storage.leanRandomIdStoredMB} MB, ${Math.round(row.storage.leanRandomIdLimitShare * 100)}% of 5 MB)`);
	console.log(`  CPU ms:  validate=${row.cpuMs.validate} project=${row.cpuMs.project} readerInit=${row.cpuMs.viewReaderInit} viewAll=${row.cpuMs.viewAll} search=${row.cpuMs.viewSearch} periods13=${row.cpuMs.summarize13Periods} insights=${row.cpuMs.insights} quality=${row.cpuMs.dataQuality}`);
	if (row.drive.refused) {
		console.log(`  Drive:   refused (${row.drive.refused})`);
	} else {
		console.log(`  Drive:   open=${row.drive.open.seconds}s (${row.drive.open.requests} req, ${row.drive.open.downloadedKB} KB), save=${row.drive.save.seconds}s (${row.drive.save.requests} req)`);
	}
	if (row.browser && !row.browser.skipped) {
		const b = row.browser;
		console.log(`  Browser: coldOpen=${b.coldOpenMs}ms activity=${b.navActivityMs}ms search=${b.searchActivityMs}ms groupType=${b.groupByTypeMs}ms accounts=${b.navAccountsMs}ms planning=${b.navPlanningMs}ms insights=${b.navInsightsMs}ms quality=${b.navQualityMs}ms save=${b.stageAndSaveMs}ms`);
		console.log(`           heap=${b.heapUsedMB} MB domNodes=${b.domNodes} layout=${b.layoutMs}ms`);
	} else if (row.browser?.skipped) {
		console.log(`  Browser: skipped (${row.browser.skipped})`);
	}
}

if (args.fixture === 'realistic') {
	await runRealistic();
	process.exit(0);
}
assert.ok(args.fixture === undefined || args.fixture === 'dense', `Unknown fixture "${args.fixture}"`);

if (!jsonOnly) {
	console.log(`Finance Tracker scale benchmark (${format}, Drive=${latencyName}, Node=${process.version})`);
}
const results = [];
let browser = null;
if (!skipBrowser) {
	browser = await new CdpBrowser().launch();
}

try {
	for (const years of yearsList) {
		const { ledger } = denseLedgerFixture(years);
		const fullBytes = Buffer.byteLength(canonicalizeJcs(ledger));
		const leanRecordBytes = Buffer.byteLength(canonicalizeJcs(encodeLeanLedger(ledger)));
		let leanStoredBytes = null;
		let encodeLeanMs = null;
		let decodeLeanMs = null;
		try {
			const t0 = performance.now();
			const encoded = await encodeLeanSnapshot(ledger);
			encodeLeanMs = +(performance.now() - t0).toFixed(2);
			leanStoredBytes = encoded.bytes.length;
			const t1 = performance.now();
			await decodeLeanSnapshot(encoded.bytes);
			decodeLeanMs = +(performance.now() - t1).toFixed(2);
		} catch (error) {
			leanStoredBytes = error.code || error.message;
		}
		// Realistic UUID entropy estimate (random UUIDs do not share sequential prefixes).
		const randomLeanGzipBytes = gzipSync(Buffer.from(canonicalizeJcs(encodeLeanLedger(randomizeIds(ledger))))).length;

		const validate = timeMedian(() => validateLedger(ledger));
		const project = timeMedian(() => getEffectiveActivities(ledger));
		const viewInit = timeMedian(() => createWorkspaceViewReader(ledger));
		const reader = viewInit.result;
		const viewAll = timeMedian(() => reader.view({}));
		const viewSearch = timeMedian(() => reader.view({ query: 'SHOP 1' }));

		const endYear = 2014 + years;
		const scopes = [
			...Array.from({ length: 12 }, (_, m) => ({ start: `${endYear}-${String(m + 1).padStart(2, '0')}-01`, end: `${endYear}-${String(m + 1).padStart(2, '0')}-28`, currency: 'USD' })),
			{ start: `${endYear}-01-01`, end: `${endYear}-12-31`, currency: 'USD' },
		];
		const periods = timeMedian(() => summarizeLedgerPeriods(ledger, scopes));
		const today = `${endYear}-12-31`;
		const insights = timeMedian(() => buildInsights({ ledger, history: [], view: viewAll.result, reader, today }));
		const quality = timeMedian(() => buildDataQuality(ledger, { today }));

		const storageFits = format === 'lean-ledger-v1'
			? typeof leanStoredBytes === 'number' && leanStoredBytes <= LEAN_LEDGER_LIMITS.storedBytes
			: fullBytes <= FULL_SNAPSHOT_LIMITS.snapshotBytes;

		const drive = await measureDrive(ledger, years);
		const browserMetrics = browser && storageFits
			? await measureBrowser(browser, years, ledger)
			: browser ? { skipped: 'exceeds-format-limit' } : null;

		const row = {
			years,
			activities: ledger.activities.length,
			events: ledger.events.length,
			observations: ledger.observations.length,
			storage: {
				fullSnapshotMiB: +(fullBytes / (1024 * 1024)).toFixed(3),
				fullLimitShare: +(fullBytes / FULL_SNAPSHOT_LIMITS.snapshotBytes).toFixed(3),
				leanRecordMiB: +(leanRecordBytes / (1024 * 1024)).toFixed(3),
				leanStoredMB: typeof leanStoredBytes === 'number' ? +(leanStoredBytes / 1_000_000).toFixed(3) : leanStoredBytes,
				leanRandomIdStoredMB: +(randomLeanGzipBytes / 1_000_000).toFixed(3),
				leanLimitShare: typeof leanStoredBytes === 'number' ? +(leanStoredBytes / LEAN_LEDGER_LIMITS.storedBytes).toFixed(3) : null,
				leanRandomIdLimitShare: +(randomLeanGzipBytes / LEAN_LEDGER_LIMITS.storedBytes).toFixed(3),
			},
			cpuMs: {
				validate: validate.ms,
				project: project.ms,
				viewReaderInit: viewInit.ms,
				viewAll: viewAll.ms,
				viewSearch: viewSearch.ms,
				summarize13Periods: periods.ms,
				insights: insights.ms,
				dataQuality: quality.ms,
				encodeLean: encodeLeanMs,
				decodeLean: decodeLeanMs,
			},
			drive,
			browser: browserMetrics,
		};
		results.push(row);
		if (!jsonOnly) printRow(row);
		globalThis.gc?.();
	}
} finally {
	await browser?.close();
}

const payload = {
	timestamp: new Date().toISOString(),
	node: process.version,
	platform: process.platform,
	format,
	latency: latencyName,
	viewport: skipBrowser ? null : (mobile ? '390x844' : '1280x840'),
	results,
};

if (args.save) {
	writeFileSync(String(args.save), JSON.stringify(payload, null, 2) + '\n');
}

if (jsonOnly) {
	console.log(JSON.stringify(payload, null, 2));
} else {
	if (args.compare) {
		const base = JSON.parse(readFileSync(String(args.compare), 'utf8'));
		console.log(`\n=== Comparison vs ${args.compare} ===`);
		for (const row of results) {
			const prev = base.results?.find(item => item.years === row.years);
			if (!prev) continue;
			const fmtDelta = (label, cur, old, unit) => {
				if (typeof cur !== 'number' || typeof old !== 'number' || old === 0) return null;
				const pct = Math.round(((cur - old) / old) * 100);
				return `${label}: ${old}${unit} -> ${cur}${unit} (${pct >= 0 ? '+' : ''}${pct}%)`;
			};
			const parts = [
				fmtDelta('validate', row.cpuMs.validate, prev.cpuMs.validate, 'ms'),
				fmtDelta('project', row.cpuMs.project, prev.cpuMs.project, 'ms'),
				fmtDelta('coldOpen', row.browser?.coldOpenMs, prev.browser?.coldOpenMs, 'ms'),
				fmtDelta('activity', row.browser?.navActivityMs, prev.browser?.navActivityMs, 'ms'),
				fmtDelta('search', row.browser?.searchActivityMs, prev.browser?.searchActivityMs, 'ms'),
				fmtDelta('heap', row.browser?.heapUsedMB, prev.browser?.heapUsedMB, 'MB'),
			].filter(Boolean);
			console.log(`  ${row.years}y: ${parts.join(' | ')}`);
		}
	}
}

// Realistic five-year storage test. See docs/FIVE_YEAR_STORAGE_TEST.md.

async function measureSize(ledger) {
	const recordBytes = Buffer.byteLength(canonicalizeJcs(encodeLeanLedger(ledger)));
	try {
		return { recordBytes, storedBytes: (await encodeLeanSnapshot(ledger)).bytes.length, refused: null };
	} catch (error) {
		return { recordBytes, storedBytes: null, refused: error.code || error.message };
	}
}

// Builds the fixture once, keeping month-end sizes, the ledger at `years`, and,
// with `findLimit`, year-end sizes until the stored-size or record refusal.
async function buildRealistic({ years, transactionsPerYear, seed, findLimit }) {
	const monthStored = [], yearSizes = [];
	let measured = null, refusal = null;
	const stop = new Error('fixture-limit-reached');
	const t0 = performance.now();
	try {
		await fiveYearHistoryFixture({
			years: findLimit ? FIND_LIMIT_MAX_YEARS : years, transactionsPerYear, seed,
			onMonthEnd: async (ledger, { index }) => {
				const monthsDone = index + 1;
				if (monthsDone <= years * 12) {
					const size = await measureSize(ledger);
					monthStored.push(size.storedBytes);
					if (monthsDone === years * 12) measured = { ledger, ...size, transactions: getEffectiveActivities(ledger).length };
				}
				if (findLimit && monthsDone % 12 === 0) {
					const size = monthsDone <= years * 12 && monthsDone === years * 12 ? measured : await measureSize(ledger);
					yearSizes.push({ year: monthsDone / 12, recordBytes: size.recordBytes, storedBytes: size.storedBytes, refused: size.refused });
					if (!jsonOnly) console.log(`  year ${monthsDone / 12}: stored ${size.storedBytes ?? size.refused}, records ${size.recordBytes} (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
					if (size.refused || size.recordBytes > LEAN_LEDGER_LIMITS.recordBytes) { refusal = size.refused || 'byte-limit'; throw stop; }
				}
			},
		});
	} catch (error) {
		if (error !== stop) throw error;
	}
	return { monthStored, yearSizes, measured, refusal, buildSeconds: +((performance.now() - t0) / 1000).toFixed(1) };
}

// Every save keeps a compressed copy of the whole ledger. A save is charged the
// stored size at the end of its month, which slightly overstates mid-month saves.
function driveSpace(monthStored, savesPerYear) {
	let total = 0, saves = 0, triggerYear = null;
	monthStored.forEach((stored, month) => {
		const due = Math.round(savesPerYear * (month + 1) / 12) - saves;
		total += due * stored;
		saves += due;
		if (triggerYear === null && total > DRIVE_REVIEW_TRIGGER_BYTES) triggerYear = Math.floor(month / 12) + 1;
	});
	return { totalBytes: total, saves, triggerYear };
}

async function runRealistic() {
	const years = Number(args.years ?? FIVE_YEAR_FIXTURE_DEFAULTS.years);
	const transactionsPerYear = Number(args['transactions-per-year'] ?? OWNER_TRANSACTIONS_PER_YEAR);
	const seed = Number(args.seed ?? FIVE_YEAR_FIXTURE_DEFAULTS.seed);
	const savesPerYear = Number(args['saves-per-year'] ?? SAVES_PER_YEAR);
	const findLimit = Boolean(args['find-limit']);
	assert.ok(Number.isInteger(years) && years >= 1 && Number.isInteger(transactionsPerYear) && Number.isInteger(seed) && savesPerYear > 0, 'Invalid realistic fixture options');
	assert.equal(format, 'lean-ledger-v1', 'The realistic fixture measures lean ledger v1');
	if (!jsonOnly) console.log(`Finance Tracker realistic storage test (lean-ledger-v1, ${years} years, ${transactionsPerYear}/year, seed ${seed}, Node=${process.version})`);

	if (!jsonOnly) console.log('Building the owner-volume history...');
	const base = await buildRealistic({ years, transactionsPerYear, seed, findLimit });
	assert.ok(base.measured, 'The fixture stopped before the measured year');
	if (!jsonOnly) console.log(`Building the ${transactionsPerYear * 2}/year history...`);
	const double = await buildRealistic({ years, transactionsPerYear: transactionsPerYear * 2, seed, findLimit: false });

	const share = size => ({
		storedBytes: size.storedBytes,
		storedShare: size.storedBytes === null ? null : +(size.storedBytes / LEAN_LEDGER_LIMITS.storedBytes).toFixed(3),
		recordBytes: size.recordBytes,
		recordShare: +(size.recordBytes / LEAN_LEDGER_LIMITS.recordBytes).toFixed(3),
		refused: size.refused,
	});
	const passes = size => size.storedBytes !== null && size.storedBytes / LEAN_LEDGER_LIMITS.storedBytes <= PASS_SHARE && size.recordBytes / LEAN_LEDGER_LIMITS.recordBytes <= PASS_SHARE;
	const atYears = { transactions: base.measured.transactions, ...share(base.measured), pass: passes(base.measured) };
	const atDouble = { transactions: double.measured.transactions, ...share(double.measured), pass: passes(double.measured) };
	let limit = null;
	if (findLimit) {
		const fits = base.yearSizes.filter(row => !row.refused && row.recordBytes <= LEAN_LEDGER_LIMITS.recordBytes);
		const supportedYears = fits.at(-1)?.year ?? 0;
		limit = { supportedYears, refusal: base.refusal, reachedCap: !base.refusal, pass: supportedYears >= MIN_YEARS_SUPPORTED, years: base.yearSizes };
	}
	const drive = driveSpace(base.monthStored, savesPerYear);
	// Each collection gzipped alone. The parts sum to slightly more than the whole snapshot.
	const breakdown = args.breakdown ? Object.fromEntries(Object.entries(encodeLeanLedger(base.measured.ledger))
		.filter(([, value]) => Array.isArray(value))
		.map(([key, value]) => [key, { records: value.length, gzipBytes: gzipSync(Buffer.from(canonicalizeJcs(value))).length }])) : null;
	const open = await measureDrive(base.measured.ledger, years);
	const modelledOpen = open.refused ? { refused: open.refused } : { ...open.open, saveSeconds: open.save.seconds, pass: open.open.seconds <= PHONE_OPEN_REVIEW_SECONDS };

	if (typeof args['backup-out'] === 'string') {
		mkdirSync(args['backup-out'], { recursive: true });
		const file = join(args['backup-out'], `invented-${years}-year-lean-backup.json`);
		writeFileSync(file, await encodeFullSnapshotBackup(base.measured.ledger, { format: 'lean-ledger-v1', cryptoImpl: webcrypto, password: 'Invented five-year backup' }));
		if (!jsonOnly) console.log(`Encrypted backup written to ${file} (password "Invented five-year backup")`);
	}

	const payload = {
		timestamp: new Date().toISOString(), node: process.version, platform: process.platform, fixture: 'realistic',
		options: { years, transactionsPerYear, seed, savesPerYear, latency: latencyName },
		passLines: { PASS_SHARE, MIN_YEARS_SUPPORTED, SAVES_PER_YEAR, OWNER_TRANSACTIONS_PER_YEAR, DRIVE_REVIEW_TRIGGER_BYTES, PHONE_OPEN_REVIEW_SECONDS, limits: LEAN_LEDGER_LIMITS },
		atYears, atDoubleVolume: atDouble, limit, breakdown, drive: { ...drive, savesPerYear, years }, modelledOpen,
		buildSeconds: { base: base.buildSeconds, double: double.buildSeconds },
	};
	if (args.save) writeFileSync(String(args.save), JSON.stringify(payload, null, 2) + '\n');
	if (jsonOnly) { console.log(JSON.stringify(payload, null, 2)); return; }
	const pct = value => value === null ? 'refused' : `${(value * 100).toFixed(1)}%`;
	const verdict = ok => ok ? 'pass' : 'FAIL';
	console.log(`\n=== Realistic history, ${years} years ===`);
	console.log(`  ${transactionsPerYear}/year: ${atYears.transactions} transactions, stored ${atYears.storedBytes} bytes (${pct(atYears.storedShare)} of 5,000,000), records ${atYears.recordBytes} bytes (${pct(atYears.recordShare)} of 32 MiB): ${verdict(atYears.pass)} at ${PASS_SHARE * 100}%`);
	console.log(`  ${transactionsPerYear * 2}/year: ${atDouble.transactions} transactions, stored ${atDouble.storedBytes ?? atDouble.refused} bytes (${pct(atDouble.storedShare)}), records ${atDouble.recordBytes} bytes (${pct(atDouble.recordShare)}): ${verdict(atDouble.pass)} at ${PASS_SHARE * 100}%`);
	if (limit) console.log(`  Supported years: ${limit.supportedYears}${limit.reachedCap ? ` (cap ${FIND_LIMIT_MAX_YEARS})` : ` (refused in year ${limit.supportedYears + 1}: ${limit.refusal})`}: ${verdict(limit.pass)} at ${MIN_YEARS_SUPPORTED}`);
	console.log(`  Drive space after ${years} years at ${savesPerYear} saves/year: ${(drive.totalBytes / 1e6).toFixed(1)} MB in ${drive.saves} saves; passes ${DRIVE_REVIEW_TRIGGER_BYTES / 1e9} GB in year ${drive.triggerYear ?? 'none'} (review trigger, not a failure)`);
	if (breakdown) for (const [key, part] of Object.entries(breakdown)) console.log(`  ${key}: ${part.records} records, ${part.gzipBytes} gzip bytes alone`);
	if (modelledOpen.refused) console.log(`  Modelled phone open: refused (${modelledOpen.refused})`);
	else console.log(`  Modelled phone open (${latencyName} profile, not a device timing): ${modelledOpen.seconds} s, ${modelledOpen.requests} requests, ${modelledOpen.downloadedKB} KB; save ${modelledOpen.saveSeconds} s: ${verdict(modelledOpen.pass)} at ${PHONE_OPEN_REVIEW_SECONDS} s`);
}
