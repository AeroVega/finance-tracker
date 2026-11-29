# Interface design

**Status:** Shell and Home merged to `main` in [PR 62](https://github.com/AeroVega/finance-tracker/pull/62). See [CURRENT_STATE.md](CURRENT_STATE.md) for acceptance and deployment evidence.

This is the working reference for the main app's look and layout: [index.html](../index.html), [canonical-workspace.css](../canonical-workspace.css), and the presentation code in [canonical-workspace.mjs](../js/canonical-workspace.mjs), [workspace-pages.mjs](../js/workspace-pages.mjs) , [home-dashboard.mjs](../js/home-dashboard.mjs) and [home-period-report.mjs](../js/home-period-report.mjs). Product scope stays in [PRODUCT_DEFINITION.md](PRODUCT_DEFINITION.md). The earlier [mobile UI design](archive/MOBILE_UI_DESIGN.md) and [mobile workspace pages](archive/MOBILE_WORKSPACE_PAGES.md) keep their rationale for the mounted-page architecture, which is unchanged.

## Direction

A calm, information-dense dark finance app (owner choice, 2026-11-24). The screen should answer "how much came in and went out, and what needs me?" before showing tools. Restraint is the brand: one accent, hairlines instead of boxes, aligned exact numbers, and short honest qualifiers. Each screen or state has one primary (mint) action.

## Navigation

| Tab | Route(s) | Holds |
| --- | --- | --- |
| Home | `#overview`, `#import` | Period bar, money in and out, spending by category, needs attention, Import, trend, recent activity |
| Activity | `#transactions`, `#categories`, `#rules`, `#activity-detail` | Search, filters, sort and month sections; Needs review with inline decisions and imported rows awaiting a decision; the category list; rules; transaction detail |
| Accounts | `#position`, `#account`, `#reconciliation` | Accounts grouped by institution with 12 months of coverage each; one account's balance check, dated balances, coverage gaps, holdings and evidence editors; the Statement check for investment and loan months |
| Planning | `#planning` | The shared month, budgets with remaining, estimates and the Not budgeted row, the budget editor, and the cash projection or the months it is missing |
| More | `#storage`, `#migration` (through the More drawer) | Session and save actions, connect panel once something is open, historical summaries, backup and restore, recovery and diagnostics, sample data, build identity. The temporary History migration page sits under More and is linked from Home's Needs attention list until every month is saved. |

Route names are unchanged so existing links, history and tests keep working; only titles and grouping changed. The separate Review page was folded into Activity: `#review` still resolves, opening Activity with Needs review on. Holdings were folded into account detail: `#holdings` still resolves, opening the first investment account in scope. If nothing is open yet, the request waits and applies when accounts first render. Hashes name pages only, never an account. Phones use a five-item bottom bar, 761–1199px a labelled rail, and wider screens a sidebar.

### More drawer

The More tab opens a side drawer at every width instead of navigating (owner decision, 2026-11-28). The drawer lists only what More covers and never repeats a page the bottom bar already has. New destinations that do not earn a tab go here. The code is [more-drawer.mjs](../js/more-drawer.mjs); without it, More still opens the More page.

- **Rows.** Import a CSV (the drawer's one primary action), This workspace, History migration, then, below a hairline, Backup and restore, Workbook history, Recovery and diagnostics and Sample data. A row that names a More section opens that disclosure and scrolls to it, so reaching Backup and restore is two taps instead of a tab, a scroll and a disclosure. The head repeats the save state and the foot repeats the mode pill. Both are copies of what the controller shows, never a second source.
- **Origin.** The drawer is a circular reveal centred on the More tab, so it visibly comes out of the tab. On phones it sits on the right edge above the tab bar, with its rows at the bottom near the thumb. Elsewhere it opens beside the rail or sidebar. The More icon crossfades into a close icon while the drawer is open.
- **Focus.** A scrim dims the page but never the navigation. Another tab navigates and closes the drawer in the same tap. The scrim, Escape, the More tab and browser Back close it. While it is open the page is inert and Tab cycles between the More tab and the rows.

## Activity

Activity is an Operate surface: find a record, look at a slice, or clear what needs a decision. It reuses the shell's tokens; nothing here adds a colour or a type size.

- **Sticky filters.** Search, the facets and the active-filter chips stay pinned to the top while the list scrolls, edge to edge of the content column, with a hairline once pinned. Month headers stick directly below them. On phones the pinned bar is one row, search and Filters, and Import moves beside the result count. Focused rows scroll clear of both bars.
- **Toolbar.** Search, then Import. On wide screens the facets sit inline below it: Type and Category open checkbox menus with counts, Needs review and Pending are chips, and Sort is a native select. On phones (760px and below) one Filters button with an active-count badge opens a bottom sheet holding the same controls, with "Show N activities" as its one primary action.
- **Types** are display families over ledger kinds: Spending, Income, Transfer, Refund, Investment (trade, dividend, interest, fee, contribution, distribution, valuation change), Other and Unclassified. Only families present in the scope are offered.
- **Categories** are the ledger's category list, described in [Categories](CATEGORIES.md). A subcategory shows as "Parent › Child". Filtering on a parent includes its subcategories. "No category" is its own filter.
- **Facet counts** follow account, period and search but not the other facets, so a selected choice never disappears.
- **Active filters** show as removable chips with Clear all. On wide screens, status chips are not repeated there because the inline chip already shows its state.
- **Sort:** newest first (default), oldest first, largest money out, largest money in. Unknown amounts sort last and never read as zero.
- **Transfers** show their path in the type column, such as "Checking → Savings", or "Other account not named". The full correction form asks for the other account when Transfer is chosen. A transfer shows no category, and the correction form does not offer a category correction for one.
- **Month sections** appear under date sorts. A sticky header (on list layouts) gives the month, the number of matching rows, posted In and Out per currency, and "N not counted". Totals use the same per-activity rule as the period report, so an unfiltered section equals Home's month figure. With any filter active the totals are labelled **Shown**, because they are subtotals of matching rows. A section with only transfers says "No income or spending" rather than showing $0.00. Amount sorts are one ranked list without sections.
- **Show more** adds 50 rows at a time and moves focus to the first new row. It replaced Previous and Next so month sections never split across pages.
- **Inline decision.** A row flagged as unclassified, with an amount/type conflict, or as an unmatched refund gets a Decide button. A row whose category was deleted, or a transfer whose other side is not linked, gets one too. For a transfer the panel asks for **To account** (money out) or **From account** (money in) and will not stage without it. When the chosen account has an unlinked row with the exact opposite amount within 7 days, an unticked box offers to link it in the same step. It expands in place with Type (only types compatible with the amount's sign), Category (the income list for income and the spending list otherwise, then Create new category… with a name and an optional parent), an unchecked **Make a rule from this decision** box, and a note. The note is filled from a template as the choices change ("Reviewed in Activity: classified as spending (was unclassified); category set to Groceries (was no category)."), and stops updating once edited. Stage decision applies the type and category as one undoable step. Amount, posting status and transfer links stay in the full transaction view, and the panel says which of those reasons remain. Focus then moves to the next flagged row. With the box ticked, the decision is staged and the Rules editor opens, filled from the transaction.
- **Full correction form.** The same rules apply: the reason is suggested from the change (for example "Changed category from Groceries to Dining." or "Corrected amount from -$42.35 to -$40.00."), editing it keeps your words, and a category correction picks from the same list, including Create new category…, and offers the same Make a rule box. The correction history states whether each older category correction applies to later imports.
- **Categories page** (`#categories`, the third Activity view). An add form takes a name, the Spending or Income list, and an optional parent. Below it, one list per direction shows each parent with its subcategories indented under it, each with its transaction count. Edit opens the name, list and parent in place. Delete acts in one tap, with no confirmation, and its message states how many transactions went back to Needs review and whether a budget ended. Every change is staged and undoable, and Undo sits in the save bar.
- **Rules page** (`#rules`, the fourth Activity view). New rule and Apply all rules sit at the top. Search matches descriptions, category names and account names. Category, type, account and status filters hide rules without changing run order or position numbers. The editor takes Description contains, account checkboxes (none means every account), Type, Other account for a transfer, and Category, and shows a live count of the transactions that need review it would file. Saving opens a preview of up to 25 of those transactions, each with the type and category it would get, and **Apply to N transactions** files them as one undoable step. Each rule in the numbered list shows its condition, its action and its status, with Review N, Move up, Move down, Turn off, Edit and Delete. Delete acts in one tap and Undo brings the rule back. Rules from earlier corrections are listed below with Edit, which widens one into a rule, and Delete.
- **Needs review** also shows imported source rows waiting for match, keep or reject in a section above the list. If only activity decisions are waiting, that section stays hidden.

## Accounts

Accounts is an Operate surface whose first job is checking that every account's data is current (owner decisions, 2026-11-25). Balances come second. It reuses the shell's tokens and adds one component, the coverage strip. The financial rules are in [financial position](FINANCIAL_POSITION.md); the read model is [account-history.mjs](../js/account-history.mjs) and the presentation is [accounts-view.mjs](../js/accounts-view.mjs).

- **Layout.** From 1000px the list and one account's detail sit side by side, and the detail is a sticky panel. Below 1000px the list fills the page and a row pushes `#account`, which shows the detail with an *All accounts* back link. Choosing a row on wide screens never navigates.
- **List.** One summary line: net worth per currency, then "every balance current" or, in amber, "partial:" with the reasons. When incomplete, the figure is labelled *Known net worth*. The scope bar above already states the as-of date. Assets, liabilities and the completeness note sit in a disclosure below it. Accounts are grouped under Wells Fargo, SoFi and Fidelity. Each header says how far that institution's declared imports reach ("Imports through Jan 31, 2025" or "No imports yet") and how many accounts need attention. Each row shows the name, its type and freshness ("Current · Jan 31, 2025", or "47 days old", "No balance yet" or "Conflicting balances" in amber), a compact strip, and the balance. The detail repeats freshness with its basis and age ("dated on the as-of day", "12 days before the as-of date"). The selected row has a mint outline. Liabilities read "owed"; a missing balance reads Unavailable.
- **Selection.** The detail opens on the first account that needs attention, otherwise the first account. Switching account with an unfinished balance, holdings or closure form asks before clearing it. Adding a balance for another account moves the detail to that account.
- **Coverage strip.** Twelve calendar months, ending with the as-of month. Each cell is the calculated account-month result: solid green *Checked*, tint *Imported, not checked*, outline *Covered, no transactions*, hatch (detail) or dash (row) *No data*, amber ring *Needs a fix*. The hatch encodes missing data; it is not decoration. The as-of month is labelled *so far*. In the detail, the cells are one button group with roving focus (arrow keys, Home and End), and a mint underline marks the selected month. Cells are 44px tall and about 27px wide on a 390px phone. That is an accepted exception to the 44px target width, because choosing a month changes nothing.
- **Balance check** (checking, savings and credit cards). The first block of the detail. The bank balances run down a timeline, oldest first. Between each pair a line says **Matches** in green, **Off by** an amount in amber, or **Can’t check yet** with its reasons, on a dashed line. A coverage gap offers **No transactions on these days**, which records a quiet period, and **Import a CSV**. An Off check offers the month end near the middle of its stretch, so one more balance narrows the mismatch. Quiet periods are listed under the timeline with **Remove**. The rules are in [Financial position § Balance check](FINANCIAL_POSITION.md#balance-check-for-checking-savings-and-credit-cards).
- **Add a balance from your bank.** One form for every account type: date, balance, where it came from (a statement, or the bank’s app or website) and an optional note. It opens by itself while an account has fewer than two balances.
- **Estimate month-end balances.** A disclosure under the form for cash accounts. It starts from one of the account’s bank balances and adds labelled estimates that never check a month.
- **Balance observations.** Dots only. Each dated balance sits in its month's column at its day. Nothing joins the dots or carries a value forward: no line, area or trend. A same-date conflict is an open amber ring with no value. Only the latest known value is labelled; the range is in the heading and every exact value is in the plot's accessible name. The selected month's column is highlighted.
- **Gap callout.** For the selected month: its state, plain-language reasons, the balances dated in that month, and up to three next steps, the first as the screen's one primary action. The steps come in this order: choose the supported balance (conflict), import a CSV (cash accounts with no declared import), add a bank balance before or after the month (opens the balance form with the date filled), see the balance check, review the month in Activity. Investment and loan months offer their opening or closing balance and then **Check the … statement**, which opens the Statement check with the period and account set. Review sets Activity's period and the Needs review filter, and never changes the account scope, so Accounts lists the same accounts afterwards.
- **Conflicts.** A same-date balance conflict lists one row per candidate (amount, basis, reference) with *Use this balance* and *Inspect source*, after a required reason field. The gap callout and conflict section are hairline-topped sections, not nested panels; amber marks needs-fix and conflict.
- **Detail editors.** The balance, holdings (investment accounts only) and closure forms act on the selected account. Their account selects stay in the DOM but are not shown. An added record clears its form. Closure offers only that account's zero balances. *Add an account* stays under the list.
- **Holdings.** Investment accounts list the selected dated holdings (symbol, type and units, value) with the statement scope and date. They say that holdings support the balance and are never added to it.

## Planning

Planning is a Plan surface (owner decisions, 2026-11-26). Rules are in [Planning](PLANNING.md). The presentation is [planning-page.mjs](../js/planning-page.mjs). It reuses the shell's tokens and adds one component, the budget meter.

- **Month stepper.** Previous and next buttons around the month name. Planning shows the shared period's month, and its arrows move the shared period, so Home, Activity and Planning agree. A year or lifetime period keeps Planning's month, because budgets are monthly. It reaches 24 months back and one month ahead.
- **Budgets.** A coverage notice comes first when a spending account has a gap, naming the account. Next come three figures: Budgeted, Spent in budgeted categories, and All spending. Then one hairline row per budget: the name, the amount left or over, a meter, "spent of target", and the month-end estimate with its method. An over-target row uses amber text and the words "over". It is information, not an error. "Not budgeted" is a disclosure listing the categories without a target.
- **Budget meter.** A 6px bar in the money-out series colour, filled to the share spent and capped at full. It turns amber when the category is over target. The meter is decorative; the row's text carries every value.
- **Editor.** Edit budgets, or Set up budgets when none exist, replaces the list with one row per category: a label, an amount field and a note naming the current target or the suggestion and how many months it used. Fields start from the current target, otherwise the suggestion. Clearing a field removes that budget. Add a category offers the built-in categories without a row. **Set budgets from** the selected month applies every change as one undoable step. Past months show their targets read-only.
- **Cash projection.** When the gate fails, a list of each account and month that is not checked, with its coverage state in amber. Selecting one opens that account in Accounts. When it passes, a table of the checked start and the three month-end estimates with each month's change, the monthly averages, and the one-off rows. A suggested one-off has Exclude from average; an excluded row shows its reason, a struck-through amount and Include again. Both open an inline reason field filled from a template.
- **Home card.** Below Needs attention: how many budgets are over target this month and the amount left or over in total, with a link to Planning. On phones it is third, after Needs attention.

## Workspace status

- **Mode pill** (top right, links to the More page): synthetic or private, preview, saved, or read-only.
- **Save bar** (`#draft-bar`): sticky at the bottom of the content, above the phone tab bar. It appears only when there is something to save, wait for, or recover. It says how many changes are unsaved ("3 unsaved changes"). It carries one primary action, Save changes or Save preview in a local preview, and Undo for the last change beside it. Undo is why deletes ask no confirmation. In recovery states the bar becomes a link straight to Recovery, with Verify focused. Short landscape windows keep it in the page flow. Its status mark crossfades between a dot (unsaved), a spinner with a progress line (working) and an alert (recovery).
- **Saved receipt** (`#save-receipt`): after a verified save the bar is replaced for two seconds by "Saved and verified" with a drawn check. It repeats nothing the action status does not already announce, so it is hidden from assistive tech.
- **Action status** (`#action-status`): the outcome of the last action. Info and success messages clear on navigation; errors stay until the next action.
- **Connect panel** (`#ledger-entry`): on Home while nothing is open, then moved into More, so Open/Reconnect never disappears while a ledger is loaded.

Disabled actions keep their reason beside them. Actions that cannot apply in the current mode are hidden, for example Release without a session.

## Home

Home answers "how much came in and went out, and what needs me?" for one period (owner decisions, 2026-11-26). The read model is [home-period-report.mjs](../js/home-period-report.mjs) and the presentation is [home-dashboard.mjs](../js/home-dashboard.mjs). Customizing the layout is deferred.

- **Period bar.** A Month, Year and Lifetime switch with previous and next arrows, shared by Home, Activity, Planning and the Statement check. The account picker sits beside it; on a phone the stepper and the picker share one row. A ledger opens on the current calendar month, even when that month has no data yet. The arrows reach from the first month with evidence to the later of today and the last evidence. Month remembers the last month chosen in a year. The hidden `#month-filter` select stores the period: an empty value is Lifetime, `YYYY` a calendar year and `YYYY-MM` a month. The Statement check needs a single month and says so otherwise.
- **One source per month.** A history month uses reconciled transaction detail when its review holds, otherwise the workbook or manual summary. A month with no history summary uses imported activity, labelled **Checked** when bank balances confirm every account that feeds it and **Partial** otherwise. This replaced the earlier trend rule that left post-history months blank. Year and Lifetime sum these months, and a gap is never summed as zero. Currencies are never combined: a mixed-currency scope shows each currency's known totals and asks for one account before drawing categories or the trend.
- **Layout.** A two-column bento from 1000px, the breakpoint the shell has used since PR 62, so iPad portrait (820px) shows one column: money in and out, categories and recent activity in the wide column; Needs attention, Budgets, Import and the trend in the narrow one. Phones show one column: figures, Needs attention, Budgets, categories, trend, Import, recent activity.
- **Figures.** Money in, Money out and Cash movement, each with one qualifier: the change against the previous month, or against the same data months a year earlier. A comparison appears only when every matching month has data; otherwise the qualifier says which period has gaps. Lifetime has no comparison. Cash movement counts imported months only and says so when workbook months have no cash detail. The block meta names the period, the account and how many months each source supplied. An empty month replaces the figures with "Nothing recorded for November 2026 yet. That is missing data, not $0." and a button to the latest earlier month with data.
- **Spending by category.** A donut with the total in the centre, beside a ranked legend of name, exact amount and share. Workbook and app categories with the same name, ignoring case, merge into one row. Workbook spending without a category is **Not broken down**, and imported spending without one is **No category**. Both are hatched, never a hue. Categories under 3% fold into one expandable **Smaller categories** row, so no target is too small to tap. Selecting a row or slice inspects it in place: amount, share, transaction count, workbook months and the change against the comparison period. **Show … in Activity** then opens Activity filtered to that category for the same account and period. A category from workbook months only has no Activity link. A category whose refunds exceed its spending is listed under the legend with no slice.
- **Category colour.** The six largest lifetime categories keep the slots `--cat-1` to `--cat-6` in every period; every other category uses `--cat-0`. Slices are drawn in slot order with 2px gaps, so neighbours keep the validated contrast.
- **Trend.** Six months ending at the chosen month, that year's months for a year, or one column per year for Lifetime. Columns are labelled **Reconciled**, **Checked**, **Reported**, **Manual**, **Partial**, **No data** or **Not comparable**; year columns say **Full** or how many months have data. Twelve narrow columns draw a gap as the missing-data hatch and keep their source in the accessible name and readout only. Selecting a column shows exact amounts and its source. A month column then offers to open it in Activity, and a year column offers to show that year. No chart library is used.

## Tokens

Defined once on `.canonical-workspace` in `canonical-workspace.css`; `styles.css` was removed with the first-generation app.

## Colors

- **Surfaces:** page `#0b1116` (matches the manifest and icons), surface `#121a21`, raised `#18232c`, hairline `#22303b`, control border `#344654`.
- **Ink:** text `#e9eff2`, secondary `#b7c4ce`, tertiary `#93a3b0`. All are at least 4.5:1 on the surface color.
- **Accent:** mint `#8fdccb` with ink `#06261f`. It marks the primary action, focus and the current place, never decoration.
- **Status:** warning `#f0c56f`, danger `#f4a3b0`, success `#85dcb6`. Each is always paired with words.
- **Chart series:** in `#28a28d`, out `#9079e4`. Validated with the dataviz palette checker for lightness, chroma, colorblind separation and contrast on the page and surface colors.
- **Categories:** `#338ced`, `#e76624`, `#00a888`, `#d28e05`, `#e24d8b`, `#9887ef` in that slot order, plus `#6b7d8a` for every other category. The six pass the dataviz checker as adjacent pairs on the surface color; any two may meet in a donut, so slices keep 2px gaps and the legend carries every name.

## Typography

System sans with a fixed scale of 12/14/16/18/22/28/30px, and tabular numerals for every amount. Form controls stay at 16px so iOS does not zoom on focus.

## Space and shape

4/8/12/16/24/32/48px spacing; 12px panel radius; 8px for controls.

## Components

- Figures are a statement row of label, exact value and one qualifier. They are not a card grid. At every width, the label and qualifier sit on the left and the value sits right-aligned in the same row.
- Lists use hairline rows (recent activity, transactions under 1100px, accounts, review items, links). A table is used only for transactions on wide screens.
- Disclosures are one level deep (`.disclosure`). Nested disclosures are avoided.
- Panels (`--surface`) are used only for Home's side column, the account detail on wide screens, the connect panel and the correction form.
- Icons are inline SVG with a 1.6 stroke. No glyphs stand in for icons.

## Accessibility and motion

Touch targets are at least 44px, apart from the 40px transaction row button, whose whole row is also tappable. Focus is a 2px mint outline. Escape closes transaction detail. The trend columns are buttons with full accessible names. Decorative separators are hidden from assistive tech. In forced-colors mode, chart bars fall back to system colors.

## Motion

Motion explains a change or confirms an action. It is never decoration. The tokens are `--ease-out`, `--ease-in`, `--dur-quick` (140ms), `--dur-state` (220ms), `--dur-reveal` (320ms), `--dur-pulse` (560ms) and `--dur-focal` (720ms) in [canonical-workspace.css](../canonical-workspace.css). The scripts read the same tokens. [workspace-motion.mjs](../js/workspace-motion.mjs) reads only what the controller already rendered: hidden flags, `data-state` and `data-kind`. It never reads records or storage, and without it every page still works.

- **Frequency sets the amount.** Tabs, period steps, filters, rows and chips change colour only. Exits are faster than entrances.
- **Press feedback.** Buttons scale to 97% at once on press and settle back in 140ms.
- **Success pulse.** When an action reports success, the control that started it gives one mint ring. If that control is gone, for example a filed row, the save bar pulses instead, because that is where the staged change went.
- **Waiting.** After 120ms of work, the pressed control shows a spinner, so instant staging never flashes one. The save bar shows a progress line and the elapsed time.
- **Expansion.** Disclosures, the inline decision, a category edited in place, Smaller categories and the rule editor and preview grow to their height in about 160–320ms instead of appearing in one frame. A re-render of the same panel never replays its entrance.
- **Icon crossfades.** An icon that changes meaning crossfades through a short blur: the More tab and the save status mark.
- **Masked reveals.** These are for large arrivals only: the More drawer, the filter sheet, and Home's one authored entrance. Once per opened ledger, Home's figures rise out of a mask, the donut sweeps from twelve o'clock and the trend grows from its baseline. Leaving Home and coming back does not replay it.
- **Staged focus.** The filter sheet and the More drawer dim the page behind them. The sheet can be dragged down to dismiss.
- **Reduced motion.** Movement, scaling, sweeps and spinners stop. Crossfades, colour changes, the success ring as a fading outline and the saved receipt as a fade remain, so feedback stays legible.

**Verified in Chromium:** 320, 390, 820, 844×390, 1440px and 200% text, all without horizontal overflow. **Unverified:** physical iPhone/iPad Safari, installed Home Screen launch and on-screen keyboard behavior. VoiceOver is out of scope; see [Product § 3](PRODUCT_DEFINITION.md#3-intended-user-and-platforms).
