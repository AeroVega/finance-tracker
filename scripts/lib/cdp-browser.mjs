import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Locate a local Chromium, Chrome, or Edge executable without external dependencies. */
export function findBrowserExecutable() {
	if (process.env.CHROMIUM_PATH) {
		if (!existsSync(process.env.CHROMIUM_PATH)) {
			throw new Error(`CHROMIUM_PATH does not exist: ${process.env.CHROMIUM_PATH}`);
		}
		return process.env.CHROMIUM_PATH;
	}

	const candidates = [];
	const localAppData = process.env.LOCALAPPDATA;
	const home = process.env.HOME || process.env.USERPROFILE || '';

	// Prefer Playwright-cached Chromium builds if already present on the machine.
	const playwrightRoots = [
		localAppData && join(localAppData, 'ms-playwright'),
		home && join(home, '.cache', 'ms-playwright'),
		home && join(home, 'Library', 'Caches', 'ms-playwright'),
	].filter(Boolean);

	for (const cacheRoot of playwrightRoots) {
		if (!existsSync(cacheRoot)) continue;
		const dirs = readdirSync(cacheRoot)
			.filter(name => /^chromium(?:_headless_shell)?-\d+$/.test(name))
			.sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()));
		for (const dir of dirs) {
			const base = join(cacheRoot, dir);
			candidates.push(
				join(base, 'chrome-win64', 'chrome.exe'),
				join(base, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
				join(base, 'chrome-linux', 'chrome'),
				join(base, 'chrome-linux64', 'chrome'),
				join(base, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
				join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
				join(base, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
			);
		}
	}

	if (process.platform === 'win32') {
		candidates.push(
			'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
			'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
		);
	} else if (process.platform === 'darwin') {
		candidates.push(
			'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
			'/Applications/Chromium.app/Contents/MacOS/Chromium',
			'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
		);
	} else {
		candidates.push(
			'/usr/bin/chromium',
			'/usr/bin/chromium-browser',
			'/usr/bin/google-chrome',
			'/usr/bin/microsoft-edge',
			'/snap/bin/chromium',
		);
	}

	const found = candidates.find(candidate => existsSync(candidate));
	if (!found) {
		throw new Error('No Chromium, Chrome, or Edge executable found. Set CHROMIUM_PATH to a browser binary.');
	}
	return found;
}

function keyMetadata(key) {
	const table = {
		Enter: { keyCode: 13, code: 'Enter', text: '\r' },
		Escape: { keyCode: 27, code: 'Escape' },
		Tab: { keyCode: 9, code: 'Tab' },
		ArrowDown: { keyCode: 40, code: 'ArrowDown' },
		ArrowUp: { keyCode: 38, code: 'ArrowUp' },
		Home: { keyCode: 36, code: 'Home' },
		End: { keyCode: 35, code: 'End' },
		Backspace: { keyCode: 8, code: 'Backspace' },
	};
	return table[key] ?? { keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0, code: key, text: key.length === 1 ? key : undefined };
}

/** Minimal zero-dependency Chrome DevTools Protocol browser driver. */
export class CdpBrowser {
	constructor({ executablePath = findBrowserExecutable(), headless = true, args = [] } = {}) {
		this.executablePath = executablePath;
		this.headless = headless;
		this.extraArgs = args;
		this.process = null;
		this.ws = null;
		this.userDataDir = null;
		this.nextId = 1;
		this.pending = new Map();
		this.eventHandlers = new Map();
		this.closed = false;
	}

	async launch() {
		this.userDataDir = mkdtempSync(join(tmpdir(), 'ft-cdp-'));
		const args = [
			...(this.headless ? ['--headless=new'] : []),
			'--no-sandbox',
			'--disable-gpu',
			'--disable-dev-shm-usage',
			'--remote-debugging-port=0',
			`--user-data-dir=${this.userDataDir}`,
			'--no-first-run',
			'--no-default-browser-check',
			'--disable-background-networking',
			'--disable-extensions',
			'--disable-sync',
			'--mute-audio',
			...this.extraArgs,
			'about:blank',
		];
		const child = spawn(this.executablePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		this.process = child;

		const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
			let stderr = '';
			const timer = setTimeout(() => {
				rejectUrl(new Error(`Timed out waiting for browser DevTools endpoint. Stderr: ${stderr.slice(0, 600)}`));
			}, 15000);
			const onData = chunk => {
				stderr += chunk.toString('utf8');
				const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
				if (match) {
					clearTimeout(timer);
					cleanup();
					resolveUrl(match[1]);
				}
			};
			const onExit = (code, signal) => {
				clearTimeout(timer);
				cleanup();
				rejectUrl(new Error(`Browser exited before DevTools started (code=${code}, signal=${signal}): ${stderr.slice(0, 600)}`));
			};
			const onError = error => {
				clearTimeout(timer);
				cleanup();
				rejectUrl(error);
			};
			const cleanup = () => {
				child.stderr.off('data', onData);
				child.off('exit', onExit);
				child.off('error', onError);
			};
			child.stderr.on('data', onData);
			child.once('exit', onExit);
			child.once('error', onError);
		});

		this.ws = new WebSocket(wsUrl);
		await new Promise((resolveOpen, rejectOpen) => {
			this.ws.addEventListener('open', resolveOpen, { once: true });
			this.ws.addEventListener('error', event => rejectOpen(new Error(`WebSocket connection failed: ${event.message || 'unknown'}`)), { once: true });
		});

		this.ws.addEventListener('message', event => {
			const message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
			if (message.id !== undefined) {
				const entry = this.pending.get(message.id);
				if (!entry) return;
				this.pending.delete(message.id);
				if (message.error) {
					const err = new Error(`CDP ${entry.method} failed: ${message.error.message}`);
					err.cdpError = message.error;
					entry.reject(err);
				} else {
					entry.resolve(message.result);
				}
				return;
			}
			const key = `${message.sessionId || ''}:${message.method}`;
			const handlers = this.eventHandlers.get(key);
			if (!handlers) return;
			for (const handler of [...handlers]) {
				try {
					handler(message.params || {});
				} catch {
					// Listener errors are handled inside each listener.
				}
			}
		});

		this.ws.addEventListener('close', () => {
			this.closed = true;
			for (const [, entry] of this.pending) entry.reject(new Error(`Browser connection closed during ${entry.method}`));
			this.pending.clear();
		});
		return this;
	}

	send(method, params = {}, sessionId = undefined) {
		if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
			return Promise.reject(new Error(`Cannot send ${method}: browser connection is closed`));
		}
		const id = this.nextId++;
		return new Promise((resolveCmd, rejectCmd) => {
			this.pending.set(id, { resolve: resolveCmd, reject: rejectCmd, method });
			const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
			this.ws.send(JSON.stringify(payload));
		});
	}

	on(method, handler, sessionId = '') {
		const key = `${sessionId}:${method}`;
		if (!this.eventHandlers.has(key)) this.eventHandlers.set(key, new Set());
		this.eventHandlers.get(key).add(handler);
		return () => this.eventHandlers.get(key)?.delete(handler);
	}

	async newContext() {
		const { browserContextId } = await this.send('Target.createBrowserContext');
		return new CdpContext(this, browserContextId);
	}

	async newPage(options = {}) {
		const context = await this.newContext();
		const page = await context.newPage(options);
		page._ownsContext = true;
		return page;
	}

	async close() {
		if (this.closed && !this.process) return;
		this.closed = true;
		try {
			if (this.ws && this.ws.readyState === WebSocket.OPEN) {
				await Promise.race([this.send('Browser.close').catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
			}
		} catch {
			// Ignore close errors during shutdown.
		}
		try { this.ws?.close(); } catch {}
		if (this.process && this.process.exitCode === null) {
			try { this.process.kill('SIGKILL'); } catch {}
			await new Promise(r => setTimeout(r, 150));
		}
		this.process = null;
		if (this.userDataDir) {
			rmSync(this.userDataDir, { recursive: true, force: true });
			this.userDataDir = null;
		}
	}
}

export class CdpContext {
	constructor(browser, browserContextId) {
		this.browser = browser;
		this.browserContextId = browserContextId;
		this.pages = new Set();
	}

	async newPage(options = {}) {
		const { targetId } = await this.browser.send('Target.createTarget', {
			url: 'about:blank',
			browserContextId: this.browserContextId,
		});
		const { sessionId } = await this.browser.send('Target.attachToTarget', {
			targetId,
			flatten: true,
		});
		const page = new CdpPage(this.browser, this, targetId, sessionId);
		this.pages.add(page);
		await page.init(options);
		return page;
	}

	async close() {
		for (const page of [...this.pages]) await page.close().catch(() => {});
		await this.browser.send('Target.disposeBrowserContext', { browserContextId: this.browserContextId }).catch(() => {});
	}
}

export class CdpPage {
	constructor(browser, context, targetId, sessionId) {
		this.browser = browser;
		this.context = context;
		this.targetId = targetId;
		this.sessionId = sessionId;
		this.unsubscribers = [];
		this.routeHandlers = [];
		this.fetchEnabled = false;
		this.dialogHandler = null;
		this.pageErrors = [];
		this.consoleErrors = [];
		this.tempFilesDir = null;
		this._ownsContext = false;
		this.closed = false;
	}

	send(method, params = {}) {
		return this.browser.send(method, params, this.sessionId);
	}

	on(method, handler) {
		const off = this.browser.on(method, handler, this.sessionId);
		this.unsubscribers.push(off);
		return off;
	}

	async init({ viewport = null, hasTouch = false, deviceScaleFactor = 1 } = {}) {
		await Promise.all([
			this.send('Page.enable'),
			this.send('Runtime.enable'),
			this.send('DOM.enable'),
			this.send('Performance.enable'),
		]);

		this.on('Runtime.exceptionThrown', params => {
			const details = params.exceptionDetails || {};
			const msg = details.exception?.description || details.exception?.value || details.text || 'Uncaught page exception';
			this.pageErrors.push(String(msg));
		});

		this.on('Runtime.consoleAPICalled', params => {
			if (params.type !== 'error') return;
			const text = (params.args || []).map(arg => arg.value ?? arg.description ?? arg.type).join(' ');
			this.consoleErrors.push(text);
		});

		this.on('Page.javascriptDialogOpening', async params => {
			let accept = true;
			let promptText;
			if (this.dialogHandler) {
				const decision = await this.dialogHandler({
					type: params.type,
					message: params.message,
					defaultPrompt: params.defaultPrompt,
				});
				if (decision === false) accept = false;
				else if (typeof decision === 'string') promptText = decision;
				else if (decision && typeof decision === 'object') {
					accept = decision.accept !== false;
					promptText = decision.promptText;
				}
			}
			await this.send('Page.handleJavaScriptDialog', {
				accept,
				...(promptText !== undefined ? { promptText } : {}),
			}).catch(() => {});
		});

		this.on('Fetch.requestPaused', async params => {
			const request = params.request;
			const reqId = params.requestId;
			let handled = false;
			const controller = {
				abort: async (reason = 'Failed') => {
					handled = true;
					await this.send('Fetch.failRequest', { requestId: reqId, errorReason: reason }).catch(() => {});
				},
				continue: async () => {
					handled = true;
					await this.send('Fetch.continueRequest', { requestId: reqId }).catch(() => {});
				},
				fulfill: async ({ status = 200, headers = {}, contentType, body, json } = {}) => {
					handled = true;
					const normalizedHeaders = [];
					const seen = new Set();
					for (const [k, v] of Object.entries(headers)) {
						seen.add(k.toLowerCase());
						normalizedHeaders.push({ name: k, value: String(v) });
					}
					let rawBody = body;
					if (json !== undefined) {
						rawBody = JSON.stringify(json);
						if (!seen.has('content-type')) {
							normalizedHeaders.push({ name: 'content-type', value: 'application/json' });
							seen.add('content-type');
						}
					}
					if (contentType && !seen.has('content-type')) {
						normalizedHeaders.push({ name: 'content-type', value: contentType });
					}
					const buffer = rawBody === undefined || rawBody === null
						? Buffer.alloc(0)
						: Buffer.isBuffer(rawBody)
							? rawBody
							: Buffer.from(rawBody instanceof Uint8Array ? rawBody : String(rawBody));
					await this.send('Fetch.fulfillRequest', {
						requestId: reqId,
						responseCode: status,
						responseHeaders: normalizedHeaders,
						body: buffer.toString('base64'),
					}).catch(() => {});
				},
			};

			try {
				for (const entry of this.routeHandlers) {
					if (entry.matches(request.url)) {
						await entry.handler(controller, {
							url: request.url,
							method: request.method,
							headers: Object.fromEntries(Object.entries(request.headers || {}).map(([k, v]) => [k.toLowerCase(), v])),
							postData: request.postData,
							postDataBuffer: () => (request.postData !== undefined ? Buffer.from(request.postData, 'utf8') : null),
						});
						if (handled) return;
					}
				}
				await controller.continue();
			} catch {
				await this.send('Fetch.failRequest', { requestId: reqId, errorReason: 'Failed' }).catch(() => {});
			}
		});

		if (viewport) {
			await this.setViewport({ ...viewport, hasTouch, deviceScaleFactor });
		}
	}

	async route(pattern, handler) {
		const regex = typeof pattern === 'string'
			? new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$')
			: pattern;
		this.routeHandlers.push({ matches: url => regex.test(url), handler });
		if (!this.fetchEnabled) {
			this.fetchEnabled = true;
			await this.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
		}
	}

	async setViewport({ width, height, hasTouch = false, deviceScaleFactor = 1 }) {
		await this.send('Emulation.setDeviceMetricsOverride', {
			width,
			height,
			deviceScaleFactor,
			mobile: Boolean(hasTouch),
		});
		await this.send('Emulation.setTouchEmulationEnabled', { enabled: Boolean(hasTouch) });
	}

	async addInitScript(fnOrSource, arg) {
		const source = typeof fnOrSource === 'function'
			? `(${fnOrSource.toString()})(${arg === undefined ? '' : JSON.stringify(arg)});`
			: String(fnOrSource);
		await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
	}

	async addStyleTag({ content }) {
		await this.evaluate(css => {
			const style = document.createElement('style');
			style.textContent = css;
			document.head.append(style);
		}, content);
	}

	async goto(url, { timeoutMs = 20000 } = {}) {
		let offLoad;
		const loaded = new Promise((resolveLoad, rejectLoad) => {
			const timer = setTimeout(() => {
				offLoad?.();
				rejectLoad(new Error(`Timed out navigating to ${url}`));
			}, timeoutMs);
			offLoad = this.on('Page.loadEventFired', () => {
				clearTimeout(timer);
				offLoad?.();
				resolveLoad();
			});
		});
		const nav = await this.send('Page.navigate', { url });
		if (nav.errorText) {
			offLoad?.();
			throw new Error(`Navigation to ${url} failed: ${nav.errorText}`);
		}
		await loaded;
		// Allow deferred classic and module scripts queued during parse to finish.
		await this.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))));
	}

	async evaluate(fnOrExpr, ...args) {
		if (typeof fnOrExpr === 'function') {
			const globalRef = await this.send('Runtime.evaluate', { expression: 'globalThis', returnByValue: false });
			const response = await this.send('Runtime.callFunctionOn', {
				objectId: globalRef.result.objectId,
				functionDeclaration: fnOrExpr.toString(),
				arguments: args.map(value => ({ value })),
				awaitPromise: true,
				returnByValue: true,
			});
			if (response.exceptionDetails) {
				const desc = response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'Evaluation failed';
				throw new Error(desc);
			}
			return response.result?.value;
		}
		const response = await this.send('Runtime.evaluate', {
			expression: String(fnOrExpr),
			awaitPromise: true,
			returnByValue: true,
		});
		if (response.exceptionDetails) {
			const desc = response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'Evaluation failed';
			throw new Error(desc);
		}
		return response.result?.value;
	}

	async waitFor(fnOrExpr, arg, { timeoutMs = 15000, pollMs = 30 } = {}) {
		const deadline = Date.now() + timeoutMs;
		let lastError;
		while (Date.now() < deadline) {
			try {
				const value = await this.evaluate(fnOrExpr, arg);
				if (value) return value;
			} catch (error) {
				lastError = error;
			}
			await new Promise(r => setTimeout(r, pollMs));
		}
		throw new Error(`waitFor timed out after ${timeoutMs}ms${lastError ? `: ${lastError.message}` : ''}`);
	}

	async _resolvePoint(selector, { text, index = 0, scroll = true } = {}) {
		const info = await this.evaluate(async ({ selector, text, index, scroll }) => {
			let matches = [...document.querySelectorAll(selector)];
			if (text !== undefined) {
				matches = matches.filter(el => {
					const content = [el.getAttribute('aria-label'), el.innerText, el.textContent].filter(Boolean).join(' ').trim();
					return text instanceof Object && text.regex ? new RegExp(text.regex, text.flags || '').test(content) : content.includes(text);
				});
			}
			const el = matches[index];
			if (!el) return { found: false, count: matches.length };
			if (scroll) {
				// Wait for finite height/reveal animations on the target or ancestors so coordinates don't shift mid-click.
				const finiteAnims = [];
				for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
					for (const anim of cur.getAnimations?.() || []) {
						const end = anim.effect?.getComputedTiming?.().endTime;
						if (anim.playState === 'running' && Number.isFinite(end)) finiteAnims.push(anim.finished.catch(() => {}));
					}
				}
				if (finiteAnims.length) await Promise.all(finiteAnims);
			}
			let hitPoint = null;
			const findHit = () => {
				const r = el.getBoundingClientRect();
				if (r.width <= 0 || r.height <= 0) return null;
				for (const yRatio of [0.5, 0.75, 0.25]) {
					const x = r.left + r.width / 2;
					const y = r.top + r.height * yRatio;
					if (y < 4 || y > window.innerHeight - 4 || x < 0 || x > window.innerWidth) continue;
					const hits = [y, y - 4, y + 4].map(py => document.elementFromPoint(x, py));
					if (hits.every(hit => hit && (hit === el || el.contains(hit) || hit.contains(el)))) {
						return { cx: x, cy: y };
					}
				}
				return null;
			};
			if (scroll) {
				const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
				hitPoint = findHit();
				if (!hitPoint) {
					el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
					await settle();
					hitPoint = findHit();
					for (const ratio of [0.58, 0.65, 0.45, 0.75, 0.35, 0.25]) {
						if (hitPoint) break;
						const r = el.getBoundingClientRect();
						window.scrollBy({ top: r.top - Math.round(window.innerHeight * ratio), behavior: 'instant' });
						await settle();
						hitPoint = findHit();
					}
				}
			}
			const rect = el.getBoundingClientRect();
			return {
				found: true,
				disabled: Boolean(el.disabled),
				x: rect.left,
				y: rect.top,
				cx: hitPoint ? hitPoint.cx : rect.left + rect.width / 2,
				cy: hitPoint ? hitPoint.cy : rect.top + rect.height / 2,
				width: rect.width,
				height: rect.height,
			};
		}, {
			selector,
			text: text instanceof RegExp ? { regex: text.source, flags: text.flags } : text,
			index,
			scroll,
		});
		if (!info.found) throw new Error(`Element not found: ${selector} (text=${text}, index=${index})`);
		return info;
	}

	async click(selector, opts = {}) {
		const box = await this._resolvePoint(selector, opts);
		if (box.width <= 0 || box.height <= 0) {
			throw new Error(`Element has zero size and cannot be clicked: ${selector}`);
		}
		await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.cx, y: box.cy });
		await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.cx, y: box.cy, button: 'left', clickCount: 1 });
		await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.cx, y: box.cy, button: 'left', clickCount: 1 });
	}

	async fill(selector, value) {
		const ok = await this.evaluate(({ selector, value }) => {
			const el = document.querySelector(selector);
			if (!el) return false;
			el.focus();
			el.value = String(value);
			el.dispatchEvent(new Event('input', { bubbles: true }));
			el.dispatchEvent(new Event('change', { bubbles: true }));
			return true;
		}, { selector, value });
		if (!ok) throw new Error(`fill target not found: ${selector}`);
	}

	async selectOption(selector, valueOrLabel) {
		const result = await this.evaluate(({ selector, valueOrLabel }) => {
			const el = document.querySelector(selector);
			if (!el) return { ok: false, reason: 'not-found' };
			const options = [...el.options];
			const match = typeof valueOrLabel === 'object' && valueOrLabel !== null && 'label' in valueOrLabel
				? options.find(opt => opt.textContent.trim() === valueOrLabel.label)
				: options.find(opt => opt.value === valueOrLabel || opt.textContent.trim() === valueOrLabel);
			if (!match) return { ok: false, reason: `option-missing:${JSON.stringify(valueOrLabel)}` };
			el.value = match.value;
			el.dispatchEvent(new Event('input', { bubbles: true }));
			el.dispatchEvent(new Event('change', { bubbles: true }));
			return { ok: true, value: match.value };
		}, { selector, valueOrLabel });
		if (!result.ok) throw new Error(`selectOption(${selector}) failed: ${result.reason}`);
		return result.value;
	}

	async setInputFiles(selector, files) {
		const list = Array.isArray(files) ? files : [files];
		if (!this.tempFilesDir) this.tempFilesDir = mkdtempSync(join(tmpdir(), 'ft-cdp-files-'));
		const paths = list.map((entry, idx) => {
			if (typeof entry === 'string') return resolve(entry);
			const filePath = join(this.tempFilesDir, entry.name || `upload-${idx}.bin`);
			writeFileSync(filePath, entry.buffer);
			return filePath;
		});
		for (let attempt = 0; attempt < 2; attempt++) {
			const { root } = await this.send('DOM.getDocument', { depth: -1 });
			const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector });
			if (!nodeId) throw new Error(`File input not found: ${selector}`);
			await this.send('DOM.setFileInputFiles', { nodeId, files: paths });
			const count = await this.evaluate(sel => {
				const el = document.querySelector(sel);
				if (!el) return 0;
				if (el.files?.length) el.dispatchEvent(new Event('change', { bubbles: true }));
				return el.files?.length || 0;
			}, selector);
			if (count > 0) return;
			await new Promise(r => setTimeout(r, 50));
		}
		throw new Error(`setInputFiles failed to attach files to ${selector}`);
	}

	async press(selector, key) {
		await this.evaluate(sel => {
			const el = document.querySelector(sel);
			if (!el) throw new Error(`press target not found: ${sel}`);
			el.focus();
		}, selector);
		const meta = keyMetadata(key);
		await this.send('Input.dispatchKeyEvent', {
			type: meta.text ? 'keyDown' : 'rawKeyDown',
			key,
			code: meta.code,
			windowsVirtualKeyCode: meta.keyCode,
			nativeVirtualKeyCode: meta.keyCode,
			...(meta.text ? { text: meta.text } : {}),
		});
		await this.send('Input.dispatchKeyEvent', {
			type: 'keyUp',
			key,
			code: meta.code,
			windowsVirtualKeyCode: meta.keyCode,
			nativeVirtualKeyCode: meta.keyCode,
		});
	}

	async boundingBox(selector, opts = {}) {
		return this._resolvePoint(selector, { ...opts, scroll: false });
	}

	async goBack() {
		await this.evaluate(() => new Promise(resolve => {
			const done = () => { clearTimeout(timer); resolve(); };
			const timer = setTimeout(done, 150);
			window.addEventListener('popstate', () => setTimeout(done, 0), { once: true });
			window.history.back();
		}));
	}

	async goForward() {
		await this.evaluate(() => new Promise(resolve => {
			const done = () => { clearTimeout(timer); resolve(); };
			const timer = setTimeout(done, 150);
			window.addEventListener('popstate', () => setTimeout(done, 0), { once: true });
			window.history.forward();
		}));
	}

	async getMetrics() {
		const { metrics } = await this.send('Performance.getMetrics');
		return Object.fromEntries(metrics.map(item => [item.name, item.value]));
	}

	async setDownloadPath(downloadPath = null) {
		const dir = downloadPath || (this.tempFilesDir ||= mkdtempSync(join(tmpdir(), 'ft-cdp-files-')));
		this.downloadDir = dir;
		await this.browser.send('Browser.setDownloadBehavior', {
			behavior: 'allowAndName',
			downloadPath: dir,
			browserContextId: this.context.browserContextId,
			eventsEnabled: true,
		});
		return dir;
	}

	async waitForDownload({ timeoutMs = 15000 } = {}) {
		let suggestedFilename = null;
		let guid = null;
		let offWillBegin;
		let offProgress;
		try {
			return await new Promise((resolveDownload, rejectDownload) => {
				const timer = setTimeout(() => rejectDownload(new Error(`Timed out waiting for download after ${timeoutMs}ms`)), timeoutMs);
				offWillBegin = this.browser.on('Browser.downloadWillBegin', params => {
					guid = params.guid;
					suggestedFilename = params.suggestedFilename;
				});
				offProgress = this.browser.on('Browser.downloadProgress', params => {
					if (guid && params.guid !== guid) return;
					if (params.state === 'completed') {
						clearTimeout(timer);
						resolveDownload({ guid: params.guid, suggestedFilename, filePath: join(this.downloadDir, params.guid) });
					} else if (params.state === 'canceled') {
						clearTimeout(timer);
						rejectDownload(new Error('Browser download canceled'));
					}
				});
			});
		} finally {
			offWillBegin?.();
			offProgress?.();
		}
	}

	async screenshot(outputPath) {
		const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
		writeFileSync(outputPath, Buffer.from(data, 'base64'));
	}

	async close() {
		if (this.closed) return;
		this.closed = true;
		for (const off of this.unsubscribers) off();
		this.unsubscribers = [];
		this.context.pages.delete(this);
		if (this.tempFilesDir) {
			rmSync(this.tempFilesDir, { recursive: true, force: true });
			this.tempFilesDir = null;
		}
		await this.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
		if (this._ownsContext) {
			await this.context.close().catch(() => {});
		}
	}
}
