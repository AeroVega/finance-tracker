import test from 'node:test';
import assert from 'node:assert/strict';
import {getEffectiveActivities} from '../js/canonical-import.mjs';
import {CanonicalWorkspaceSession} from '../js/canonical-workspace-session.mjs';
import {planningLedger} from './helpers/planning-fixture.mjs';

// Invented rows only.
const {ledger:base} = planningLedger({accounts:[{key:'checking', type:'checking'}],
	coverage:{checking:{'2026-09':'2026-09-30'}},
	rows:[{account:'checking', date:'2026-09-03', amount:'-42.00', description:'INVENTED CORNER MARKET'}]});
const row = getEffectiveActivities(base).find(activity => activity.sourceDescription === 'INVENTED CORNER MARKET');

test('the unsaved-changes list names each staged step, oldest first, and follows undo', () => {
	const session = new CanonicalWorkspaceSession({storage:{lifecycle:null}, online:() => true});
	session.preview(base);
	assert.deepEqual(session.stagedChanges(), []);
	session.quickClassify({activityId:row.activityId, activityKind:'spending', categoryId:'groceries', rationale:'Invented market run.'});
	session.manageCategories({type:'define', label:'Invented hobbies', direction:'spending'}, '2026-09');
	session.manageRules({type:'define', descriptionContains:'corner market', activityKind:'spending', categoryId:'groceries'});
	const steps = session.stagedChanges();
	assert.deepEqual(steps.map(step => step.title), ['Changed a transaction', 'Changed a category', 'Changed a rule']);
	assert.deepEqual(steps[0].details, ['INVENTED CORNER MARKET (Invented checking): Invented market run.']);
	assert.deepEqual(steps[1].details, ['Added category "Invented hobbies"']);
	assert.deepEqual(steps[2].details, ['Added the rule for "corner market"']);
	session.undoLastStagedChange();
	assert.deepEqual(session.stagedChanges().map(step => step.title), ['Changed a transaction', 'Changed a category']);
});
