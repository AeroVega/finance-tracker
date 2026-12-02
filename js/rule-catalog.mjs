/* Rules file transactions the way mail rules file messages. A rule has a
   condition (the description contains some text, optionally in chosen
   accounts and within an amount range in one currency) and an action (a type
   and an optional category). Rules run in order and the first match wins.
   Records are an optional, append-only `ruleEvents` collection in the
   canonical ledger. See docs/RULES.md.

   A rule record never changes a transaction. Applying a rule appends ordinary
   classification and category events, and only to transactions that still
   need review (js/rule-records.mjs). The app no longer makes or lists the older
   rules made by a category correction. Saved ones stay in the activity events,
   and a saved `legacy-rule-retirement` record still stops one for transactions
   imported after it, so past transactions keep the category it gave them. */
import {fail} from './app-error.mjs';
import {exactSignedDecimal, compareAbsoluteDecimals} from './import-reconciliation.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const RULE_KINDS = Object.freeze(['spending', 'income', 'transfer', 'refund']);
export const CONTAINS_MAX = 100;
const COMMON = ['eventId', 'eventType', 'commandId', 'recordedAt', 'appendOnly'];
const FIELDS = {
  'rule-definition': ['ruleId', 'descriptionContains', 'accountIds', 'activityKind', 'categoryId', 'counterpartyAccountId', 'enabled', 'deleted'],
  'rule-order': ['ruleIds'],
  'legacy-rule-retirement': ['ruleEventId', 'activityBoundary'],
};
// A rule-definition carries `amountCondition` only when it has one, so records
// written before amount conditions keep their exact shape.
const OPTIONAL = {'rule-definition':['amountCondition']};
export const RULE_EVENT_TYPES = Object.freeze(Object.keys(FIELDS));

export const AMOUNT_COMPARISONS = Object.freeze(['exactly', 'more-than', 'less-than', 'between']);
const AMOUNT = /^\d{1,15}(\.\d{1,8})?$/;
/** An amount condition: a comparison, a currency, an amount, and for `between` an inclusive upper amount. */
export function validAmountCondition(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 4 || !['comparison', 'currency', 'amount', 'maxAmount'].every(key => keys.includes(key))) return false;
  if (!AMOUNT_COMPARISONS.includes(value.comparison) || typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency) ||
    typeof value.amount !== 'string' || !AMOUNT.test(value.amount)) return false;
  if (value.comparison !== 'between') return value.maxAmount === null;
  return typeof value.maxAmount === 'string' && AMOUNT.test(value.maxAmount) && compareAbsoluteDecimals(value.amount, value.maxAmount) <= 0;
}
/**
 * Whether an amount meets a condition. Amounts compare by size, ignoring the
 * sign, and only in the condition's own currency: nothing is converted, and an
 * unknown amount never matches. `between` includes both ends.
 */
export function amountMatches(condition, amountText, currency) {
  if (!condition) return true;
  if (currency !== condition.currency || typeof amountText !== 'string') return false;
  const order = compareAbsoluteDecimals(amountText, condition.amount);
  if (order === null) return false;
  if (condition.comparison === 'exactly') return order === 0;
  if (condition.comparison === 'more-than') return order > 0;
  if (condition.comparison === 'less-than') return order < 0;
  return order >= 0 && compareAbsoluteDecimals(amountText, condition.maxAmount) <= 0;
}

/** A typed amount as an exact decimal: a dollar sign, thousands commas and spaces are dropped. Null when it is not an amount. */
export function amountInput(text) {
  const value = typeof text === 'string' ? text.trim().replace(/^\$/, '').replaceAll(',', '').trim() : '';
  return AMOUNT.test(value) ? value : null;
}

/** Retired correction rules: rule event ID to the activity count when it was retired. The replay reads this. */
export function legacyRuleBoundaries(ledger) {
  const boundaries = new Map();
  for (const event of ledger.ruleEvents ?? []) {
    if (event?.eventType === 'legacy-rule-retirement') boundaries.set(event.ruleEventId, event.activityBoundary);
  }
  return boundaries;
}

const ruleFields = e => ({ruleId:e.ruleId, descriptionContains:e.descriptionContains, accountIds:[...e.accountIds],
  activityKind:e.activityKind, categoryId:e.categoryId, counterpartyAccountId:e.counterpartyAccountId, enabled:e.enabled,
  amountCondition:e.amountCondition ? {...e.amountCondition} : null});

function replay(ledger, ids = new Set(), commands = new Map()) {
  const rules = new Map(), deleted = new Set(), retired = new Map();
  let order = [];
  if (ledger.ruleEvents === undefined) return {rules, order, retired};
  if (!Array.isArray(ledger.ruleEvents)) fail('invalid-rule-events');
  const seenIds = new Set(ids), seenCommands = new Set(commands.keys());
  const accounts = new Set(ledger.accounts.map(account => account.accountId));
  const legacy = new Set(ledger.events.filter(e => e.eventType === 'category-correction' && e.prospectiveRule?.enabled).map(e => e.eventId));
  for (const e of ledger.ruleEvents) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || !Object.hasOwn(FIELDS, e.eventType)) fail('invalid-rule-event');
    const keys = [...COMMON, ...FIELDS[e.eventType], ...(OPTIONAL[e.eventType] ?? []).filter(key => Object.hasOwn(e, key))];
    if (Object.keys(e).length !== keys.length || !keys.every(key => Object.hasOwn(e, key)) || !UUID.test(e.eventId) || seenIds.has(e.eventId) ||
      typeof e.commandId !== 'string' || !e.commandId.trim() || e.commandId.length > 200 || seenCommands.has(e.commandId) ||
      e.appendOnly !== true || typeof e.recordedAt !== 'string' || !Number.isFinite(Date.parse(e.recordedAt))) fail('invalid-rule-event');
    seenIds.add(e.eventId); seenCommands.add(e.commandId);
    if (e.eventType === 'rule-definition') {
      if (!UUID.test(e.ruleId) || deleted.has(e.ruleId) || typeof e.enabled !== 'boolean' || typeof e.deleted !== 'boolean') fail('invalid-rule-event');
      if (typeof e.descriptionContains !== 'string' || !e.descriptionContains.trim() || e.descriptionContains !== e.descriptionContains.trim() ||
        e.descriptionContains.length > CONTAINS_MAX) fail('rule-text-required');
      if (!Array.isArray(e.accountIds) || new Set(e.accountIds).size !== e.accountIds.length || e.accountIds.some(id => !accounts.has(id))) fail('invalid-rule-accounts');
      // Only a transfer rule names the other account, and it must exist.
      if (!RULE_KINDS.includes(e.activityKind) || (e.counterpartyAccountId !== null && (e.activityKind !== 'transfer' || !accounts.has(e.counterpartyAccountId))) ||
        // Any category ID a correction may hold, including free-text IDs from before category records.
        (e.categoryId !== null && (typeof e.categoryId !== 'string' || !e.categoryId.trim() || e.categoryId.length > 200))) fail('invalid-rule-action');
      if (Object.hasOwn(e, 'amountCondition') && !validAmountCondition(e.amountCondition)) fail('invalid-rule-amount');
      if (e.deleted) {
        // A deletion restates the rule it removes, so the record reads on its own.
        const current = rules.get(e.ruleId) ?? fail('unknown-rule');
        if (JSON.stringify(ruleFields(e)) !== JSON.stringify(current)) fail('invalid-rule-event');
        rules.delete(e.ruleId); deleted.add(e.ruleId); order = order.filter(id => id !== e.ruleId);
        continue;
      }
      if (!rules.has(e.ruleId)) order.push(e.ruleId);
      rules.set(e.ruleId, ruleFields(e));
    } else if (e.eventType === 'rule-order') {
      if (!Array.isArray(e.ruleIds) || e.ruleIds.length !== rules.size || new Set(e.ruleIds).size !== e.ruleIds.length ||
        e.ruleIds.some(id => !rules.has(id))) fail('invalid-rule-order');
      order = [...e.ruleIds];
    } else {
      if (!legacy.has(e.ruleEventId) || retired.has(e.ruleEventId) || !Number.isInteger(e.activityBoundary) ||
        e.activityBoundary < 0 || e.activityBoundary > ledger.activities.length) fail('invalid-legacy-rule-retirement');
      retired.set(e.ruleEventId, e.activityBoundary);
    }
  }
  return {rules, order, retired};
}

export function validateRuleEvents(ledger, ids, commands) {
  replay(ledger, ids, commands);
  return true;
}

const lower = value => typeof value === 'string' ? value.toLocaleLowerCase('en') : '';
/** The condition alone: the description contains the text, case ignored, in a chosen account, with an amount in range. */
export function ruleMatches(rule, activity) {
  const needle = lower(rule.descriptionContains);
  return Boolean(needle) && (!rule.accountIds.length || rule.accountIds.includes(activity.accountId)) &&
    (lower(activity.sourceDescription).includes(needle) || lower(activity.normalizedDescription).includes(needle)) &&
    amountMatches(rule.amountCondition, exactSignedDecimal(activity), activity.currency);
}
/** Whether a type fits the amount's sign: spending is money out, income and refunds are money in. */
export function kindFitsAmount(kind, amountText) {
  if (typeof amountText !== 'string' || !/^-?\d+(\.\d+)?$/.test(amountText) || /^-?0+(\.0+)?$/.test(amountText)) return false;
  const out = amountText.startsWith('-');
  return kind === 'transfer' || (kind === 'spending' ? out : !out);
}

// The amounts a condition admits, by size: [lo, hi] with open ends where the
// comparison is strict. hi null is unbounded. No condition admits every amount.
function amountRange(condition) {
  if (!condition) return {lo:'0', loOpen:false, hi:null, hiOpen:false};
  if (condition.comparison === 'exactly') return {lo:condition.amount, loOpen:false, hi:condition.amount, hiOpen:false};
  if (condition.comparison === 'more-than') return {lo:condition.amount, loOpen:true, hi:null, hiOpen:false};
  if (condition.comparison === 'less-than') return {lo:'0', loOpen:false, hi:condition.amount, hiOpen:true};
  return {lo:condition.amount, loOpen:false, hi:condition.maxAmount, hiOpen:false};
}
// Whether every amount the later condition admits, the earlier one admits too.
function amountCovers(earlier, later) {
  if (earlier && (!later || later.currency !== earlier.currency)) return false;
  const outer = amountRange(earlier), inner = amountRange(later);
  const lo = compareAbsoluteDecimals(outer.lo, inner.lo), hi = outer.hi === null ? null : inner.hi === null ? 1 : compareAbsoluteDecimals(outer.hi, inner.hi);
  return (lo < 0 || (lo === 0 && (!outer.loOpen || inner.loOpen))) &&
    (outer.hi === null || (inner.hi !== null && (hi > 0 || (hi === 0 && (!outer.hiOpen || inner.hiOpen)))));
}
const DIRECTIONS = {spending:['out'], income:['in'], refund:['in'], transfer:['in', 'out']};
/**
 * Overlaps (owner, 2026-11-27 and 2026-12-01): for each rule, the first earlier
 * usable rule that always matches first. The earlier rule's text is in the later
 * rule's text, case ignored; it covers every account the later rule covers; the
 * two types share an amount direction; and its amount range covers the later
 * rule's. Returns rule ID to that earlier rule.
 */
export function ruleOverlaps(rules, usable) {
  const overlaps = new Map(), earlier = [];
  for (const rule of rules) {
    const text = lower(rule.descriptionContains);
    const winner = earlier.find(other => text.includes(lower(other.descriptionContains)) &&
      (!other.accountIds.length || (rule.accountIds.length > 0 && rule.accountIds.every(id => other.accountIds.includes(id)))) &&
      DIRECTIONS[other.activityKind].some(direction => DIRECTIONS[rule.activityKind].includes(direction)) &&
      amountCovers(other.amountCondition, rule.amountCondition));
    if (winner) overlaps.set(rule.ruleId, winner);
    if (usable(rule)) earlier.push(rule);
  }
  return overlaps;
}

const cache = new WeakMap();
/** The ordered rules, for a validated ledger. */
export function ruleCatalog(ledger) {
  if (cache.has(ledger)) return cache.get(ledger);
  const {rules, order} = replay(ledger);
  const catalog = Object.freeze({
    rules:Object.freeze(order.map((id, index) => Object.freeze({...rules.get(id), position:index + 1}))),
    get:id => rules.has(id) ? structuredClone(rules.get(id)) : null,
    order:() => [...order]
  });
  cache.set(ledger, catalog);
  return catalog;
}

/**
 * The record a command appends. `define` creates a rule (no ruleId) or edits
 * one; `delete` restates it; `order` lists every rule.
 */
export function ruleRecord(ledger, command, newId) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || typeof command.commandId !== 'string') fail('invalid-rule-event');
  const catalog = ruleCatalog(ledger), base = {commandId:command.commandId};
  if (command.type === 'order') return {...base, eventType:'rule-order', ruleIds:[...command.ruleIds]};
  if (command.type === 'delete') {
    const {amountCondition, ...current} = catalog.get(command.ruleId) ?? fail('unknown-rule');
    return {...base, eventType:'rule-definition', ...current, deleted:true, ...(amountCondition ? {amountCondition} : {})};
  }
  if (command.type !== 'define') fail('invalid-rule-event');
  const current = command.ruleId === undefined ? null : catalog.get(command.ruleId) ?? fail('unknown-rule');
  const text = typeof command.descriptionContains === 'string' ? command.descriptionContains.trim().replaceAll(/\s+/g, ' ') : '';
  if (!text || text.length > CONTAINS_MAX) fail('rule-text-required');
  const amount = command.amountCondition;
  if (amount && !validAmountCondition({comparison:amount.comparison, currency:amount.currency, amount:amount.amount, maxAmount:amount.maxAmount ?? null})) fail('invalid-rule-amount');
  return {...base, eventType:'rule-definition', ruleId:current?.ruleId ?? newId(), descriptionContains:text,
    accountIds:[...new Set(command.accountIds ?? [])].sort(), activityKind:command.activityKind, categoryId:command.categoryId || null,
    counterpartyAccountId:command.activityKind === 'transfer' ? command.counterpartyAccountId || null : null,
    enabled:command.enabled ?? current?.enabled ?? true, deleted:false,
    ...(amount ? {amountCondition:{comparison:amount.comparison, currency:amount.currency, amount:amount.amount, maxAmount:amount.maxAmount ?? null}} : {})};
}

/**
 * The run order after one move. `to` is 'top', 'bottom', 'up', 'down', {before:ruleId}
 * or {after:ruleId}. A move works on the full order, so in a filtered list a
 * rule can pass rules the filter hides. Returns null when nothing would change.
 */
export function movedRuleOrder(order, ruleId, to) {
  const from = order.indexOf(ruleId);
  if (from < 0) fail('unknown-rule');
  const rest = order.filter(id => id !== ruleId);
  let at;
  if (to === 'top') at = 0;
  else if (to === 'bottom') at = rest.length;
  else if (to === 'up') at = Math.max(0, from - 1);
  else if (to === 'down') at = Math.min(rest.length, from + 1);
  else if (to && typeof to.before === 'string' && rest.includes(to.before)) at = rest.indexOf(to.before);
  else if (to && typeof to.after === 'string' && rest.includes(to.after)) at = rest.indexOf(to.after) + 1;
  else fail('invalid-rule-order');
  rest.splice(at, 0, ruleId);
  return rest.every((id, index) => id === order[index]) ? null : rest;
}
