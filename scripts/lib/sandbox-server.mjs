import { webcrypto } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FullSnapshotApplication } from '../../js/full-snapshot-application.mjs';
import { CanonicalWorkspaceSession } from '../../js/canonical-workspace-session.mjs';
import { createSyntheticFinancialYear } from '../../js/synthetic-financial-year.mjs';
import { createSyntheticFinancialPosition } from '../../js/synthetic-financial-position.mjs';
import { denseLedgerFixture } from '../../tests/helpers/dense-ledger-fixture.mjs';
import { fakeGoogleFolderProof } from '../../tests/helpers/fake-google-folder-proof.mjs';
import { ScenarioFullSnapshotDrive } from '../../tests/helpers/scenario-full-snapshot-drive.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.csv': 'text/csv; charset=utf-8',
};

const LATENCY_MODES = {
	none: null,
	phone: { readMs: 180, writeMs: 700, uploadBytesPerSecond: 1_500_000, downloadBytesPerSecond: 6_000_000 },
	slow: { readMs: 250, writeMs: 1300, uploadBytesPerSecond: 1_000_000, downloadBytesPerSecond: 5_000_000 },
};

export async function buildSeedLedger(seed) {
	if (!seed || seed === 'none') return null;
	if (seed === 'synthetic') return (await createSyntheticFinancialYear()).ledger;
	if (seed === 'position') return (await createSyntheticFinancialPosition()).ledger;
	const match = /^dense-(\d+)y$/.exec(seed);
	if (match) return denseLedgerFixture(Number(match[1])).ledger;
	throw new Error(`Unsupported seed "${seed}". Expected none, synthetic, position, dense-1y, dense-3y, dense-5y, or dense-10y.`);
}

export class SandboxDriveState {
	constructor({ format = 'lean-ledger-v1', profile = 'server-settling', latency = 'none', seed = 'none', seedLedger = null, shared = false } = {}) {
		this.format = format;
		this.profile = profile;
		this.latency = latency;
		this.seedName = seed;
		this.seedLedger = seedLedger;
		this.shared = shared;
		this.token = 'invented-test-token';
		this.folders = new Map();
		this.primaryFolderId = null;
		this.revoked = false;
		this.revokeOnThrow = false;
		this.oauthFailure = null;
		this.pickerAction = null;
		this.tokenExpiresIn = 3600;
	}

	_createDrive(folderId) {
		const timing = LATENCY_MODES[this.latency] ?? undefined;
		const drive = new ScenarioFullSnapshotDrive({
			folderId,
			profile: this.profile,
			...(timing ? { timing, wallClock: true } : { wallClock: false }),
		});
		this.folders.set(drive.folderId, drive);
		return drive;
	}

	async init() {
		this.folders.clear();
		const primary = this._createDrive('invented-folder-1');
		this.primaryFolderId = primary.folderId;
		const ledger = this.seedLedger || await buildSeedLedger(this.seedName);
		if (ledger) {
			await this.seedFolder(primary, ledger);
		}
		return this;
	}

	async seedFolder(drive, ledger) {
		const app = new FullSnapshotApplication({
			folderId: drive.folderId,
			format: this.format,
			accessToken: () => this.token,
			fetchImpl: drive.fetch,
			cryptoImpl: webcrypto,
			visibilityDelayMs: 0,
			setIntervalImpl: () => 1,
			clearIntervalImpl: () => {},
			lifecycleTarget: null,
			isOnline: () => true,
		});
		const storage = {
			lifecycle: null,
			async connect() { this.lifecycle = app; await app.start({ initialize: true }); },
			createLedgerStore() { return this.lifecycle.createLedgerStore(); },
			async release() { const result = await this.lifecycle.release(); this.lifecycle = null; return result; },
		};
		const session = new CanonicalWorkspaceSession({ storage, online: () => true });
		session.preview(ledger);
		await session.savePreviewToNewCopy();
		await session.release();
		drive.requests.length = 0;
		drive.events.length = 0;
	}

	pickFolderId({ requireEmpty = false } = {}) {
		if (!requireEmpty) return this.primaryFolderId;
		for (const [id, drive] of this.folders) {
			if (drive.files.size === 0) return id;
		}
		const fresh = this._createDrive(`invented-folder-${this.folders.size + 1}`);
		return fresh.folderId;
	}

	_resolveDrive(url, bodyText = '') {
		const parsed = new URL(url);
		const fileIdMatch = parsed.pathname.match(/^(?:\/upload)?\/drive\/v3\/files\/([^/]+)/);
		if (fileIdMatch) {
			const id = decodeURIComponent(fileIdMatch[1]);
			if (this.folders.has(id)) return this.folders.get(id);
			for (const drive of this.folders.values()) {
				if (drive.files.has(id)) return drive;
			}
		}
		const q = parsed.searchParams.get('q') || '';
		const qMatch = q.match(/'([^']+)' in parents/);
		if (qMatch && this.folders.has(qMatch[1])) return this.folders.get(qMatch[1]);
		if (bodyText) {
			for (const [id, drive] of this.folders) {
				if (bodyText.includes(`"${id}"`)) return drive;
			}
		}
		return this.folders.get(this.primaryFolderId);
	}

	async handleDriveRequest(targetUrl, { method = 'GET', headers = {}, body } = {}) {
		const url = new URL(targetUrl);
		if (url.origin !== 'https://www.googleapis.com') {
			return new Response(JSON.stringify({ error: { code: 400, message: 'Unexpected origin' } }), { status: 400 });
		}
		if (this.revoked) {
			return new Response(JSON.stringify({ error: { code: 401, message: 'Invented revoked token' } }), {
				status: 401,
				headers: { 'Content-Type': 'application/json' },
			});
		}
		if (url.pathname === '/drive/v3/about' && url.searchParams.get('fields') === 'user(permissionId,emailAddress,me)') {
			return Response.json({ user: { permissionId: 'invented-owner', emailAddress: 'invented@example.invalid', me: true } });
		}
		const folderMetaMatch = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
		if (folderMetaMatch && url.search === '?fields=id,name,mimeType,trashed') {
			const folderId = decodeURIComponent(folderMetaMatch[1]);
			if (this.folders.has(folderId)) {
				return Response.json({
					id: folderId,
					name: folderId === this.primaryFolderId ? 'invented synthetic' : `invented synthetic ${folderId}`,
					mimeType: 'application/vnd.google-apps.folder',
					trashed: false,
				});
			}
		}
		const bodyPreview = body && method === 'POST' ? Buffer.from(body).subarray(0, 4096).toString('utf8') : '';
		const drive = this._resolveDrive(targetUrl, bodyPreview);
		const proof = fakeGoogleFolderProof(targetUrl, { method, headers, cache: 'no-store' }, {
			folderId: drive.folderId,
			token: this.token,
			shared: this.shared,
		});
		if (proof) return proof;
		return drive.fetch(targetUrl, { method, headers, body });
	}

	ageSessionMarkers() {
		const old = Date.now() - 10 * 60_000;
		let aged = 0;
		for (const drive of this.folders.values()) {
			for (const file of drive.files.values()) {
				if (file.metadata.appProperties?.financeTrackerSession !== 'v1') continue;
				const record = JSON.parse(new TextDecoder().decode(file.bytes));
				if (record.state !== 'active') continue;
				Object.assign(record, { startedAt: old, heartbeatAt: old, expiresAt: old + 120_000 });
				file.bytes = new TextEncoder().encode(JSON.stringify(record));
				file.metadata.version = String(BigInt(file.metadata.version) + 1n);
				file.metadata.size = String(file.bytes.length);
				aged++;
			}
		}
		return aged;
	}

	status() {
		const folders = [];
		for (const [id, drive] of this.folders) {
			folders.push({
				folderId: id,
				fileCount: drive.files.size,
				requests: drive.requests.length,
				mutations: drive.mutations,
				events: drive.events,
				summary: drive.scenarioSummary(),
			});
		}
		return {
			format: this.format,
			profile: this.profile,
			latency: this.latency,
			seed: this.seedName,
			revoked: this.revoked,
			oauthFailure: this.oauthFailure,
			pickerAction: this.pickerAction,
			folders,
		};
	}
}

function buildClientShimScript() {
	return `<script>
(() => {
  const DEFAULT_SIM = { oauthFailure: null, pickerAction: null, token: 'invented-test-token', tokenExpiresIn: 3600 };
  const simConfig = () => Object.assign({}, DEFAULT_SIM, window.__FT_DRIVE_SIM__ || {});
  const nativeFetch = window.fetch.bind(window);

  window.google = {
    accounts: {
      oauth2: {
        initTokenClient({ callback, error_callback }) {
          return {
            requestAccessToken() {
              const cfg = simConfig();
              if (cfg.oauthFailure === 'throw') throw new Error('invented-private-provider-secret');
              if (cfg.oauthFailure === 'missing_token') return callback({});
              if (cfg.oauthFailure === 'callback_unknown') return callback({ error: 'invented-private-provider-secret' });
              if (cfg.oauthFailure === 'access_denied') return callback({ error: 'access_denied' });
              if (cfg.oauthFailure) return error_callback({ type: cfg.oauthFailure });
              callback({ access_token: cfg.token, expires_in: cfg.tokenExpiresIn });
            }
          };
        }
      }
    },
    picker: {}
  };

  class DocsView {
    setIncludeFolders() { return this; }
    setSelectFolderEnabled() { return this; }
    setMimeTypes() { return this; }
  }
  class PickerBuilder {
    constructor() { this._title = ''; this._cb = null; }
    addView() { return this; }
    setOAuthToken() { return this; }
    setDeveloperKey() { return this; }
    setAppId() { return this; }
    setOrigin() { return this; }
    setTitle(title) { this._title = String(title || ''); return this; }
    dispose() {}
    setCallback(cb) { this._cb = cb; return this; }
    build() { return this; }
    setVisible() {
      const cfg = simConfig();
      if (cfg.pickerAction) {
        queueMicrotask(() => this._cb({ action: cfg.pickerAction }));
        return;
      }
      const requireEmpty = /empty/i.test(this._title);
      nativeFetch('/__sim__/pick-folder?requireEmpty=' + (requireEmpty ? '1' : '0'))
        .then(r => r.json())
        .then(data => this._cb({ action: 'picked', docs: [{ id: data.folderId }] }))
        .catch(() => this._cb({ action: 'error' }));
    }
  }
  Object.assign(window.google.picker, {
    DocsView,
    ViewId: { FOLDERS: 'folders' },
    PickerBuilder,
    Action: { PICKED: 'picked', CANCEL: 'cancel', ERROR: 'error', LOADED: 'loaded' }
  });
  window.gapi = { load(_name, options) { queueMicrotask(() => options.callback()); } };

  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    if (url.startsWith('https://www.googleapis.com/')) {
      const headers = {};
      if (init.headers) {
        new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
      }
      let body = init.body;
      if (body instanceof Blob) body = await body.arrayBuffer();
      return nativeFetch('/__sim__/drive?target=' + encodeURIComponent(url), {
        method: init.method || 'GET',
        headers: {
          'x-sim-method': init.method || 'GET',
          'x-sim-headers': JSON.stringify(headers),
        },
        body: body ?? undefined,
      });
    }
    if (url === 'https://accounts.google.com/gsi/client' || url === 'https://apis.google.com/js/api.js') {
      return new Response('/* simulated google script */', { status: 200, headers: { 'Content-Type': 'text/javascript' } });
    }
    return nativeFetch(input, init);
  };
})();
</script>`;
}

async function readRequestBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	return chunks.length ? Buffer.concat(chunks) : undefined;
}

/** Start a local HTTP server for the app, optionally with an in-memory Drive simulator. */
export async function startSandboxServer({
	port = 0,
	host = '127.0.0.1',
	driveSim = false,
	format = 'lean-ledger-v1',
	profile = 'server-settling',
	latency = 'none',
	seed = 'none',
	seedLedger = null,
	shared = false,
	autoConfirm = false,
} = {}) {
	const state = driveSim ? await new SandboxDriveState({ format, profile, latency, seed, seedLedger, shared }).init() : null;

	const server = createServer(async (req, res) => {
		try {
			const reqUrl = new URL(req.url, `http://${host}`);
			let pathname = decodeURIComponent(reqUrl.pathname);

			if (state && pathname.startsWith('/__sim__/')) {
				if (pathname === '/__sim__/gsi.js' || pathname === '/__sim__/gapi.js') {
					res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
					res.end('/* simulated google script */');
					return;
				}
				if (pathname === '/__sim__/pick-folder') {
					const requireEmpty = reqUrl.searchParams.get('requireEmpty') === '1';
					const folderId = state.pickFolderId({ requireEmpty });
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ folderId }));
					return;
				}
				if (pathname === '/__sim__/status') {
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify(state.status(), null, 2));
					return;
				}
				if (pathname === '/__sim__/fault' && req.method === 'POST') {
					const payload = JSON.parse((await readRequestBody(req))?.toString('utf8') || '{}');
					const drive = state.folders.get(payload.folderId || state.primaryFolderId);
					if (payload.action === 'revoke') state.revoked = payload.value !== false;
					else if (payload.action === 'revokeOnThrow') state.revokeOnThrow = payload.value !== false;
					else if (payload.action === 'oauthFailure') state.oauthFailure = payload.value ?? null;
					else if (payload.action === 'pickerAction') state.pickerAction = payload.value ?? null;
					else if (payload.action === 'ageMarkers') {
						const aged = state.ageSessionMarkers();
						res.writeHead(200, { 'Content-Type': 'application/json' });
						res.end(JSON.stringify({ aged }));
						return;
					} else if (drive) {
						drive.fault(payload);
					}
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ ok: true }));
					return;
				}
				if (pathname === '/__sim__/reset' && req.method === 'POST') {
					await state.init();
					state.revoked = false;
					state.oauthFailure = null;
					state.pickerAction = null;
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ ok: true }));
					return;
				}
				if (pathname === '/__sim__/drive') {
					const target = reqUrl.searchParams.get('target');
					const method = req.headers['x-sim-method'] || req.method;
					const headers = JSON.parse(req.headers['x-sim-headers'] || '{}');
					const body = await readRequestBody(req);
					let response;
					try {
						response = await state.handleDriveRequest(target, { method, headers, body });
					} catch {
						if (state.revokeOnThrow) {
							state.revoked = true;
							state.revokeOnThrow = false;
						}
						// Model a lost-response transport failure by tearing down the connection.
						res.destroy();
						return;
					}
					const outHeaders = {};
					response.headers.forEach((v, k) => { outHeaders[k] = v; });
					const outBytes = Buffer.from(await response.arrayBuffer());
					res.writeHead(response.status, outHeaders);
					res.end(outBytes);
					return;
				}
				res.writeHead(404);
				res.end();
				return;
			}

			// Support both GitHub Pages subpath (/finance-tracker/) and root (/).
			if (pathname === '/finance-tracker') {
				res.writeHead(302, { Location: '/finance-tracker/' });
				res.end();
				return;
			}
			if (pathname.startsWith('/finance-tracker/')) {
				pathname = pathname.slice('/finance-tracker'.length);
			}

			const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
			const fullPath = resolve(REPO_ROOT, relPath);
			if (fullPath !== REPO_ROOT && !fullPath.startsWith(REPO_ROOT + sep)) {
				res.writeHead(403);
				res.end();
				return;
			}

			if (state && relPath === 'js/google-config.json') {
				res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
				res.end(JSON.stringify({ clientId: 'invented', apiKey: 'invented', projectNumber: '1' }));
				return;
			}

			let body = await readFile(fullPath);
			if (state && relPath === 'index.html') {
				let html = body.toString('utf8');
				html = html
					.replace('<script async src="https://accounts.google.com/gsi/client"></script>', '<script async src="/__sim__/gsi.js"></script>')
					.replace('<script async src="https://apis.google.com/js/api.js"></script>', '<script async src="/__sim__/gapi.js"></script>');
				const confirmPatch = autoConfirm ? '<script>window.confirm = () => true;</script>' : '';
				html = html.replace('<head>', `<head>\n${confirmPatch}\n${buildClientShimScript()}`);
				body = Buffer.from(html, 'utf8');
			}

			res.writeHead(200, {
				'Content-Type': MIME_TYPES[extname(fullPath)] || 'application/octet-stream',
				'Cache-Control': 'no-store',
			});
			res.end(body);
		} catch {
			res.writeHead(404);
			res.end();
		}
	});

	await new Promise(resolveListen => server.listen(port, host, resolveListen));
	const actualPort = server.address().port;
	return {
		port: actualPort,
		rootUrl: `http://${host}:${actualPort}/`,
		subpathUrl: `http://${host}:${actualPort}/finance-tracker/`,
		state,
		async close() {
			await new Promise(resolveClose => server.close(resolveClose));
		},
	};
}
