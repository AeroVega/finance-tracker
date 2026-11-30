# Categories

This contract covers the category list: built-in categories, the owner's category records, subcategories, and deletion. Product rules are in [Product § 4.6](PRODUCT_DEFINITION.md#46-categories). Rules that assign a category to later imports are in [Category rule scoping](CATEGORY_RULE_SCOPING.md). Implementation status is in [Current state](CURRENT_STATE.md).

| File | Role |
| --- | --- |
| [category-catalog.mjs](../js/category-catalog.mjs) | Validates stored category records and builds the list a ledger shows |
| [category-records.mjs](../js/category-records.mjs) | Appends category records to a ledger |

## Where categories come from

The list for a ledger is built in this order:

1. The built-in categories. There are 17 spending categories and 3 income categories: Paycheck, Interest earned, and Other income.
2. Every category ID the ledger already uses, in activities, activity events, or budget targets, that has no built-in entry. Its label is the ID's words in sentence case, so `pet-care` reads "Pet care". It is an income category when only income classifications use it. Otherwise it is a spending category.
3. The category records, replayed in append order.

A category has an ID, a label, a list (`spending` or `income`), an optional parent, and a color.

## Stored records

Category records are an optional, append-only `categoryEvents` collection in the canonical ledger, next to `planningEvents`. Synthetic and production ledgers both accept it, and no ledger version changes. A ledger without the collection is valid. A ledger transition cannot remove, reorder, or rewrite a record. A CSV import proposal cannot change the collection.

Every record has `eventType: "category-definition"` and these fields:

| Field | Meaning |
| --- | --- |
| `eventId` | UUID v4, unique across the whole ledger |
| `commandId` | Unique across the whole ledger, at most 200 characters |
| `recordedAt` | ISO timestamp |
| `appendOnly` | Always `true` |
| `categoryId` | The category slug, in the shape `categoryIdFromText` produces |
| `label` | The display name, trimmed, 1 to 60 characters |
| `parentId` | A top-level category's ID, or `null` |
| `direction` | `spending` or `income` |
| `deleted` | `true` retires the category |
| `color` | A palette color name. Present only when the owner chose one; a deletion never has it |

A record with `deleted: false` creates the category, or replaces its label, parent, list, and color. A record without `color` sets the automatic color, so an edit restates the chosen color to keep it. A record with `deleted: true` restates the category's current label, parent, and list, so the record reads on its own.

Validation refuses these records:

- A deletion of a category that is not in the list, or that still has subcategories.
- Any record for a deleted ID. A deleted ID never returns.
- A parent that is missing, is itself a subcategory, is the category itself, or is in the other list.
- A category with subcategories that would gain a parent or move to the other list.
- A label that matches another category with the same parent and list, ignoring case.
- A `color` outside the palette, or a `color` on a deletion.

Records without `color` keep the shape they had before colors existed. An app from before colors refuses a ledger with a `color` field, because the record has a field it does not know.

## Colors

The palette has 12 names: blue, cyan, teal, green, gold, orange, brown, red, pink, magenta, violet, and slate (`CATEGORY_COLORS` in `js/category-catalog.mjs`). Each color has at least 3:1 contrast against the app's dark page and surface colors and against white, so a swatch stays visible in a dark or a light context. [Design](DESIGN.md#colors) lists the values.

- **Shown color.** A category shows its chosen color. Without one, a subcategory shows its parent's color, and a top-level category shows an automatic color picked by a fixed hash of its ID. The automatic color is the same on every device and never changes when categories are added, renamed or deleted. Any ID has a color, including a deleted one.
- **Never color alone.** A swatch always sits beside the category's name and is hidden from assistive technology. The Categories page also names the color in words, with "(automatic)" when nothing was chosen.
- **Where it shows.** The Categories page, the category filter in Activity, and each Activity row's category. Home's spending donut keeps its own validated slot palette; it does not use category colors.

## Categories page

- **Search.** One search box narrows both lists. It matches, ignoring case, the category's name, its parent's name, its list ("Spending" or "Income"), its color name, and the description text of every rule and earlier correction rule that files into it. Every word must match. A match on rule text shows that text under the category. A matching subcategory brings its parent along. A list with no match is hidden.
- **Hide and show.** A category with subcategories has a toggle that hides or shows them, with `aria-expanded` and an accessible name that counts them. Subcategories start shown. The choice lasts until the database closes and is never saved. Search shows every match and hides the toggles.

## Creating a category

The app picks the new ID from the label with `categoryIdFromText`. If a current or deleted category already has that ID, it adds `-2`, `-3`, and so on. A new "Dining" after a deleted "Dining" therefore gets `dining-2`, and the old transactions do not rejoin it.

A category typed into a review decision or a correction is created in the same staged step as the decision. One undo removes both.

## What a category does in reports

- **Subcategory.** Home's spending by category and Planning count a subcategory toward its parent. Budgets are set on top-level spending categories only. Filtering Activity on a parent also shows its subcategories' transactions.
- **Deleted category.** A transaction whose category was deleted reads as "No category". It gets the review reason `deleted-category` and stays in Needs review until it gets a new category. Its history keeps the old category, because activity events are never rewritten. Reports count it under "No category".
- **Budgets.** Deleting a category, or making it a subcategory, appends a `budget-target` record with a `null` amount for the current month in each currency that has a budget. Earlier months keep their targets. The category record and the budget records are one staged step.

## Limits

A rule from the [Rules](RULES.md) page whose category was deleted stops running. A correction rule created before its category was deleted still assigns that category to later imports. Those transactions show in Needs review with "Category was deleted", and the Rules page can stop that correction rule.

Renaming changes only the label. History, rules, and budgets keep the ID.
