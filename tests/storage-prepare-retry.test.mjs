import test from 'node:test';
import assert from 'node:assert/strict';
import {DashboardSyntheticStorage} from '../js/dashboard-synthetic-storage.mjs';

import {RELEASE_PROFILE} from '../js/release-profile.mjs';
// Only the browser globals are replaced. The shipped prepare() runs unchanged.
test('prepare() retries after a failed configuration load instead of caching the failure', async () => {
	const previous = {window: globalThis.window, fetch: globalThis.fetch};
	let requests = 0;
	globalThis.window = {
		google: {accounts: {oauth2: {}}},
		gapi: {load: (name, options) => options.callback()},
		setInterval, clearInterval
	};
	globalThis.fetch = async () => {
		requests++;
		if (requests === 1) throw new TypeError('invented network failure');
		return new Response(JSON.stringify({clientId: 'invented', apiKey: 'invented', projectNumber: '1'}));
	};
	try {
		const storage = new DashboardSyntheticStorage({release: RELEASE_PROFILE});
		await assert.rejects(storage.prepare(), {code: 'google-config-network'});
		const config = await storage.prepare();
		assert.equal(config.clientId, 'invented');
		assert.equal(requests, 2);
		assert.equal(await storage.prepare(), config);
		assert.equal(requests, 2, 'a successful load is cached');
	} finally {
		globalThis.window = previous.window;
		globalThis.fetch = previous.fetch;
	}
});
