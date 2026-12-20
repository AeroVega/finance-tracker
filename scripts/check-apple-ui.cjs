// Optional browser acceptance check. Requires a local Chromium/Chrome/Edge binary;
// starts a local static server automatically unless FINANCE_UI_URL is provided.
// External HTTPS requests are blocked; all financial records are invented.
const assert = require('node:assert/strict');
const { join } = require('node:path');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const openMore = async page => {
	await page.click('#nav-storage');
	await page.waitFor(() => {
		const drawer = document.getElementById('more-drawer');
		return drawer?.open === true && (!drawer.getAnimations || drawer.getAnimations().length === 0);
	});
	await page.click('#drawer-workspace');
	await page.waitFor(() => !document.getElementById('more-drawer').open && !document.body.dataset.drawer);
	await wait(120);
};

// Google is blocked here, so open invented records the one way that needs no Drive:
// a local synthetic backup checked and opened as a preview from the start screen.
const openInventedBackup = async (page, kind) => {
	const bytes = await page.evaluate(async kind => {
		const { encodeFullSnapshotBackup } = await import('./js/full-snapshot-backup.mjs');
		const recipe = kind === 'position'
			? await (await import('./js/synthetic-financial-position.mjs')).createSyntheticFinancialPosition()
			: await (await import('./js/synthetic-financial-year.mjs')).createSyntheticFinancialYear();
		return Array.from(await encodeFullSnapshotBackup(recipe.ledger));
	}, kind);
	const isOpen = await page.evaluate(() => Boolean(document.getElementById('restore-tools')?.open));
	if (!isOpen) await page.click('#restore-tools > summary');
	await page.setInputFiles('#backup-file', {
		name: 'invented-backup.json',
		mimeType: 'application/json',
		buffer: Buffer.from(bytes),
	});
	try {
		await page.waitFor(() => !document.getElementById('stage-backup')?.disabled, undefined, { timeoutMs: 5000 });
	} catch (error) {
		const diag = await page.evaluate(() => ({
			open: document.getElementById('restore-tools')?.open,
			files: document.getElementById('backup-file')?.files?.length,
			disabled: document.getElementById('stage-backup')?.disabled,
			status: document.getElementById('save-state')?.textContent,
			conn: document.getElementById('connection-status')?.textContent,
		}));
		throw new Error(`${error.message} (stage-backup diag: ${JSON.stringify(diag)})`);
	}
	await page.click('#stage-backup');
	try {
		await page.waitFor(() => document.querySelector('#data-mode')?.dataset.mode === 'preview', undefined, { timeoutMs: 8000 });
	} catch (error) {
		const diag = await page.evaluate(() => ({
			mode: document.querySelector('#data-mode')?.dataset.mode,
			actionStatus: document.getElementById('action-status')?.textContent,
			saveState: document.getElementById('save-state')?.textContent,
			disabled: document.getElementById('stage-backup')?.disabled,
			files: document.getElementById('backup-file')?.files?.length,
		}));
		throw new Error(`${error.message} (preview diag: ${JSON.stringify(diag)})`);
	}
	// A ledger opens on the current month; show the invented month that has records, as the period bar would.
	await page.evaluate(() => {
		const select = document.getElementById('month-filter');
		if (![...select.options].some(option => option.value === '2025-01')) {
			select.add(new Option('January 2025', '2025-01'));
		}
		select.value = '2025-01';
		select.dispatchEvent(new Event('change'));
	});
};

const isVisible = (page, selector) => page.evaluate(sel => {
	const el = document.querySelector(sel);
	if (!el || el.hidden || el.closest('[hidden]')) return false;
	const style = getComputedStyle(el);
	if (style.display === 'none' || style.visibility === 'hidden') return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}, selector);

const innerText = (page, selector) => page.evaluate(sel => {
	const el = document.querySelector(sel);
	return el ? (el.innerText ?? el.textContent ?? '') : '';
}, selector);

const inputValue = (page, selector) => page.evaluate(sel => document.querySelector(sel)?.value ?? '', selector);

(async () => {
	const [{ CdpBrowser }, { startSandboxServer }] = await Promise.all([
		import('./lib/cdp-browser.mjs'),
		import('./lib/sandbox-server.mjs'),
	]);

	let server = null;
	let base = process.env.FINANCE_UI_URL;
	if (!base) {
		server = await startSandboxServer({ port: 0 });
		base = server.subpathUrl;
	}

	const browser = await new CdpBrowser().launch();
	try {
		const viewports = [
			[320, 568, false, false],
			[390, 844, false, true],
			[740, 390, false, true],
			[844, 390, false, true],
			[820, 1180, false, true],
			[1024, 768, false, true],
			[1440, 900, false, false],
			[320, 700, true, false],
			// Open: with real insets this window hides the row center behind sticky chrome (row 156px, 116px visible).
			[568, 320, true, false],
		];

		for (const [width, height, large, safe] of viewports) {
			const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000 });
			await page.route(/^https:\/\/.*/, route => route.abort());
			await page.goto(base);
			await page.waitFor(() => Boolean(document.querySelector('#connection-status .app-diagnostics') || !document.getElementById('create-ledger')?.disabled), undefined, { timeoutMs: 3000 }).catch(() => {});
			if (large) await page.addStyleTag({ content: 'html {font-size:200%}' });
			if (safe) await page.addStyleTag({ content: ':root:has(.canonical-workspace) {--safe-top:24px;--safe-right:24px;--safe-bottom:34px;--safe-left:24px}' });

			if (width === 390 && !large) {
				await page.click('#nav-storage');
				await page.waitFor(() => document.getElementById('more-drawer')?.open);
				const activeId = await page.evaluate(() => document.activeElement?.id);
				assert.equal(activeId, 'drawer-recovery', 'start-screen More drawer must focus its visible recovery row');
				await page.press('#more-drawer', 'Escape');
				await page.waitFor(() => !document.getElementById('more-drawer')?.open);
			}

			await openInventedBackup(page, 'position');
			assert.equal(await page.evaluate(() => location.hash), '#overview');

			if (width === 390) {
				await page.click('#recent-activities button');
				const title = await innerText(page, '#detail-title');
				await page.fill('#correction-rationale', 'INVENTED preserve this unfinished edit');
				await page.click('#nav-overview');
				await page.click('#recent-activities button');
				assert.equal(await inputValue(page, '#correction-rationale'), 'INVENTED preserve this unfinished edit');
				await page.click('#nav-overview');
				page.dialogHandler = () => {
					page.dialogHandler = null;
					return false;
				};
				await page.click('#recent-activities button', { index: 1 });
				assert.equal(await page.evaluate(() => document.querySelector('#detail-title')?.textContent), title);
				await page.click('#recent-activities button');
				await page.fill('#correction-rationale', '');
				await page.click('#close-detail');
				const homeScroll = await page.evaluate(() => { scrollTo(0, 400); return scrollY; });
				await page.click('#nav-transactions');
				const activityScroll = await page.evaluate(() => { scrollTo(0, 300); return scrollY; });
				await page.click('#nav-overview');
				assert.equal(await page.evaluate(() => scrollY), homeScroll);
				await page.click('#nav-overview');
				assert.equal(await page.evaluate(() => scrollY), 0);
				await page.goBack();
				assert.equal(await page.evaluate(() => scrollY), activityScroll);
				await page.goForward();
				assert.equal(await page.evaluate(() => scrollY), 0);
			}

			await page.click('#recent-activities button');
			await page.click('#close-detail');
			assert.equal(await page.evaluate(() => location.hash), '#overview');

			await page.press('#workspace-scope > summary', 'Enter');
			assert.equal(await isVisible(page, '#account-filter'), true);
			await page.selectOption('#account-filter', { label: 'Invented checking' });
			assert((await innerText(page, '#scope-period-title')).includes('Invented checking'));
			await page.press('#workspace-scope > summary', 'Enter');

			await page.click('#nav-position');
			await page.click('#position-accounts button', { text: 'Invented checking' });
			if (!await page.evaluate(() => document.getElementById('balance-editor').open)) {
				await page.click('#balance-editor > summary');
			}
			await page.fill('#balance-source', 'Invented unfinished balance evidence');
			await page.click('#nav-overview');
			await page.click('#nav-position');
			assert.equal(await inputValue(page, '#balance-source'), 'Invented unfinished balance evidence');

			// Activity chrome must not cover or overlap itself, at the top of the page and scrolled.
			await page.click('#nav-transactions');
			await page.click('#period-range');
			await page.waitFor(() => !document.getElementById('period-range-form').hidden);
			for (const offset of [0, 240]) {
				await page.evaluate(y => { scrollTo(0, y); }, offset);
				await wait(80);
				const chrome = await page.evaluate(() => {
					const box = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
					const strip = getComputedStyle(document.body, '::before');
					const scope = document.querySelector('#workspace-scope > summary').getBoundingClientRect();
					const point = { x: scope.left + scope.width / 2, y: scope.top + scope.height / 2 };
					const hit = document.elementFromPoint(point.x, point.y);
					return {
						stripPosition: strip.position,
						stripHeight: parseFloat(strip.height),
						scopeVisible: scope.bottom > 0 && scope.top < innerHeight,
						scopeCovered: Boolean(hit) && !hit.closest('#workspace-scope, .sidebar') ? `${hit.tagName}#${hit.id}.${hit.className}` : '',
						start: box('#range-start'), end: box('#range-end'), apply: box('#range-apply'),
					};
				});
				const where = `${width}x${height} scrollY=${offset}`;
				assert.equal(chrome.stripPosition, 'fixed', `status bar strip missing ${where}`);
				assert.equal(chrome.stripHeight, safe ? 24 : 0, `status bar strip must match the safe-area inset ${where}`);
				if (chrome.scopeVisible) assert.equal(chrome.scopeCovered, '', `scope panel covered ${where}`);
				const apart = (x, y) => x.right <= y.left + 1 || y.right <= x.left + 1 || x.bottom <= y.top + 1 || y.bottom <= x.top + 1;
				assert(apart(chrome.start, chrome.end) && apart(chrome.end, chrome.apply) && apart(chrome.start, chrome.apply), `range controls overlap ${where}: ${JSON.stringify(chrome)}`);
			}
			await page.evaluate(() => scrollTo(0, 0));
			await page.click('#period-month');

			const allPages = ['overview', 'transactions', 'position', 'storage', 'backup', 'workbook', 'recovery', 'planning', 'import', 'categories', 'rules', 'history', 'transfers', 'migration', 'insights', 'quality', 'reconciliation'];
			for (const name of allPages) {
				if (name === 'storage') await openMore(page);
				else if (['overview', 'transactions', 'position', 'planning'].includes(name)) await page.click('#nav-' + name);
				else await page.evaluate(n => { location.hash = '#' + n; }, name);
				await page.waitFor(n => !document.getElementById(n).hidden, name);
				await wait(80);
				const visibleCount = await page.evaluate(() => [...document.querySelectorAll('.workspace-page')].filter(el => !el.hidden && getComputedStyle(el).display !== 'none').length);
				assert.equal(visibleCount, 1);
				// On overflow, name the widest elements so the failure says what to fix.
				const dims = await page.evaluate(() => ({
					width: innerWidth,
					scroll: document.documentElement.scrollWidth,
					wide: [...document.querySelectorAll('body *')]
						.filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1)
						.slice(0, 5)
						.map(e => `${e.tagName}#${e.id}.${e.className}`),
				}));
				assert(dims.scroll <= dims.width + 1, `overflow ${width}/${large} ${name}: ${JSON.stringify(dims)}`);
				if (width <= 760) {
					const boxes = await page.evaluate(() => [...document.querySelectorAll('.primary-nav a')].map(el => {
						const r = el.getBoundingClientRect();
						return { width: r.width, height: r.height };
					}));
					for (const box of boxes) assert(box.height >= 44 && box.width >= 44, 'touch target');
				}
			}

			await page.click('#nav-transactions');
			await page.click('#transaction-rows td:nth-child(2)');
			await page.fill('#correction-rationale', 'Invented browser check, unfinished draft');
			await page.click('#nav-position');
			await page.click('#nav-transactions');
			await page.click('#resume-detail');
			assert.equal(await inputValue(page, '#correction-rationale'), 'Invented browser check, unfinished draft');
			// Apply needs a real change: classify the row as spending or income, whichever its sign allows.
			const out = (await innerText(page, '#detail-amount')).trim().startsWith('-');
			await page.selectOption('#classification', out ? 'spending' : 'income');
			await page.fill('#correction-rationale', 'Invented browser check, unfinished draft');
			await page.click('#stage-correction');
			await page.waitFor(() => !document.getElementById('draft-bar')?.hidden);
			await page.fill('#correction-rationale', 'Invented second unfinished correction');
			await wait(100);

			if (width <= 760) {
				const inFlow = await page.evaluate(() => getComputedStyle(document.getElementById('draft-bar')).position !== 'sticky');
				if (inFlow) await page.evaluate(() => document.getElementById('draft-bar').scrollIntoView({ block: 'center', behavior: 'instant' }));
				const nav = await page.boundingBox('.primary-nav');
				const draft = await page.boundingBox('#draft-bar');
				assert(draft.y + draft.height <= nav.y - 6, `draft overlaps navigation ${width}/${large}`);
				if (height <= 450) {
					assert.equal(inFlow, true, 'short windows need a scrolling draft bar');
					await page.evaluate(() => document.getElementById('correction-rationale').scrollIntoView({ block: 'center', behavior: 'instant' }));
					const box = await page.boundingBox('#correction-rationale');
					const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
					assert.equal(hit, 'correction-rationale', 'fixed chrome blocks editing');
				}
			}

			await page.click('#nav-storage');
			await page.waitFor(() => {
				const drawer = document.getElementById('more-drawer');
				return drawer?.open === true && (!drawer.getAnimations || drawer.getAnimations().length === 0);
			});
			await page.click('#drawer-recovery');
			await page.waitFor(() => !document.getElementById('more-drawer')?.open && !document.getElementById('recovery').hidden);
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			await wait(100);
			const last = await page.evaluate(() => {
				const items = document.querySelectorAll('.more-footer p');
				const r = items[items.length - 1].getBoundingClientRect();
				return { y: r.top, height: r.height };
			});
			const draft = await page.boundingBox('#draft-bar');
			assert(last.y + last.height < draft.y, `footer hidden ${width}/${large}: ${JSON.stringify({ last, draft })}`);
			if (process.env.FINANCE_UI_SCREENSHOTS) {
				await page.screenshot(join(process.env.FINANCE_UI_SCREENSHOTS, `finance-${width}${large ? '-large' : ''}.png`));
			}
			if (width === 820) {
				await page.setViewport({ width: 390, height: 844, hasTouch: true });
				await wait(100);
				assert.equal(await inputValue(page, '#balance-source'), 'Invented unfinished balance evidence');
				assert.equal(await inputValue(page, '#correction-rationale'), 'Invented second unfinished correction');
				const nav = await page.boundingBox('.primary-nav');
				const bar = await page.boundingBox('#draft-bar');
				assert(bar.y + bar.height <= nav.y - 6, 'resized draft overlaps phone navigation');
				await page.setViewport({ width, height, hasTouch: true });
				await wait(100);
				assert.equal(await inputValue(page, '#balance-source'), 'Invented unfinished balance evidence');
			}

			assert.deepEqual(page.pageErrors, []);
			console.log(`PASS ${width}x${height}, large text=${large}, injected insets=${safe}: routes, overflow, targets, draft continuity and clearance`);
			await page.close();
		}

		const p = await browser.newPage();
		await p.route(/^https:\/\/.*/, route => route.abort());
		await p.goto(base);
		await p.waitFor(() => Boolean(document.querySelector('#connection-status .app-diagnostics') || !document.getElementById('create-ledger')?.disabled), undefined, { timeoutMs: 3000 }).catch(() => {});
		await openInventedBackup(p, 'year');
		await p.click('#workspace-scope > summary');
		await p.selectOption('#account-filter', { label: 'Invented investment' });
		// The period bar drives the hidden #month-filter; set it the way the period bar does.
		await p.evaluate(() => {
			const select = document.getElementById('month-filter');
			if (![...select.options].some(option => option.value === '2025-01')) {
				select.add(new Option('January 2025', '2025-01'));
			}
			select.value = '2025-01';
			select.dispatchEvent(new Event('change'));
		});
		assert((await innerText(p, '#recent-activities')).includes('Unknown status · excluded'));
		await p.click('#recent-activities button', { text: /Inspect INVENTED BROKERAGE FEE/ });
		await p.selectOption('#posting-status', 'pending');
		await p.fill('#correction-rationale', 'INVENTED pending evidence');
		await p.click('#stage-correction');
		await p.selectOption('#correction-type', 'classification');
		await p.selectOption('#classification', 'spending');
		await p.fill('#correction-rationale', 'INVENTED fee classification');
		await p.click('#stage-correction');
		await p.click('#nav-overview');
		assert((await innerText(p, '#recent-activities')).includes('Pending · excluded'));
		// Home says an empty month is missing data, never $0.
		assert((await innerText(p, '#summary-empty')).includes('missing data, not $0'));
		await p.click('#nav-transactions');
		assert((await innerText(p, '#transaction-rows')).includes('Pending · excluded'));
		assert.deepEqual(p.pageErrors, []);
		console.log('PASS pending/unknown labels and excluded-value qualifications through the synthetic editor');

		const manifestResp = await fetch(new URL('manifest.webmanifest', base).href);
		assert.equal(manifestResp.status, 200);
		const manifest = await manifestResp.json();
		assert.equal(manifest.scope, './');
		assert.equal(manifest.start_url, './');
		for (const icon of [...manifest.icons, { src: 'assets/icons/apple-touch-icon.png' }]) {
			const response = await fetch(new URL(icon.src, base).href);
			assert.equal(response.status, 200);
			assert(response.headers.get('content-type').includes('image/png'));
		}
		console.log('PASS anonymous subpath manifest and icon delivery');

		for (const width of [375, 768]) {
			const diagnostics = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 1000 });
			await diagnostics.route(/^https:\/\/.*/, route => route.abort());
			await diagnostics.goto(base);
			await diagnostics.click('#nav-storage');
			await diagnostics.waitFor(() => {
				const drawer = document.getElementById('more-drawer');
				return drawer?.open === true && (!drawer.getAnimations || drawer.getAnimations().length === 0);
			});
			await diagnostics.click('#drawer-recovery');
			await diagnostics.waitFor(() => !document.getElementById('more-drawer')?.open && !document.getElementById('recovery').hidden);
			await diagnostics.click('#diagnostic-self-test');
			await diagnostics.waitFor(() => {
				const panel = document.querySelector('#diagnostic-test-status + .app-diagnostics');
				return panel && !panel.hidden && panel.getBoundingClientRect().height > 0;
			});
			const reportText = await diagnostics.evaluate(() => document.querySelector('#diagnostic-test-status + .app-diagnostics textarea')?.value || '');
			assert(reportText.includes('diagnostic-self-test'));
			const fontSize = await diagnostics.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#diagnostic-test-status + .app-diagnostics textarea')).fontSize));
			assert(fontSize >= 16);
			const controlBoxes = await diagnostics.evaluate(() => [...document.querySelectorAll('#diagnostic-test-status + .app-diagnostics button')].map(el => {
				const r = el.getBoundingClientRect();
				return { width: r.width, height: r.height };
			}));
			for (const box of controlBoxes) assert(box.height >= 44 && box.width >= 44, 'diagnostic touch target');
			assert(await diagnostics.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'diagnostic horizontal overflow');
			await diagnostics.evaluate(async () => {
				const { showDiagnostic } = await import('./js/app-diagnostics.mjs');
				const target = document.getElementById('diagnostic-test-status');
				showDiagnostic({ code: 'category-required' }, { surface: 'workspace', target });
			});
			const panelCount = await diagnostics.evaluate(() => document.querySelectorAll('#diagnostic-test-status + .app-diagnostics').length);
			assert.equal(panelCount, 0, 'input validation must not display diagnostic panel');
			assert.deepEqual(diagnostics.pageErrors, []);
			await diagnostics.close();
		}
		console.log('PASS diagnostics self-test, input tier, 375/768px overflow and touch controls');
	} finally {
		await browser.close();
		await server?.close();
	}
})().catch(error => {
	console.error(error);
	process.exit(1);
});
