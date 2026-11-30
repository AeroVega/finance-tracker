import test from 'node:test';
import assert from 'node:assert/strict';
import {createLedger, registerAccount, prepareCanonicalImport, validateLedger} from '../js/canonical-import.mjs';
import {CURRENCY_EXPONENTS} from '../js/import-reconciliation.mjs';
import {ruleCatalog, amountMatches, movedRuleOrder, amountInput} from '../js/rule-catalog.mjs';
import {applyRuleEvents, ruleTargets} from '../js/rule-records.mjs';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';

// Invented accounts, one per supported currency, each with the same invented
// descriptions at four sizes. Amounts use each currency's own decimal places.
const CURRENCIES = Object.keys(CURRENCY_EXPONENTS);
const decimal = (whole, currency) => CURRENCY_EXPONENTS[currency] ? `${whole}.${'0'.repeat(CURRENCY_EXPONENTS[currency])}` : String(whole);
let n = 0;
const options = {now:'2026-11-20T12:00:00.000Z', idFactory:() => `00000000-0000-4000-a000-${String(++n).padStart(12, '0')}`};
function currencyLedger() {
	let ledger = createLedger(options);
	for (const currency of CURRENCIES) {
		ledger = registerAccount(ledger, {institutionId:'sofi', displayName:`Invented ${currency} account`, currency, accountType:'checking'}, options);
		const accountId = ledger.accounts.at(-1).accountId;
		const rows = [10, 25, 50, 100].map((size, i) => ({amount:`-${decimal(size, currency)}`, description:`INVENTED COFFEE ${currency} ${size}`, date:`2026-09-0${i + 1}`}));
		const parsed = {sourceFormat:'sofi-csv-v1', institutionId:'sofi', fileFingerprint:`invented-${currency}`, rowsSeen:rows.length, ignoredCount:0, sourceAccountKeys:['default'],
			records:rows.map((row, i) => ({sourceAccountKey:'default', sourceFields:{Amount:row.amount, Row:`${currency}-${i}`}, rowOrdinal:i + 1, physicalLine:i + 2,
				sourceDescription:row.description, normalizedDescription:row.description.toLowerCase(), sourceAction:'Payment', sourceRecordId:null,
				amountText:row.amount, currency, effectiveDate:row.date, postedDate:row.date, settlementDate:null, lifecycleStatus:'posted', valid:true, errorCode:null}))};
		ledger = prepareCanonicalImport(ledger, {syntheticOnly:true, parsed, accountMappings:{default:accountId},
			coverageByAccount:{[accountId]:{start:'2026-09-01', end:'2026-09-30', provenance:'user-confirmed'}}}, options).ledger;
	}
	return ledger;
}
const base = currencyLedger();
const apply = (ledger, ...commands) => applyRuleEvents(ledger, commands.map((command, i) => ({commandId:`amount-rule-${++n}-${i}`, ...command})), options);
const define = (amountCondition, extra = {}) => ({type:'define', descriptionContains:'invented coffee', activityKind:'spending', categoryId:'dining', amountCondition, ...extra});
const matched = (ledger, ruleId) => (ruleTargets(ledger).get(ruleId) ?? []).map(activity => activity.sourceDescription).sort();
const code = expected => error => error.code === expected;
const sizes = (currency, list) => list.map(size => `INVENTED COFFEE ${currency} ${size}`).sort();

for (const currency of CURRENCIES) {
	test(`amount conditions compare sizes in ${currency}, and only in ${currency}`, () => {
		const cases = [
			[{comparison:'exactly', amount:decimal(25, currency)}, [25]],
			// The same value written at another scale is the same amount.
			[{comparison:'exactly', amount:`25${CURRENCY_EXPONENTS[currency] ? '.0' : ''}`}, [25]],
			[{comparison:'more-than', amount:decimal(25, currency)}, [50, 100]],
			[{comparison:'less-than', amount:decimal(25, currency)}, [10]],
			// Between includes both ends.
			[{comparison:'between', amount:decimal(25, currency), maxAmount:decimal(50, currency)}, [25, 50]],
		];
		for (const [condition, expected] of cases) {
			const ledger = apply(base, define({currency, maxAmount:null, ...condition}));
			const [rule] = ruleCatalog(ledger).rules;
			assert.deepEqual(matched(ledger, rule.ruleId), sizes(currency, expected), `${condition.comparison} ${condition.amount} ${currency}`);
		}
	});
}

test('an amount condition never converts or compares unlike currencies, and an unknown amount never matches', () => {
	const condition = {comparison:'more-than', currency:'USD', amount:'1', maxAmount:null};
	assert.equal(amountMatches(condition, '-100.00', 'USD'), true);
	assert.equal(amountMatches(condition, '-100.00', 'EUR'), false, 'the same number in another currency is not compared');
	assert.equal(amountMatches(condition, null, 'USD'), false);
	assert.equal(amountMatches(null, null, 'USD'), true, 'no condition means any amount');
	assert.equal(amountMatches({comparison:'exactly', currency:'USD', amount:'25', maxAmount:null}, '25.00', 'USD'), true, 'money in compares by size too');
});

test('amount conditions are validated, and a typed amount drops only a dollar sign, commas and spaces', () => {
	for (const bad of [{comparison:'more-than', currency:'USD', amount:'-5', maxAmount:null}, {comparison:'between', currency:'USD', amount:'50', maxAmount:'20'},
		{comparison:'between', currency:'USD', amount:'5', maxAmount:null}, {comparison:'exactly', currency:'usd', amount:'5', maxAmount:null},
		{comparison:'around', currency:'USD', amount:'5', maxAmount:null}]) {
		assert.throws(() => apply(base, define(bad)), code('invalid-rule-amount'), JSON.stringify(bad));
	}
	const ledger = apply(base, define({comparison:'exactly', currency:'USD', amount:'25.00', maxAmount:null}));
	const stored = structuredClone(ledger); stored.ruleEvents[0].amountCondition.extra = true;
	assert.throws(() => validateLedger(stored), code('invalid-rule-amount'), 'a stored condition with an extra field is refused');
	const nulled = structuredClone(ledger); nulled.ruleEvents[0].amountCondition = null;
	assert.throws(() => validateLedger(nulled), code('invalid-rule-amount'), 'a stored record states a condition or omits the field');
	assert.deepEqual(['$1,250.50', ' 12 ', '0.5', '-3', '1e3', ''].map(amountInput), ['1250.50', '12', '0.5', null, null, null]);
});

test('a rule without an amount keeps the record shape written before amount conditions', () => {
	const ledger = apply(base, {type:'define', descriptionContains:'invented coffee', activityKind:'spending', categoryId:'dining'});
	assert.equal(Object.hasOwn(ledger.ruleEvents[0], 'amountCondition'), false);
	assert.equal(ruleCatalog(ledger).rules[0].amountCondition, null);
	assert.equal(matched(ledger, ruleCatalog(ledger).rules[0].ruleId).length, CURRENCIES.length * 4);
	// Deleting restates the condition, so the record reads on its own.
	const withAmount = apply(base, define({comparison:'less-than', currency:'EUR', amount:'20', maxAmount:null}));
	const [rule] = ruleCatalog(withAmount).rules;
	const deleted = apply(withAmount, {type:'delete', ruleId:rule.ruleId});
	assert.deepEqual(deleted.ruleEvents.at(-1).amountCondition, rule.amountCondition);
	assert.equal(validateLedger(deleted), true);
});

test('the first usable rule that matches still wins with amount conditions, and filing records the amount', () => {
	const ledger = apply(base, define({comparison:'more-than', currency:'USD', amount:'40', maxAmount:null}, {categoryId:'shopping'}),
		{type:'define', descriptionContains:'invented coffee usd', activityKind:'spending', categoryId:'dining'});
	const [large, all] = ruleCatalog(ledger).rules;
	assert.deepEqual(matched(ledger, large.ruleId), sizes('USD', [50, 100]));
	assert.deepEqual(matched(ledger, all.ruleId), sizes('USD', [10, 25]), 'the later rule gets only what the earlier one leaves');
	const session = new CanonicalWorkspaceSession({storage:{lifecycle:null}, online:() => true});
	session.preview(ledger);
	session.applyRules([large.ruleId]);
	assert.equal(session.ledger.events.at(-1).evidence.rationale, 'Filed by rule: description contains "invented coffee" and the amount is more than 40 USD.');
});

test('a move works on the full run order and never sorts it', () => {
	const order = ['r1', 'r2', 'r3', 'r4', 'r5'];
	assert.deepEqual(movedRuleOrder(order, 'r4', 'top'), ['r4', 'r1', 'r2', 'r3', 'r5']);
	assert.deepEqual(movedRuleOrder(order, 'r2', 'bottom'), ['r1', 'r3', 'r4', 'r5', 'r2']);
	assert.deepEqual(movedRuleOrder(order, 'r3', 'up'), ['r1', 'r3', 'r2', 'r4', 'r5']);
	assert.deepEqual(movedRuleOrder(order, 'r3', 'down'), ['r1', 'r2', 'r4', 'r3', 'r5']);
	// A filter that shows only r1 and r5: dropping r5 before r1 passes the hidden rules.
	assert.deepEqual(movedRuleOrder(order, 'r5', {before:'r1'}), ['r5', 'r1', 'r2', 'r3', 'r4']);
	assert.deepEqual(movedRuleOrder(order, 'r1', {after:'r5'}), ['r2', 'r3', 'r4', 'r5', 'r1']);
	assert.equal(movedRuleOrder(order, 'r1', 'top'), null, 'a move that changes nothing records nothing');
	assert.equal(movedRuleOrder(order, 'r5', 'down'), null);
	assert.throws(() => movedRuleOrder(order, 'r9', 'top'), code('unknown-rule'));
	assert.throws(() => movedRuleOrder(order, 'r1', {before:'r9'}), code('invalid-rule-order'));
});
