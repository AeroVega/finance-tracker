import test from 'node:test';
import assert from 'node:assert/strict';
import {validateLedger, getEffectiveActivities, applyFinancialEvents, summarizeLedger} from '../js/canonical-import.mjs';
import {transferMatches, transferCandidates, getWorkspaceActivity} from '../js/canonical-workspace-model.mjs';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';
import {planningLedger} from './helpers/planning-fixture.mjs';

// Invented rows across three accounts. Transfers named by a rule, unclassified
// look-alikes, one amount two rows could claim, and rows outside the rules.
const {ledger:base} = planningLedger({accounts:[{key:'checking', type:'checking'}, {key:'savings', type:'savings'}, {key:'card', type:'credit-card'}],
  coverage:{checking:{'2026-09':'2026-09-30'}, savings:{'2026-09':'2026-09-30'}, card:{'2026-09':'2026-09-30'}},
  rows:[
    // A clean pair: a transfer out of checking and an unclassified deposit into savings, a day later.
    {account:'checking', date:'2026-09-03', amount:'-500.00', description:'INVENTED TRANSFER TO SAVINGS', kind:'transfer'},
    {account:'savings', date:'2026-09-04', amount:'500.00', description:'INVENTED DEPOSIT FROM CHECKING'},
    // Two unclassified rows with opposite amounts: the amount alone never pairs them.
    {account:'checking', date:'2026-09-08', amount:'-42.00', description:'INVENTED HARDWARE STORE'},
    {account:'card', date:'2026-09-09', amount:'42.00', description:'INVENTED CARD CREDIT'},
    // Ambiguous: one card payment out of checking, two card credits of the same amount.
    {account:'checking', date:'2026-09-15', amount:'-120.00', description:'INVENTED CARD PAYMENT', kind:'transfer'},
    {account:'card', date:'2026-09-16', amount:'120.00', description:'INVENTED PAYMENT THANK YOU A'},
    {account:'card', date:'2026-09-18', amount:'120.00', description:'INVENTED PAYMENT THANK YOU B'},
    // Too far apart: 8 days.
    {account:'checking', date:'2026-09-20', amount:'-75.00', description:'INVENTED LATE TRANSFER', kind:'transfer'},
    {account:'savings', date:'2026-09-28', amount:'75.00', description:'INVENTED LATE DEPOSIT'},
  ]});
const find = (ledger, text) => getEffectiveActivities(ledger).find(activity => activity.sourceDescription === text);
const descriptions = side => side.sourceDescription;
function session(ledger = base) {
  const value = new CanonicalWorkspaceSession({storage:{lifecycle:null}, online:() => true});
  value.preview(ledger);
  return value;
}

test('suggestions follow the transfer candidate rules, show both sides, and never rest on the amount alone', () => {
  const {pairs, choices} = transferMatches(base);
  assert.deepEqual(pairs.map(pair => [descriptions(pair.outgoing), descriptions(pair.incoming), pair.days]),
    [['INVENTED TRANSFER TO SAVINGS', 'INVENTED DEPOSIT FROM CHECKING', 1]]);
  const [pair] = pairs;
  assert.equal(pair.outgoing.amountText, '-500.00'); assert.equal(pair.incoming.amountText, '500.00');
  assert.match(pair.outgoing.accountName, /checking/); assert.match(pair.incoming.accountName, /savings/);
  // The existing per-row candidate rule agrees with the pair.
  const out = find(base, 'INVENTED TRANSFER TO SAVINGS');
  assert.deepEqual(transferCandidates(base, out.activityId, pair.incoming.accountId).map(item => item.activityId), [pair.incoming.activityId]);
  const all = [...pairs.flatMap(item => [item.outgoing, item.incoming]), ...choices.flatMap(item => [item.outgoing, ...item.candidates])].map(descriptions);
  assert.equal(all.includes('INVENTED HARDWARE STORE'), false, 'two unclassified rows are never paired by amount alone');
  assert.equal(all.includes('INVENTED LATE TRANSFER'), false, 'more than 7 days apart is not a match');
});

test('a row with two possible partners waits under Choose a match, nearest date first', () => {
  const {choices} = transferMatches(base);
  assert.deepEqual(choices.map(choice => [descriptions(choice.outgoing), choice.candidates.map(descriptions)]),
    [['INVENTED CARD PAYMENT', ['INVENTED PAYMENT THANK YOU A', 'INVENTED PAYMENT THANK YOU B']]]);
  assert.deepEqual(choices[0].candidates.map(candidate => candidate.days), [1, 3]);
});

test('a partner that two rows could claim is ambiguous for both', () => {
  const {ledger} = planningLedger({accounts:[{key:'checking', type:'checking'}, {key:'savings', type:'savings'}],
    coverage:{checking:{'2026-09':'2026-09-30'}, savings:{'2026-09':'2026-09-30'}},
    rows:[
      {account:'checking', date:'2026-09-03', amount:'-50.00', description:'INVENTED MOVE ONE', kind:'transfer'},
      {account:'checking', date:'2026-09-05', amount:'-50.00', description:'INVENTED MOVE TWO', kind:'transfer'},
      {account:'savings', date:'2026-09-04', amount:'50.00', description:'INVENTED ARRIVAL'},
    ]});
  const {pairs, choices} = transferMatches(ledger);
  assert.equal(pairs.length, 0);
  assert.deepEqual(choices.map(choice => descriptions(choice.outgoing)), ['INVENTED MOVE ONE', 'INVENTED MOVE TWO']);
});

test('a named other account limits the match to rows in that account', () => {
  const {ledger} = planningLedger({accounts:[{key:'checking', type:'checking'}, {key:'savings', type:'savings'}, {key:'card', type:'credit-card'}],
    coverage:{checking:{'2026-09':'2026-09-30'}, savings:{'2026-09':'2026-09-30'}, card:{'2026-09':'2026-09-30'}},
    rows:[
      {account:'checking', date:'2026-09-03', amount:'-60.00', description:'INVENTED TO SAVINGS', kind:'transfer'},
      {account:'savings', date:'2026-09-04', amount:'60.00', description:'INVENTED SAVINGS ARRIVAL'},
      {account:'card', date:'2026-09-04', amount:'60.00', description:'INVENTED CARD ARRIVAL'},
    ]});
  assert.equal(transferMatches(ledger).choices.length, 1, 'without a named account both arrivals are possible');
  const out = find(ledger, 'INVENTED TO SAVINGS'), savings = find(ledger, 'INVENTED SAVINGS ARRIVAL').accountId;
  const named = applyFinancialEvents(ledger, [{type:'transfer-account', activityId:out.activityId, counterpartyAccountId:savings, commandId:'invented-name', evidence:{rationale:'Invented.'}}],
    {now:'2026-11-20T12:00:00.000Z', idFactory:() => '00000000-0000-4000-8000-00000000ffff'});
  assert.deepEqual(transferMatches(named).pairs.map(pair => descriptions(pair.incoming)), ['INVENTED SAVINGS ARRIVAL']);
});

test('linking pairs stages classification and transfer-link events as one undoable step, and both sides leave Needs review', () => {
  const s = session();
  const [pair] = transferMatches(s.ledger).pairs;
  const {choices:[choice]} = transferMatches(s.ledger);
  assert.equal(s.linkTransfers([{outgoingActivityId:pair.outgoing.activityId, incomingActivityId:pair.incoming.activityId},
    {outgoingActivityId:choice.outgoing.activityId, incomingActivityId:choice.candidates[1].activityId}]), 2);
  assert.equal(s.stagedHistory.length, 1, 'one undoable step for every pair');
  assert.equal(s.dirty, true, 'staged, not saved');
  const out = find(s.ledger, 'INVENTED TRANSFER TO SAVINGS'), into = find(s.ledger, 'INVENTED DEPOSIT FROM CHECKING');
  assert.equal(out.transferCounterpartyActivityId, into.activityId);
  assert.equal(into.activityKind, 'transfer');
  assert.equal(find(s.ledger, 'INVENTED PAYMENT THANK YOU B').transferCounterpartyActivityId, find(s.ledger, 'INVENTED CARD PAYMENT').activityId);
  assert.equal(find(s.ledger, 'INVENTED PAYMENT THANK YOU A').transferGroupId, null, 'the row not chosen is left alone');
  for (const row of [out, into]) assert.deepEqual(getWorkspaceActivity(s.ledger, row.activityId).activity.reviewReasons, []);
  assert.match(s.ledger.events.at(-1).evidence.rationale, /^Linked in Match transfers: opposite amounts in two accounts, 3 days apart\.$/);
  // A transfer is neither income nor spending, before and after.
  const scope = {start:'2026-09-01', end:'2026-09-30', currency:'USD'};
  assert.equal(summarizeLedger(s.ledger, scope).income, summarizeLedger(base, scope).income);
  assert.equal(validateLedger(s.ledger), true);
  s.undoLastStagedChange();
  assert.deepEqual(s.ledger, base);
});

test('a pair that is no longer suggested, or a row used twice, is refused and nothing links', () => {
  const s = session();
  const [pair] = transferMatches(s.ledger).pairs;
  const ids = {outgoingActivityId:pair.outgoing.activityId, incomingActivityId:pair.incoming.activityId};
  const unavailable = error => error.code === 'transfer-pair-unavailable';
  assert.throws(() => s.linkTransfers([ids, ids]), unavailable);
  const late = find(base, 'INVENTED LATE TRANSFER'), lateIn = find(base, 'INVENTED LATE DEPOSIT');
  assert.throws(() => s.linkTransfers([{outgoingActivityId:late.activityId, incomingActivityId:lateIn.activityId}]), unavailable);
  assert.throws(() => s.linkTransfers([]), unavailable);
  assert.deepEqual(s.ledger, base);
  s.linkTransfers([ids]);
  assert.throws(() => s.linkTransfers([ids]), unavailable, 'a linked pair is not suggested again');
});
