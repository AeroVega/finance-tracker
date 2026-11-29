import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspacePersistenceController } from '../js/workspace-persistence-controller.mjs';

test('persistence controller owns storage commands and exposes a frozen workspace state view', async () => {
	let storageOptions, sessionOptions, activeSession;
	class Storage {
		constructor(options) { storageOptions = options; this.dataClass = 'synthetic'; this.lifecycle = null; }
		prepare() { return 'prepared'; }
		setDataClass(value) { this.dataClass = value; }
	}
	class Session {
		constructor(options) { sessionOptions = options; activeSession = this; this.mode = 'preview'; this.ledger = null; this.stagedHistory = []; this.invalidations = 0; }
		ready() { return this.readyState === true; }
		invalidate() { this.invalidations++; }
		preview(value) { this.ledger = value; }
		open() { return 'opened'; }
	}
	const controller = createWorkspacePersistenceController({
		createStorage: options => new Storage(options),
		createSession: options => new Session(options)
	});
	assert.equal(sessionOptions.storage.dataClass, 'synthetic');
	assert.equal(await controller.prepare(), 'prepared');
	assert.equal(await controller.open(), 'opened');
	assert.equal('open' in controller.workspace, false);
	assert.equal('storage' in controller.workspace, false);
	assert.equal('storage' in controller, false);
	assert.equal(Object.isFrozen(controller.workspace), true);
	assert.equal(Object.isFrozen(controller.workspace.snapshot()), true);
	assert.equal('ledger' in controller.workspace.snapshot(), false);
	assert.equal('store' in controller.workspace.snapshot(), false);
	controller.workspace.preview({ invented: true });
	assert.deepEqual(controller.workspace.ledger, { invented: true });
	assert.equal(storageOptions.onStatus instanceof Function, true);
	storageOptions.onStatus({ state: 'connecting' });
	assert.equal(activeSession.invalidations, 1);
	activeSession.readyState = true;
	storageOptions.onStatus({ state: 'connecting' });
	assert.equal(activeSession.invalidations, 1);
	assert.equal(sessionOptions.storage.lifecycle, null);
	assert.equal(controller.lifecycle, null);
});
