import test from 'node:test';
import assert from 'node:assert/strict';
import {validateLedger, getEffectiveActivities} from '../js/canonical-import.mjs';
import {categoryCatalog, CATEGORY_COLORS, automaticCategoryColor} from '../js/category-catalog.mjs';
import {applyCategoryEvents} from '../js/category-records.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';

const recipe = await createSyntheticFinancialYear();
let n = 0;
const options = {now:'2026-11-20T12:00:00.000Z', idFactory:() => `00000000-0000-4000-9100-${String(++n).padStart(12, '0')}`};
const apply = (ledger, ...commands) => applyCategoryEvents(ledger, commands.map((command, i) => ({commandId:`color-${++n}-${i}`, ...command})), options);
const code = expected => error => error.code === expected;

test('every category has a stable automatic color, and a subcategory follows its parent', () => {
	const catalog = categoryCatalog(recipe.ledger);
	for (const item of catalog.categories) assert.ok(CATEGORY_COLORS.includes(catalog.colorOf(item.id)), item.id);
	assert.equal(catalog.colorOf('groceries'), automaticCategoryColor('groceries'), 'the automatic color depends on the ID alone');
	assert.equal(categoryCatalog(structuredClone(recipe.ledger)).colorOf('groceries'), catalog.colorOf('groceries'), 'the same on every open');
	const ledger = apply(recipe.ledger, {type:'define', label:'Farmers market', direction:'spending', parentId:'groceries'});
	assert.equal(categoryCatalog(ledger).colorOf('farmers-market'), catalog.colorOf('groceries'));
	assert.ok(CATEGORY_COLORS.includes(catalog.colorOf('some-deleted-or-unknown-id')), 'any ID, even an unknown one, has a color');
});

test('a chosen color is an optional record field; records without one keep their exact shape', () => {
	const plain = apply(recipe.ledger, {type:'define', label:'Pets', direction:'spending'});
	assert.equal(Object.hasOwn(plain.categoryEvents[0], 'color'), false, 'automatic is the absence of a color');
	const colored = apply(plain, {type:'define', categoryId:'pets', label:'Pets', direction:'spending', color:'violet'});
	assert.equal(colored.categoryEvents.at(-1).color, 'violet');
	assert.equal(categoryCatalog(colored).get('pets').color, 'violet');
	assert.equal(categoryCatalog(colored).colorOf('pets'), 'violet');
	const child = apply(colored, {type:'define', label:'Pet food', direction:'spending', parentId:'pets'});
	assert.equal(categoryCatalog(child).colorOf('pet-food'), 'violet', 'a subcategory without its own color follows the chosen one');
	// A define states the whole category: an edit without a color goes back to automatic.
	const reset = apply(colored, {type:'define', categoryId:'pets', label:'Pets', direction:'spending'});
	assert.equal(categoryCatalog(reset).get('pets').color, null);
	assert.equal(validateLedger(reset), true);
	// A built-in category can take a color too, and keeps its ID and transactions.
	const used = getEffectiveActivities(recipe.ledger).filter(activity => activity.categoryId === 'dining').length;
	const dining = apply(recipe.ledger, {type:'define', categoryId:'dining', label:'Dining', direction:'spending', color:'orange'});
	assert.equal(categoryCatalog(dining).colorOf('dining'), 'orange');
	assert.equal(getEffectiveActivities(dining).filter(activity => activity.categoryId === 'dining').length, used);
});

test('colors outside the palette, and a color on a deletion, are refused', () => {
	assert.throws(() => apply(recipe.ledger, {type:'define', label:'Pets', direction:'spending', color:'#ff0000'}), code('invalid-category-event'));
	const ledger = apply(recipe.ledger, {type:'define', label:'Pets', direction:'spending', color:'teal'});
	const stored = structuredClone(ledger); stored.categoryEvents[0].color = 'chartreuse';
	assert.throws(() => validateLedger(stored), code('invalid-category-event'));
	const deleted = apply(ledger, {type:'delete', categoryId:'pets'});
	assert.equal(Object.hasOwn(deleted.categoryEvents.at(-1), 'color'), false, 'a deletion does not restate the color');
	const colorDeleted = structuredClone(deleted); colorDeleted.categoryEvents.at(-1).color = 'teal';
	assert.throws(() => validateLedger(colorDeleted), code('invalid-category-event'));
	// Retrying the same command is a no-op; the same command with another color conflicts.
	const command = {type:'define', label:'Garden', direction:'spending', color:'green', commandId:'invented-garden'};
	const once = applyCategoryEvents(recipe.ledger, [command], options);
	assert.deepEqual(applyCategoryEvents(once, [command], options), once);
	assert.throws(() => applyCategoryEvents(once, [{...command, color:'gold'}], options), code('category-command-conflict'));
});
