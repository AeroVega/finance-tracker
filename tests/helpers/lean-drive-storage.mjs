// Session storage over a new lean ledger v1 folder in the invented HTTP Drive.
// Replace `drive.http` to point the next connect at another folder.
import {webcrypto} from 'node:crypto';
import {FullSnapshotApplication} from '../../js/full-snapshot-application.mjs';

export function leanDriveStorage(drive) {
	const create = () => new FullSnapshotApplication({folderId:drive.http.folderId, format:'lean-ledger-v1',
		accessToken:() => 'invented-test-token', fetchImpl:drive.http.fetch, cryptoImpl:webcrypto, visibilityDelayMs:0,
		setIntervalImpl:() => 1, clearIntervalImpl:() => {}, lifecycleTarget:null, isOnline:() => true});
	return {
		lifecycle:null,
		async connect({requireExisting = false} = {}) { this.lifecycle = create(); await this.lifecycle.start({initialize:!requireExisting}); },
		createLedgerStore() { return this.lifecycle.createLedgerStore(); },
		async release() { const result = await this.lifecycle?.release(); this.lifecycle = null; return result; },
		async reopenIndependent() { await this.release(); await this.connect({requireExisting:true}); return this.lifecycle; },
	};
}
