// An invented ledger with review decisions: two overlapping exports, one repeated
// purchase kept separate, that decision reversed, then matched, and a second
// purchase kept separate. IDs and times are fixed, so every build is identical.
import {applyFinancialEvent, applyReviewDecision, createLedger, prepareCanonicalImport,
	registerAccount, reverseReviewDecision} from '../../js/canonical-import.mjs';

export function reviewOptions() {
	let next = 0;
	return {now:() => '2026-11-06T00:00:00.000Z', idFactory:() => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`};
}

export const classify = (ledger, activityId, options) => applyFinancialEvent(ledger,
	{type:'classification', activityId, activityKind:'spending', categoryId:'example-category', commandId:activityId}, options);

const row = rowOrdinal => ({sourceAccountKey:'default', sourceFields:{Description:'EXAMPLE SHOP', Amount:'-12.34'}, rowOrdinal, physicalLine:rowOrdinal + 1,
	sourceDescription:'EXAMPLE SHOP', normalizedDescription:'example shop', sourceAction:'Card purchase', sourceRecordId:null, amountText:'-12.34',
	currency:null, effectiveDate:'2026-01-15', postedDate:null, settlementDate:null, lifecycleStatus:'posted', valid:true, errorCode:null});

function importRows(ledger, rows, fileFingerprint, options) {
	const {accountId} = ledger.accounts[0];
	return prepareCanonicalImport(ledger, {syntheticOnly:true,
		parsed:{sourceFormat:'sofi-csv-v1', institutionId:'sofi', fileFingerprint, rowsSeen:rows.length + 1, ignoredCount:0, records:rows, sourceAccountKeys:['default'], sourceCoverage:null},
		accountMappings:{default:accountId},
		coverageByAccount:{[accountId]:{start:'2026-01-01', end:'2026-02-28', provenance:'user-confirmed'}}}, options).ledger;
}

/** Two observations awaiting review: rows that repeat one already imported purchase. */
export function unreviewedLedger(options) {
	let ledger = registerAccount(createLedger(options), {institutionId:'sofi', name:'Invented account', currency:'USD', accountType:'checking'}, options);
	ledger = importRows(ledger, [row(1)], 'invented-first', options);
	ledger = classify(ledger, ledger.activities[0].activityId, options);
	return importRows(ledger, [row(1), row(2)], 'invented-overlap', options);
}

export function reviewDecisionLedger() {
	const options = reviewOptions();
	let ledger = unreviewedLedger(options);
	const [first, second] = ledger.observations.filter(observation => observation.disposition === 'review').map(observation => observation.observationId);
	ledger = applyReviewDecision(ledger, {observationId:first, action:'keep-separate'}, options);
	ledger = reverseReviewDecision(ledger, {reviewDecisionId:ledger.reviewDecisions.at(-1).reviewDecisionId, rationale:'Invented mistaken split'}, options);
	ledger = applyReviewDecision(ledger, {observationId:first, action:'match', activityId:ledger.activities[0].activityId}, options);
	return applyReviewDecision(ledger, {observationId:second, action:'keep-separate'}, options);
}
