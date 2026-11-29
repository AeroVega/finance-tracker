import { CanonicalWorkspaceSession } from './canonical-workspace-session.mjs';
import { DashboardSyntheticStorage } from './dashboard-synthetic-storage.mjs';
import { RELEASE_PROFILE } from './release-profile.mjs';
import { workspaceDraftCommands } from './canonical-workspace-draft.mjs';

const WORKSPACE_STATE = [
	'ledger', 'mode', 'dirty', 'unverified', 'needsReopen', 'busy', 'savedEventCount',
	'baselineLedger', 'stagedHistory', 'backupPreview', 'restoreExpected', 'restoreFolderId',
	'pendingSave', 'recoveryOutcome', 'designationFailed', 'recoveryCause', 'lastImportFiledCount',
	'store', 'dataClass'
];
const WORKSPACE_SNAPSHOT = [
	'mode', 'dirty', 'unverified', 'needsReopen', 'busy', 'savedEventCount', 'backupPreview',
	'restoreExpected', 'restoreFolderId', 'recoveryOutcome', 'designationFailed', 'recoveryCause',
	'lastImportFiledCount', 'dataClass'
];

const WORKSPACE_COMMANDS = [
	'ready', 'canEdit', 'canSave', 'canUndo', 'canRevertAll', ...workspaceDraftCommands
];

function createWorkspaceView(session) {
	const view = {};
	for (const name of WORKSPACE_STATE) {
		Object.defineProperty(view, name, {
			enumerable: true,
			get: () => {
				if (name === 'store' && session.store) {
					const { base, monthIndex, valueCodec } = session.store;
					return Object.freeze({ base, monthIndex, valueCodec });
				}
				if (name === 'stagedHistory') return Object.freeze({ length: session.stagedHistory.length });
				if (name === 'pendingSave') {
					const attempt = session.pendingSave;
					if (!attempt) return null;
					const evidence = attempt.lifecycle?.engine?.saveAttempt;
					return Object.freeze({
						priorSequence: attempt.priorSequence,
						lifecycle: evidence ? Object.freeze({ engine: Object.freeze({ saveAttempt: Object.freeze({
							sequence: evidence.sequence,
							authorityDispatched: evidence.authorityDispatched
						}) }) }) : null
					});
				}
				return session[name];
			}
		});
	}
	for (const name of WORKSPACE_COMMANDS) {
		Object.defineProperty(view, name, { enumerable: true, value: (...args) => session[name](...args) });
	}
	Object.defineProperty(view, 'snapshot', {
		enumerable: true,
		value: () => Object.freeze({
			...Object.fromEntries(WORKSPACE_SNAPSHOT.map(name => [name, session[name]])),
			ledgerLoaded: Boolean(session.ledger),
			stagedChangeCount: session.stagedHistory.length
		})
	});
	return Object.freeze(view);
}

/** Owns the app's storage/session composition and keeps persistence commands
 * out of the workspace view. The view receives only ledger state and staging
 * operations; authority changes stay on this controller. */
export function createWorkspacePersistenceController({
	release = RELEASE_PROFILE,
	onStatus = () => {},
	createStorage = options => new DashboardSyntheticStorage(options),
	createSession = options => new CanonicalWorkspaceSession(options)
} = {}) {
	let session;
	const storage = createStorage({
		release,
		onStatus(status) {
			if (status.state !== 'ready' && !(status.state === 'connecting' && session?.ready())) {
				session?.invalidate();
			}
			onStatus(status);
		}
	});
	session = createSession({ storage });
	const workspace = createWorkspaceView(session);

	return Object.freeze({
		workspace,
		get dataClass() { return storage.dataClass; },
		get lifecycle() { return storage.lifecycle; },
		prepare: () => storage.prepare(),
		setDataClass: value => storage.setDataClass(value),
		invalidate: () => session.invalidate(),
		open: () => session.open(),
		reopen: () => session.reopen(),
		save: () => session.save(),
		savePreviewToNewCopy: () => session.savePreviewToNewCopy(),
		exportBackup: options => session.exportBackup(options),
		importBackup: (bytes, options) => session.importBackup(bytes, options),
		restoreBackupToNewCopy: () => session.restoreBackupToNewCopy(),
		resolveUncertainSave: () => session.resolveUncertainSave(),
		retryUncertainSave: options => session.retryUncertainSave(options),
		release: () => session.release(),
		recover: options => session.recover(options)
	});
}
