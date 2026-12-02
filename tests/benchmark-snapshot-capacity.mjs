// Snapshot size of the invented dense ledger, and whether the real save admits it.
// Invented data only, no network.
//   node --expose-gc tests/benchmark-snapshot-capacity.mjs
// YEARS picks the dense fixture sizes (1, 3, 5 or 10); the default is 1,3,5.
// FORMAT picks the storage format: full-snapshot-v1 (default) or lean-ledger-v1.
// For lean ledger v1 the row adds the stored (gzip) and record sizes against their limits.
import {performance} from 'node:perf_hooks';
import {webcrypto} from 'node:crypto';

const load = path => import(new URL(`../${path}`, import.meta.url).href);
const {denseLedgerFixture} = await load('tests/helpers/dense-ledger-fixture.mjs');
const {HttpFullSnapshotDrive} = await load('tests/helpers/http-full-snapshot-drive.mjs');
const {FullSnapshotApplication} = await load('js/full-snapshot-application.mjs');
const {FULL_SNAPSHOT_LIMITS} = await load('js/full-snapshot-storage.mjs');
const {encodeLeanSnapshot, encodeLeanLedger, LEAN_LEDGER_LIMITS} = await load('js/lean-ledger-codec.mjs');
const format = process.env.FORMAT ?? 'full-snapshot-v1';
const {canonicalizeJcs} = await load('js/transaction-protocol.mjs');
const {validateLedger} = await load('js/canonical-import.mjs');

const MiB = 1024 * 1024, limit = FULL_SNAPSHOT_LIMITS.snapshotBytes;
for (const years of (process.env.YEARS ?? '1,3,5').split(',').map(Number)) {
	let start = performance.now();
	const {ledger} = denseLedgerFixture(years);
	const setupMs = performance.now() - start;
	const bytes = new TextEncoder().encode(canonicalizeJcs(ledger)).length;
	start = performance.now(); validateLedger(ledger); const validateMs = performance.now() - start;
	let lean = {};
	if (format === 'lean-ledger-v1') {
	  const recordBytes = new TextEncoder().encode(canonicalizeJcs(encodeLeanLedger(ledger))).length;
	  let storedBytes = null;
	  try { storedBytes = (await encodeLeanSnapshot(ledger)).bytes.length; } catch (error) { storedBytes = error.code; }
	  lean = {recordBytes, recordShare:+(recordBytes / LEAN_LEDGER_LIMITS.recordBytes).toFixed(3), storedBytes,
	    storedShare:typeof storedBytes === 'number' ? +(storedBytes / LEAN_LEDGER_LIMITS.storedBytes).toFixed(3) : null};
	}
	// The real save path: validation, JCS bytes, the 8 MiB admission check and readback.
	const http = new HttpFullSnapshotDrive();
	const app = new FullSnapshotApplication({folderId:http.folderId, format, accessToken:() => 'invented-test-token', fetchImpl:http.fetch, cryptoImpl:webcrypto,
	  lifecycleTarget:null, isOnline:() => true, setIntervalImpl:() => 1, clearIntervalImpl:() => {}, visibilityDelayMs:0});
	let save = 'admitted', saveMs = null, openMs = null;
	try {
	  await app.start({initialize:true});
	  const store = app.createLedgerStore(); await store.load();
	  start = performance.now(); await store.save(ledger); saveMs = performance.now() - start;
	  await app.release();
	  const reopen = new FullSnapshotApplication({folderId:http.folderId, format, accessToken:() => 'invented-test-token', fetchImpl:http.fetch, cryptoImpl:webcrypto,
	    lifecycleTarget:null, isOnline:() => true, setIntervalImpl:() => 1, clearIntervalImpl:() => {}, visibilityDelayMs:0});
	  start = performance.now(); await reopen.start(); const reader = reopen.createLedgerStore(); await reader.load(); openMs = performance.now() - start;
	  await reopen.release();
	} catch (error) { save = `refused: ${error.code ?? error.message}`; }
	console.log(JSON.stringify({format, years, activities:ledger.activities.length, events:ledger.events.length, observations:ledger.observations.length,
	  snapshotBytes:bytes, snapshotMiB:+(bytes / MiB).toFixed(3), shareOfLimit:+(bytes / limit).toFixed(3), bytesPerActivity:Math.round(bytes / ledger.activities.length),
	  ...lean, setupMs:Math.round(setupMs), validateMs:Math.round(validateMs), save, saveMs:saveMs && Math.round(saveMs), openMs:openMs && Math.round(openMs)}));
	globalThis.gc?.();
}
