# Rules

This contract covers rules that file transactions: their records, their order, how they apply to transactions that need review and to imports, and how they replace the older correction rules. Product rules are in [Product § 4.6](PRODUCT_DEFINITION.md#46-categories). Categories are in [Categories](CATEGORIES.md). The older correction rules are in [Category rule scoping](CATEGORY_RULE_SCOPING.md). Implementation status is in [Current state](CURRENT_STATE.md).

| File | Role |
| --- | --- |
| [rule-catalog.mjs](../js/rule-catalog.mjs) | Validates stored rule records, builds the ordered rule list, and matches one rule against one transaction |
| [rule-records.mjs](../js/rule-records.mjs) | Appends rule records, finds what each rule would file, and builds the filing events |

## What a rule does

A rule has one condition and one action:

- **Condition.** The transaction's source description or normalized description contains `descriptionContains`, ignoring case. When `accountIds` is not empty, the transaction must also be in one of those accounts. When the rule has an `amountCondition`, the transaction's amount must also meet it, as [Amount conditions](#amount-conditions) describes.
- **Action.** Set the type to `activityKind`, which is `spending`, `income`, `transfer`, or `refund`. When `categoryId` is set, also set the category. It may be any category ID a correction can hold: a non-empty string of at most 200 characters, including free-text IDs that older corrections stored before category records existed. A transfer rule may also name the other account in `counterpartyAccountId`. The rule editor offers no category for a transfer rule.

Rules run in order, and the first usable rule that matches wins. A rule is usable when it is turned on and its category, if it has one, has not been deleted. A rule matches only where its type fits the amount: spending needs money out, and income and refunds need money in. Transfers fit either.

## Amount conditions

An amount condition has a `comparison`, a `currency`, an `amount`, and a `maxAmount`:

| `comparison` | Matches when the size of the transaction's amount is |
| --- | --- |
| `exactly` | equal to `amount` |
| `more-than` | greater than `amount` |
| `less-than` | less than `amount` |
| `between` | at least `amount` and at most `maxAmount`. Both ends are included. |

- **Size, not sign.** The comparison uses the amount without its sign. The rule's type already sets the direction: spending is money out, income and refunds are money in. "More than 50" on a spending rule matches a purchase of 50.01.
- **One currency.** A transaction matches only when its currency equals the condition's `currency`. Nothing is converted, and a transaction in another currency never matches, even with the same number.
- **Exact decimals.** Amounts are exact decimal strings without a sign, of up to 15 whole digits and 8 decimal places. They compare as decimals, never as floating point, so `25`, `25.0` and `25.00` are the same amount. A transaction with an unknown amount never matches.
- **No existing convention.** Before this change the app had no amount range. `between` includes both ends because a person typing "between 20 and 50" expects 20.00 and 50.00 to match.
- **Editor.** **Amount** offers Any amount, Exactly, More than, Less than and Between. Typed amounts may carry a dollar sign, thousands commas and spaces, which the editor drops. A minus sign is refused. The currency choice appears only when the ledger has accounts in more than one currency; otherwise the condition uses the ledger's one currency.

## What a rule may change

A rule files only a transaction that still needs a type or a category. That means an active transaction that meets one of these conditions:

- It is unclassified.
- Its category was deleted.
- It is a refund with no category and no linked purchase.
- It is an unlinked transfer that does not name its other account.

Only a transfer rule may change a transfer, and a rule never names the transaction's own account. A rule that would change nothing does not count as a match.

A rule never changes a transaction you filed yourself or one that another rule already filed.

Filing appends ordinary activity events. A type change is a `classification` event that carries the rule's category. A category change alone is a `category-correction` event with `createRule: false`. A transfer rule's account is a `transfer-account` event. The evidence holds the rationale `Filed by rule: description contains "<text>".` and the `ruleId`. A rule with an amount condition adds it, as in `Filed by rule: description contains "<text>" and the amount is more than 50 USD.`

## When rules apply

- **Applying from the Rules page.** Saving a rule changes no transaction. The page then shows the transactions the rule would file, and **Apply** files them as one undoable step. **Apply all rules** previews and files every rule's matches the same way.
- **A staged CSV import.** The session files the import's new activities by rule in the same staged step as the import. Older transactions are not touched. The import message says how many transactions rules filed.
- **Editing, turning off, or deleting a rule** changes no transaction it already filed.

## Stored records

Rule records are an optional, append-only `ruleEvents` collection in the canonical ledger, next to `categoryEvents`. Synthetic and production ledgers both accept it, and no ledger version changes. A ledger transition cannot remove, reorder, or rewrite a record. A CSV import proposal cannot change the collection. Every record has `eventId` (UUID v4, unique across the ledger), `eventType`, `commandId` (unique across the ledger), `recordedAt`, and `appendOnly: true`.

| `eventType` | Fields | Meaning |
| --- | --- | --- |
| `rule-definition` | `ruleId`, `descriptionContains`, `accountIds`, `activityKind`, `categoryId`, `counterpartyAccountId`, `enabled`, `deleted`, and `amountCondition` only when the rule has one | Creates a rule, or replaces one. With `deleted: true` it restates the rule, including its amount condition, and removes it. |
| `rule-order` | `ruleIds` | Sets the order. It lists every current rule exactly once. |
| `legacy-rule-retirement` | `ruleEventId`, `activityBoundary` | Stops a correction rule for activities appended after `activityBoundary`. |

Validation refuses these records:

- A `descriptionContains` that is blank, untrimmed, or longer than 100 characters.
- An unknown account, or the same account listed twice.
- An `activityKind` outside the four types, or a `categoryId` that is not a category slug.
- A `counterpartyAccountId` on a rule that is not a transfer, or one that names an unknown account.
- An `amountCondition` that is present but is not an object with exactly the four fields above, a known `comparison`, a three-letter `currency`, and unsigned amounts. `maxAmount` is `null` except for `between`, where it is required and not less than `amount`. The field is omitted for a rule without a condition, so records written before amount conditions keep their exact shape (`invalid-rule-amount`).
- Any record for a deleted `ruleId`. A deleted rule never returns.
- A `rule-order` that does not list every current rule exactly once.
- A retirement of an event that is not an enabled correction rule, or that is already retired. Its `activityBoundary` must be an integer from 0 to the current activity count.

New rules go after the existing ones until a `rule-order` record moves them.

An app from before amount conditions refuses a ledger that holds a rule with an `amountCondition`, because the record has a field it does not know. Use the updated app after saving such a rule.

## Run order on the Rules page

The list always shows the run order with position numbers. Search and filters hide rules and never sort or renumber the rest.

- **Moves.** Each rule has **Move to top**, **Move up**, **Move down** and **Move to bottom**, and a drag handle. The handle also moves the rule from the keyboard: the up and down arrows, Home and End.
- **Filtered moves.** A move always works on the full run order (`movedRuleOrder` in `js/rule-catalog.mjs`). With a filter on, **Move up** passes the hidden rule above, if any, and **Move to top** goes to position 1. Dropping a dragged rule before or after a visible rule places it next to that rule in the full order.
- **One record per move.** Each move appends one `rule-order` record that lists every rule. A move that would change nothing appends nothing. Undo reverses one move.

## Overlap flag

A rule is flagged when an earlier usable rule always matches first. The flag names that earlier rule, and the **Beaten by an earlier rule** status filter lists every flagged rule. The flag never reorders the list. `ruleOverlaps` in `js/rule-catalog.mjs` flags a later rule when one earlier rule meets all of these conditions:

- The earlier rule is usable: it is turned on and its category, if any, still exists.
- The earlier rule's text is contained in the later rule's text, ignoring case.
- The earlier rule covers every account the later rule covers. A rule with no accounts covers every account.
- The amount directions of the two types overlap. Spending is money out, income and refunds are money in, and a transfer is either.
- The earlier rule's amount range covers the later rule's whole range, in the same currency. No amount condition covers every amount (owner, 2026-12-01).

The flag ignores two narrower cases. A transfer rule that names another account skips transactions in that account. A rule that is not a transfer rule never files a transaction that is already a transfer. In those cases the later rule can still file some transactions.

## Correction rules

Before 2026-11-27 a category correction could create a rule for later imports. That rule matches one exact description in one account, and it is kept in the correction event. Until 2026-12-01 the Rules page listed these rules under **Rules from earlier corrections**, where **Delete** appended a `legacy-rule-retirement` record and **Edit** turned one into a rule.

On 2026-12-01 the owner confirmed that their production ledger has no correction rule left in force, and the app stopped making or listing correction rules:

- A `category-correction` command refuses `createRule` with `invalid-prospective-category-rule` and always records a declined version 2 rule.
- The Rules page has no correction-rule section, and `ruleRecord` has no `retire-legacy` command.
- Saved correction rules and saved `legacy-rule-retirement` records still validate and replay. A retirement's `activityBoundary` is the activity count when it was recorded. The replay in `js/canonical-import.mjs` applies the rule only to activities before that position. Activities are append-only and never reordered, so the boundary always points to the same records, and past transactions keep the category the rule gave them.
- A saved correction rule with no retirement record, such as one in an older synthetic folder, still files later imports, and the app offers no control to stop it.

The **Make a rule from this decision** checkbox does not create a correction rule. After the decision is staged, it opens the rule editor filled from that transaction, so you can widen the description before you save.
