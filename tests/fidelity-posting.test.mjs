import test from 'node:test';
import assert from 'node:assert/strict';
import {createLedger, registerAccount, prepareCanonicalImport, getEffectiveActivities, validateLedger} from '../js/canonical-import.mjs';
import {parseRecognizedProviderCsv} from '../js/provider-csv.mjs';
import {fidelityActivityIds, FIDELITY_POSTING_RATIONALE} from '../js/canonical-workspace-model.mjs';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';

// Invented exports only. A Fidelity Accounts History file has no status column,
// so every row arrives with an unknown posting status. The owner's rule
// confirms its Run Date as the posting date, and only for a Fidelity import.
const FIDELITY_HEADER = 'Run Date,Account,Account Number,Action,Symbol,Description,Type,Exchange Quantity,Exchange Currency,Currency,Price,Quantity,Exchange Rate,Commission,Fees,Accrued Interest,Amount,Settlement Date';
const fidelityRow = (date, description, amount) => `${date},INVENTED BROKERAGE,000000009,Contribution,,${description},Cash,,,USD,,,,,,,${amount},`;
const bytes = text => new TextEncoder().encode(text + '\n');
const fidelityFile = rows => bytes([FIDELITY_HEADER, ...rows].join('\n'));
// SoFi rows without a status are also unknown; the Fidelity rule must leave them alone, even when the description says Fidelity.
const sofiFile = rows => bytes(['Date,Description,Type,Amount,Current balance,Status', ...rows].join('\n'));

let n = 0;
const options = {now:'2026-11-20T12:00:00.000Z', idFactory:() => `00000000-0000-4000-9200-${String(++n).padStart(12, '0')}`};
function setup() {
	let ledger = createLedger(options);
	ledger = registerAccount(ledger, {institutionId:'fidelity', displayName:'Invented brokerage', currency:'USD', accountType:'brokerage'}, options);
	ledger = registerAccount(ledger, {institutionId:'sofi', displayName:'Invented checking', currency:'USD', accountType:'checking'}, options);
	const session = new CanonicalWorkspaceSession({storage:{lifecycle:null}, online:() => true});
	session.preview(ledger);
	return {session, brokerage:ledger.accounts[0].accountId, checking:ledger.accounts[1].accountId};
}
async function stage(session, file, accountId, start, end) {
	const {parsed} = await parseRecognizedProviderCsv({bytes:file});
	const mappings = Object.fromEntries(parsed.sourceAccountKeys.map(key => [key, accountId]));
	const prepared = prepareCanonicalImport(session.ledger, {parsed, syntheticOnly:true, accountMappings:mappings,
		coverageByAccount:{[accountId]:{start, end, provenance:'user-confirmed'}}}, options);
	session.stageCanonicalImport(prepared.ledger);
	return parsed;
}
const effective = (ledger, description) => getEffectiveActivities(ledger).filter(activity => activity.sourceDescription === description);

test('a Fidelity import confirms each row as posted on its Run Date, in the import step, and keeps the source row unchanged', async () => {
	const {session, brokerage} = setup();
	await stage(session, fidelityFile([fidelityRow('03/02/2026', 'INVENTED EMPLOYER MATCH', '150.00'), fidelityRow('03/09/2026', 'INVENTED DEPOSIT', '75.25')]), brokerage, '2026-03-01', '2026-03-31');
	assert.equal(session.stagedHistory.length, 1, 'the import and the confirmations are one undoable step');
	assert.equal(session.lastImportPostedCount, 2);
	const [match] = effective(session.ledger, 'INVENTED EMPLOYER MATCH');
	assert.deepEqual([match.lifecycleStatus, match.postedDate, match.effectiveDate], ['posted', '2026-03-02', '2026-03-02']);
	// Provenance: the activity and observation records still say what the file said.
	const stored = session.ledger.activities.find(activity => activity.activityId === match.activityId);
	assert.deepEqual([stored.lifecycleStatus, stored.postedDate], ['unknown', null]);
	const observation = session.ledger.observations.find(item => item.activityId === match.activityId);
	assert.deepEqual([observation.candidate.lifecycleStatus, observation.candidate.postedDate], ['unknown', null]);
	const event = session.ledger.events.find(item => item.activityId === match.activityId && item.eventType === 'posting-status-correction');
	assert.equal(event.evidence.rationale, FIDELITY_POSTING_RATIONALE);
	assert.deepEqual(event.priorValues, {lifecycleStatus:'unknown', postedDate:null});
	assert.equal(validateLedger(session.ledger), true);
	session.undoLastStagedChange();
	assert.equal(session.ledger.activities.length, 0, 'Undo removes the import and its confirmations together');
});

test('re-importing an overlapping Fidelity export neither duplicates rows nor posts them twice', async () => {
	const {session, brokerage} = setup();
	const first = [fidelityRow('03/02/2026', 'INVENTED EMPLOYER MATCH', '150.00')];
	await stage(session, fidelityFile(first), brokerage, '2026-03-01', '2026-03-15');
	const events = session.ledger.events.length;
	await stage(session, fidelityFile([...first, fidelityRow('03/20/2026', 'INVENTED LATER DEPOSIT', '20.00')]), brokerage, '2026-03-01', '2026-03-31');
	assert.equal(effective(session.ledger, 'INVENTED EMPLOYER MATCH').length, 1, 'the overlapping row matches the existing one');
	assert.equal(session.ledger.events.filter(event => event.eventType === 'posting-status-correction').length, 2, 'only the new row gets a confirmation');
	assert.ok(session.ledger.events.length > events);
	assert.equal(effective(session.ledger, 'INVENTED EMPLOYER MATCH')[0].lifecycleStatus, 'posted');
	assert.equal(validateLedger(session.ledger), true);
});

test('other providers keep their dates: a SoFi row with no status stays unknown, even when its description names Fidelity', async () => {
	const {session, checking} = setup();
	await stage(session, sofiFile(['2026-03-04,INVENTED FIDELITY TRANSFER,Transfer,-40.00,960.00,']), checking, '2026-03-01', '2026-03-31');
	const [row] = effective(session.ledger, 'INVENTED FIDELITY TRANSFER');
	assert.deepEqual([row.lifecycleStatus, row.postedDate], ['unknown', null]);
	assert.equal(session.lastImportPostedCount, 0);
	assert.equal(fidelityActivityIds(session.ledger).has(row.activityId), false, 'only the import format identifies Fidelity');
});

test('the inline review confirms an unknown posting status with a chosen date, as one undoable step', async () => {
	const {session, checking} = setup();
	await stage(session, sofiFile(['2026-03-04,INVENTED HARDWARE STORE,Purchase,-40.00,960.00,']), checking, '2026-03-01', '2026-03-31');
	const [row] = effective(session.ledger, 'INVENTED HARDWARE STORE');
	const steps = session.stagedHistory.length;
	session.quickClassify({activityId:row.activityId, activityKind:'unclassified', postedDate:'2026-03-06', rationale:'Invented bank statement shows it posted.'});
	const [after] = effective(session.ledger, 'INVENTED HARDWARE STORE');
	assert.deepEqual([after.lifecycleStatus, after.postedDate, after.effectiveDate, after.activityKind], ['posted', '2026-03-06', '2026-03-04', 'unclassified'],
		'keeping the type adds no classification; the transaction date is unchanged');
	assert.equal(session.stagedHistory.length, steps + 1);
	assert.throws(() => session.quickClassify({activityId:row.activityId, activityKind:'dividend', rationale:'x'}), error => error.code === 'unsupported-classification');
	session.undoLastStagedChange();
	assert.equal(effective(session.ledger, 'INVENTED HARDWARE STORE')[0].lifecycleStatus, 'unknown');
});
