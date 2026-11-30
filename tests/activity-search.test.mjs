import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceViewReader} from '../js/canonical-workspace-model.mjs';
import {compareAbsoluteDecimals} from '../js/import-reconciliation.mjs';
import {createSyntheticFinancialYear} from '../js/synthetic-financial-year.mjs';

// Invented data only. Date and amount search in Activity and how they combine
// with the other filters. See docs/DESIGN.md#activity.
const recipe = await createSyntheticFinancialYear();
const reader = () => createWorkspaceViewReader(recipe.ledger);
const all = (r, options) => r.view({limit:1000, ...options});
const shownDate = row => row.reportingDate ?? row.effectiveDate;
const usd = (comparison, amount, maxAmount = null) => ({comparison, currency:'USD', amount, maxAmount});

test('a date search keeps rows whose shown date is in an inclusive range, with open ends', () => {
	const r = reader(), every = all(r, {});
	const january = all(r, {dateFrom:'2025-01-01', dateTo:'2025-01-31'});
	assert.ok(january.filteredCount > 0);
	assert.ok(january.rows.every(row => shownDate(row) >= '2025-01-01' && shownDate(row) <= '2025-01-31'));
	assert.equal(january.filteredCount, every.rows.filter(row => shownDate(row)?.startsWith('2025-01')).length);
	const day = every.rows.find(row => shownDate(row)).reportingDate;
	const on = all(r, {dateFrom:day, dateTo:day});
	assert.ok(on.filteredCount > 0 && on.rows.every(row => shownDate(row) === day), 'On is a one-day range that includes the day');
	const from = all(r, {dateFrom:'2025-12-01'}), through = all(r, {dateTo:'2025-01-31'});
	assert.ok(from.rows.every(row => shownDate(row) >= '2025-12-01'));
	assert.equal(through.filteredCount, january.filteredCount + every.rows.filter(row => shownDate(row) && shownDate(row) < '2025-01-01').length);
	assert.throws(() => all(r, {dateFrom:'2025-02-01', dateTo:'2025-01-01'}), /invalid-workspace-options/);
	assert.throws(() => all(r, {dateFrom:'2025-02-30'}), /invalid-workspace-options/);
});

test('an amount search compares sizes in the row currency, includes both ends of Between, and leaves unknown amounts out', () => {
	const r = reader(), every = all(r, {}).rows;
	const known = every.filter(row => row.amountText !== null);
	const size = row => row.amountText.replace('-', '');
	const target = known.find(row => row.amountText.startsWith('-'));
	const exactly = all(r, {amount:usd('exactly', size(target))});
	assert.ok(exactly.rows.some(row => row.activityId === target.activityId));
	assert.ok(exactly.rows.every(row => compareAbsoluteDecimals(row.amountText, size(target)) === 0), 'money in and out of the same size both match');
	const between = all(r, {amount:usd('between', '100', '400')});
	assert.ok(between.rows.some(row => size(row) === '400.00'), 'the upper end is included');
	assert.ok(between.rows.every(row => compareAbsoluteDecimals(row.amountText, '100') >= 0 && compareAbsoluteDecimals(row.amountText, '400') <= 0));
	assert.equal(all(r, {amount:usd('more-than', '400')}).rows.some(row => size(row) === '400.00'), false, 'More than excludes the amount itself');
	const less = all(r, {amount:usd('less-than', '10')});
	assert.ok(less.rows.every(row => row.amountText !== null && compareAbsoluteDecimals(row.amountText, '10') < 0));
	assert.equal(all(r, {amount:{...usd('more-than', '0'), currency:'EUR'}}).filteredCount, 0, 'no conversion: a EUR search never matches USD rows');
	assert.throws(() => all(r, {amount:usd('between', '50', '10')}), /invalid-workspace-options/);
});

test('date and amount search combine with text, type, category and status filters, and never change the period summary', () => {
	const r = reader(), period = all(r, {month:'2025-01'});
	const combined = all(r, {month:'', query:'grocer', types:['spending'], dateFrom:'2025-01-01', dateTo:'2025-03-31', amount:usd('more-than', '1')});
	assert.ok(combined.filteredCount > 0);
	assert.ok(combined.rows.every(row => /grocer/i.test(row.sourceDescription) && row.typeGroup === 'spending' && shownDate(row) <= '2025-03-31'));
	// Facet counts follow the search, including its dates and amount, but not the other facets.
	const facets = all(r, {month:'', query:'grocer', dateFrom:'2025-01-01', dateTo:'2025-03-31', amount:usd('more-than', '1')}).facets;
	assert.equal(facets.total, all(r, {month:'', query:'grocer', dateFrom:'2025-01-01', dateTo:'2025-03-31', amount:usd('more-than', '1')}).filteredCount);
	assert.equal(all(r, {month:'2025-01'}).summary.length, period.summary.length);
	assert.deepEqual(all(r, {month:'2025-01'}).summary, period.summary, 'reading a second scope leaves the period view intact');
});

test('the reader keeps two account and period scopes, so a lifetime search does not rebuild the period view', () => {
	const r = reader();
	const first = all(r, {month:'2025-01'});
	all(r, {month:'', query:'utility'});
	const again = all(r, {month:'2025-01'});
	assert.deepEqual(again.summary, first.summary);
	assert.equal(again.totalCount, first.totalCount);
	// A third scope evicts the oldest; reading it again still gives the same detached result.
	all(r, {month:'2025-02'});
	assert.deepEqual(all(r, {month:'', query:'utility'}).rows.map(row => row.activityId), all(reader(), {month:'', query:'utility'}).rows.map(row => row.activityId));
});
