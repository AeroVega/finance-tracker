// Real-browser end-to-end journey verification against the local simulated Drive.
// Invented data only. Requires a local Chromium, Chrome, or Edge binary.
// Usage:
//   node scripts/verify-journeys.mjs [--journey=<name>] [--format=lean-ledger-v1|full-snapshot-v1] [--mobile] [--headed]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpBrowser } from './lib/cdp-browser.mjs';
import { startSandboxServer } from './lib/sandbox-server.mjs';
import { createLedger } from '../js/canonical-import.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const args = Object.fromEntries(
	process.argv.slice(2)
		.map(arg => arg.replace(/^--/, '').split('='))
		.map(([k, v]) => [k, v ?? true])
);

const format = typeof args.format === 'string' ? args.format : 'lean-ledger-v1';
const mobile = Boolean(args.mobile);
const headless = !args.headed;
const requestedJourney = typeof args.journey === 'string' ? args.journey : null;

const viewport = mobile ? { width: 390, height: 844, hasTouch: true } : { width: 1280, height: 840, hasTouch: false };

async function openMoreSection(page, drawerLinkSelector, detailsSelector = null) {
	await page.click('#nav-storage');
	await page.waitFor(() => {
		const drawer = document.getElementById('more-drawer');
		return drawer?.open === true && (!drawer.getAnimations || drawer.getAnimations().length === 0);
	});
	await page.click(drawerLinkSelector);
	await page.waitFor(() => !document.getElementById('more-drawer')?.open && !document.body.dataset.drawer);
	if (detailsSelector) {
		await page.waitFor(sel => {
			const el = document.querySelector(sel);
			return Boolean(el?.open && (!el.getAnimations || el.getAnimations().length === 0));
		}, detailsSelector);
	}
}

async function releaseCurrentFolder(page) {
	await openMoreSection(page, '#drawer-workspace');
	await page.waitFor(() => !document.getElementById('release-ledger')?.disabled);
	await page.click('#release-ledger');
	await page.waitFor(() => document.body.dataset.start === 'true');
	await page.click('#nav-overview');
	await page.waitFor(() => !document.getElementById('overview')?.hidden && !document.getElementById('welcome-panel')?.hidden);
}

async function openSeededFolder(page, server) {
	await page.goto(server.subpathUrl);
	await page.waitFor(() => !document.getElementById('open-ledger')?.disabled);
	await page.click('#open-ledger');
	await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'saved' && !document.getElementById('overview-loaded')?.hidden);
}

const journeys = {
	async 'create-save-reopen'(browser) {
		const server = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'none', autoConfirm: true });
		const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await page.route(/^https:\/\/.*/, route => route.abort());
			await page.goto(server.subpathUrl);
			await page.waitFor(() => !document.getElementById('create-ledger')?.disabled);
			await page.click('#create-ledger');
			await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'saved' && !document.getElementById('overview-loaded')?.hidden);

			// Show January 2025 so recent activities list the seeded year's records.
			await page.evaluate(() => {
				const select = document.getElementById('month-filter');
				if (![...select.options].some(option => option.value === '2025-01')) select.add(new Option('January 2025', '2025-01'));
				select.value = '2025-01';
				select.dispatchEvent(new Event('change'));
			});
			await page.waitFor(() => document.querySelectorAll('#recent-activities button').length > 0);
			await page.click('#recent-activities button');
			await page.waitFor(() => !document.getElementById('activity-detail')?.hidden);

			const amountText = await page.evaluate(() => document.getElementById('detail-amount')?.textContent?.trim() || '');
			await page.selectOption('#correction-type', 'classification');
			await page.selectOption('#classification', amountText.startsWith('-') ? 'spending' : 'income');
			await page.fill('#correction-rationale', 'INVENTED journey classification');
			await page.click('#stage-correction');
			await page.waitFor(() => !document.getElementById('draft-bar')?.hidden && !document.getElementById('save-ledger')?.disabled);
			await page.click('#save-ledger');
			await page.waitFor(() => document.getElementById('draft-bar')?.hidden === true && document.querySelector('#data-mode')?.dataset.mode === 'saved');

			await releaseCurrentFolder(page);
			await page.waitFor(() => !document.getElementById('open-ledger')?.disabled);
			await page.click('#open-ledger');
			await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'saved' && !document.getElementById('overview-loaded')?.hidden);

			await page.evaluate(() => {
				const select = document.getElementById('month-filter');
				if (![...select.options].some(option => option.value === '2025-01')) select.add(new Option('January 2025', '2025-01'));
				select.value = '2025-01';
				select.dispatchEvent(new Event('change'));
			});
			await page.click('#recent-activities button');
			await page.waitFor(() => !document.getElementById('activity-detail')?.hidden);
			const history = await page.evaluate(() => document.getElementById('detail-history')?.textContent || '');
			assert(history.includes('INVENTED journey classification'), 'Expected saved correction rationale after reopen');
			assert.deepEqual(page.pageErrors, []);
			assert.deepEqual(page.consoleErrors, []);
		} finally {
			await page.close();
			await server.close();
		}
	},

	async 'csv-import-and-review'(browser) {
		const server = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'synthetic', autoConfirm: true });
		const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await page.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(page, server);

			await page.evaluate(() => { location.hash = '#import'; });
			await page.waitFor(() => !document.getElementById('import')?.hidden && Boolean(document.getElementById('provider-import-file')));
			await page.setInputFiles('#provider-import-file', resolve(REPO_ROOT, 'fixtures/sofi.csv'));
			await page.waitFor(() => !document.querySelector('.provider-import-panel .primary-button')?.disabled);
			await page.click('.provider-import-panel .primary-button');
			await page.waitFor(() => !document.getElementById('draft-bar')?.hidden && !document.getElementById('save-ledger')?.disabled);

			await page.click('#nav-transactions');
			await page.waitFor(() => !document.getElementById('transactions')?.hidden);
			await page.fill('#transaction-search', 'EXAMPLE GROCERY PURCHASE');
			await page.waitFor(() => (document.getElementById('transaction-rows')?.textContent || '').includes('EXAMPLE GROCERY PURCHASE'));

			await page.click('#save-ledger');
			await page.waitFor(() => document.getElementById('draft-bar')?.hidden === true);
			await releaseCurrentFolder(page);
			await openSeededFolder(page, server);
			await page.click('#nav-transactions');
			await page.fill('#transaction-search', 'EXAMPLE GROCERY PURCHASE');
			await page.waitFor(() => (document.getElementById('transaction-rows')?.textContent || '').includes('EXAMPLE GROCERY PURCHASE'));
			assert.deepEqual(page.pageErrors, []);
			assert.deepEqual(page.consoleErrors, []);
		} finally {
			await page.close();
			await server.close();
		}
	},

	async 'activity-grouping-and-filters'(browser) {
		const server = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'synthetic', autoConfirm: true });
		const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await page.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(page, server);
			await page.evaluate(() => {
				const select = document.getElementById('month-filter');
				if (![...select.options].some(option => option.value === '2025-01')) select.add(new Option('January 2025', '2025-01'));
				select.value = '2025-01';
				select.dispatchEvent(new Event('change'));
			});
			await page.click('#nav-transactions');
			await page.waitFor(() => document.querySelectorAll('#transaction-rows tr.month-group').length > 0);
			await page.selectOption('#activity-grouping', 'type');
			await page.waitFor(() => document.querySelectorAll('#transaction-rows tr.type-group').length > 0);
			await page.selectOption('#activity-grouping', 'month');
			await page.waitFor(() => document.querySelectorAll('#transaction-rows tr.month-group').length > 0);

			await page.fill('#transaction-search', 'PAYROLL');
			await page.waitFor(() => (document.getElementById('filter-count')?.textContent || '').includes('matching activities'));
			const rowText = await page.evaluate(() => document.getElementById('transaction-rows')?.textContent || '');
			assert(rowText.includes('PAYROLL'), 'Expected search results to include PAYROLL');
			assert.deepEqual(page.pageErrors, []);
			assert.deepEqual(page.consoleErrors, []);
		} finally {
			await page.close();
			await server.close();
		}
	},

	async 'accounts-and-planning'(browser) {
		const server = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'position', autoConfirm: true });
		const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await page.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(page, server);

			await page.click('#nav-position');
			await page.waitFor(() => document.querySelectorAll('#position-accounts button').length > 0);
			await page.click('#position-accounts button', { text: 'Invented checking' });
			await page.waitFor(() => (document.getElementById('account-title')?.textContent || '').includes('Invented checking'));

			await page.click('#nav-planning');
			await page.waitFor(() => !document.getElementById('planning')?.hidden && (document.getElementById('planning-root')?.textContent || '').length > 0);

			await page.evaluate(() => { location.hash = '#insights'; });
			await page.waitFor(() => !document.getElementById('insights')?.hidden);
			await page.evaluate(() => { location.hash = '#quality'; });
			await page.waitFor(() => !document.getElementById('quality')?.hidden && (document.getElementById('quality-list')?.textContent || '').length > 0);
			assert.deepEqual(page.pageErrors, []);
			assert.deepEqual(page.consoleErrors, []);
		} finally {
			await page.close();
			await server.close();
		}
	},

	async 'backup-and-restore'(browser) {
		const server = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'synthetic', autoConfirm: true });
		const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await page.setDownloadPath();
			await page.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(page, server);

			await openMoreSection(page, '#drawer-backup', '#backup-tools');
			await page.click('#backup-encrypt');
			await page.fill('#backup-password', 'invented-passphrase-123');
			await page.fill('#backup-password-confirm', 'invented-passphrase-123');
			const dlPromise = page.waitForDownload();
			await page.click('#export-backup');
			const dl = await dlPromise;
			const backupBytes = readFileSync(dl.filePath);
			assert(backupBytes.length > 0, 'Expected non-empty encrypted backup file');

			await releaseCurrentFolder(page);
			await page.click('#restore-tools > summary');
			await page.waitFor(() => {
				const el = document.getElementById('restore-tools');
				return Boolean(el?.open && (!el.getAnimations || el.getAnimations().length === 0));
			});
			await page.setInputFiles('#backup-file', { name: 'invented-backup.json', mimeType: 'application/json', buffer: backupBytes });
			await page.fill('#restore-password', 'wrong-pass');
			await page.waitFor(() => !document.getElementById('stage-backup')?.disabled);
			await page.click('#stage-backup');
			await page.waitFor(() => document.getElementById('action-status')?.dataset.kind === 'error');
			assert.equal(await page.evaluate(() => document.querySelector('#data-mode')?.dataset.mode), 'empty');

			await page.setInputFiles('#backup-file', { name: 'invented-backup.json', mimeType: 'application/json', buffer: backupBytes });
			await page.fill('#restore-password', 'invented-passphrase-123');
			await page.waitFor(() => !document.getElementById('stage-backup')?.disabled);
			await page.click('#stage-backup');
			await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'preview');
			await openMoreSection(page, '#drawer-workspace');
			await page.waitFor(() => !document.getElementById('restore-backup')?.disabled);
			await page.click('#restore-backup');
			await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'saved');

			const status = await (await fetch(`${server.rootUrl}__sim__/status`)).json();
			assert.equal(status.folders.length, 2, 'Restore must write to a new empty folder without overwriting the source');
			assert.deepEqual(page.pageErrors, []);
			assert.deepEqual(page.consoleErrors, []);
		} finally {
			await page.close();
			await server.close();
		}
	},

	async 'fault-recovery'(browser) {
		const server = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'synthetic', autoConfirm: true });
		const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await page.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(page, server);
			await page.evaluate(() => {
				const select = document.getElementById('month-filter');
				if (![...select.options].some(option => option.value === '2025-01')) select.add(new Option('January 2025', '2025-01'));
				select.value = '2025-01';
				select.dispatchEvent(new Event('change'));
			});
			await page.waitFor(() => document.querySelectorAll('#recent-activities button').length > 0);
			await page.click('#recent-activities button');
			const amountText = await page.evaluate(() => document.getElementById('detail-amount')?.textContent?.trim() || '');
			await page.selectOption('#correction-type', 'classification');
			await page.selectOption('#classification', amountText.startsWith('-') ? 'spending' : 'income');
			await page.fill('#correction-rationale', 'INVENTED fault recovery test');
			await page.click('#stage-correction');
			await page.waitFor(() => !document.getElementById('save-ledger')?.disabled);

			const manifestKind = format === 'lean-ledger-v1'
				? 'finance-tracker-lean-ledger-manifest'
				: 'finance-tracker-full-snapshot-manifest';
			await fetch(`${server.rootUrl}__sim__/fault`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'revokeOnThrow', value: true }),
			});
			await fetch(`${server.rootUrl}__sim__/fault`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ category: 'update', kind: manifestKind, after: true, effect: 'lost-response' }),
			});
			await page.click('#save-ledger');
			await page.waitFor(() => document.getElementById('draft-bar')?.dataset.state === 'unverified');

			await fetch(`${server.rootUrl}__sim__/fault`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'revoke', value: false }),
			});
			await openMoreSection(page, '#drawer-recovery', '#recovery-tools');
			await page.waitFor(() => !document.getElementById('verify-save-outcome')?.disabled);
			await page.click('#verify-save-outcome');
			await page.waitFor(() => document.getElementById('draft-bar')?.hidden === true && document.querySelector('#data-mode')?.dataset.mode === 'saved');
			assert.deepEqual(page.pageErrors, []);
		} finally {
			await page.close();
			await server.close();
		}
	},

	async 'empty-and-partial-states'(browser) {
		const emptyServer = await startSandboxServer({ port: 0, driveSim: true, format, seedLedger: createLedger({ syntheticOnly: true }), autoConfirm: true });
		const emptyPage = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await emptyPage.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(emptyPage, emptyServer);
			const netWorthEmpty = await emptyPage.evaluate(() => document.getElementById('home-net-worth-body')?.textContent || '');
			assert(netWorthEmpty.includes('No accounts yet. Net worth is unavailable, not $0.'), netWorthEmpty);
			assert.equal(await emptyPage.evaluate(() => document.getElementById('home-quality-link-text')?.textContent?.trim()), 'Data quality: no accounts yet');

			await emptyPage.click('#nav-transactions');
			await emptyPage.waitFor(() => !document.getElementById('transactions')?.hidden && !document.getElementById('empty-state')?.hidden);

			await emptyPage.click('#nav-planning');
			await emptyPage.waitFor(() => !document.getElementById('planning')?.hidden);
			const emptyProjection = await emptyPage.evaluate(() => document.getElementById('projection-body')?.textContent || '');
			assert(emptyProjection.includes('Add a checking or savings account to project a cash balance.'), emptyProjection);

			await emptyPage.evaluate(() => { location.hash = '#insights'; });
			await emptyPage.waitFor(() => !document.getElementById('insights')?.hidden);
			const emptyInsights = await emptyPage.evaluate(() => document.getElementById('insights-withheld')?.textContent || '');
			assert(emptyInsights.includes('Insights need an account with imported transactions.'), emptyInsights);

			await emptyPage.evaluate(() => { location.hash = '#quality'; });
			await emptyPage.waitFor(() => !document.getElementById('quality')?.hidden);
			const emptyQuality = await emptyPage.evaluate(() => document.getElementById('quality-meta')?.textContent || '');
			assert(emptyQuality.includes('No accounts yet, so nothing is checked.'), emptyQuality);
			assert.deepEqual(emptyPage.pageErrors, []);
			assert.deepEqual(emptyPage.consoleErrors, []);
		} finally {
			await emptyPage.close();
			await emptyServer.close();
		}

		const partialServer = await startSandboxServer({ port: 0, driveSim: true, format, seed: 'synthetic', autoConfirm: true });
		const partialPage = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.hasTouch });
		try {
			await partialPage.route(/^https:\/\/.*/, route => route.abort());
			await openSeededFolder(partialPage, partialServer);
			const netWorthPartial = await partialPage.evaluate(() => document.getElementById('home-net-worth-body')?.textContent || '');
			assert(netWorthPartial.includes('Unavailable: no account has a dated balance yet. A missing balance is not $0.'), netWorthPartial);

			await partialPage.click('#nav-planning');
			await partialPage.waitFor(() => !document.getElementById('planning')?.hidden && document.querySelectorAll('#projection-body .gap-list button').length > 0);
			const projectionHtml = await partialPage.evaluate(() => document.getElementById('projection-body')?.innerHTML || '');
			assert(!projectionHtml.includes('projection-table'), 'Unchecked months must block the projection table');

			await partialPage.evaluate(() => { location.hash = '#quality'; });
			await partialPage.waitFor(() => !document.getElementById('quality')?.hidden && document.querySelectorAll('#quality-list [data-kind="balance"]').length > 0);
			assert.deepEqual(partialPage.pageErrors, []);
			assert.deepEqual(partialPage.consoleErrors, []);
		} finally {
			await partialPage.close();
			await partialServer.close();
		}
	},
};

if (args.help) {
	console.log(`Usage: node scripts/verify-journeys.mjs [--journey=<name>] [--format=lean-ledger-v1|full-snapshot-v1] [--mobile] [--headed]
Journeys: ${Object.keys(journeys).join(', ')}`);
	process.exit(0);
}

const selected = requestedJourney ? [[requestedJourney, journeys[requestedJourney]]] : Object.entries(journeys);
if (requestedJourney && !journeys[requestedJourney]) {
	console.error(`Unknown journey "${requestedJourney}". Available: ${Object.keys(journeys).join(', ')}`);
	process.exit(1);
}

const browser = await new CdpBrowser({ headless }).launch();
try {
	for (const [name, run] of selected) {
		const start = performance.now();
		await run(browser);
		const ms = Math.round(performance.now() - start);
		console.log(`PASS journey:${name} (${format}, ${viewport.width}x${viewport.height}) in ${ms}ms`);
	}
} finally {
	await browser.close();
}
