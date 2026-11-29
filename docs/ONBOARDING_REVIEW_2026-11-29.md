# Onboarding review, 2026-11-29

This page records what an experienced web developer sees when they join the project today, and what changed because of it. It is an explanation with opinions. [Next steps](NEXT_STEPS.md) owns the priority queue; this review's items are goal 6 there.

**Checked against:** `main` at `842c2af`.
**Method:** read the docs and code, then used the app in WebKit at 390 px and 320 px wide with the invented preview data, and imported `fixtures/wells-fargo.csv`. No live Drive folder, real data, or physical iPhone was used.
**Owner decisions, 2026-11-29:** approve all seven recommendations; checks between any two bank balances; quiet periods without a file; the name "Balance check"; import suggests the file's dates.

## Short answer

The financial core is in good shape. The ledger, import, storage, and recovery code has narrow contracts and a large test suite.

The parts the owner touches every week were less steady. Three habits caused most of the friction:

- Every safeguard was shown all the time. At `842c2af`, `index.html` has 45 help paragraphs, 37 buttons that start disabled, and 16 copies of "Unavailable until the workspace is ready."
- New features were added as new forms beside old ones, instead of being merged into them. Three different forms recorded a dated balance. Five links in `index.html` open Import. Planning had its own month, separate from the period bar.
- The interface used the storage engine's words: stage, ledger, session, release, evidence, declared coverage, parser-valid.

An iPhone feels easy because it shows one obvious next step and hides the machinery until something goes wrong. The changes below apply that rule without weakening a check.

## What reconciling was for

Reconciling answers one question: does the app have every transaction for a stretch of time? The bank's own balance is the independent witness. If the balance moved by exactly what the imported transactions add up to, nothing is missing and nothing is counted twice.

The old feature asked that question in a way that rarely worked:

- **It was built on calendar months.** A month needed an independent balance on the last day of the month before and on its own last day. Credit card statements close mid-month, so a card month almost never qualified.
- **It did not scale.** A year of six accounts needed about 70 dated balances and 66 reconciliation forms.
- **It had no visible payoff.** Home labelled every month after the workbook history **Partial**, reconciled or not. Only the Accounts strip and the Planning projection gate noticed.
- **It lived in the wrong place.** It sat under Activity, while balances lived in Accounts.

### The balance check that replaces it

The owner chose this rule on 2026-11-29. Any two balances the bank reported form a check. The check covers the stretch between them. It matches when imports and quiet periods cover every day of that stretch, nothing in the stretch waits for review, and the posted transactions add up to exactly the change. Every month inside matching checks is checked, and Home labels it **Checked** instead of **Partial**. The rule is in [Financial position](FINANCIAL_POSITION.md#balance-check-for-checking-savings-and-credit-cards).

For 2026, that can be two numbers per account: a statement balance from before the first import, and today's balance in the bank's app. Statement cycles work, because a check needs no month-end date.

The trade-off is that a missing $50 and a doubled $50 in the same stretch cancel out. More balances narrow that risk. A mismatch says which stretch is off, and the app suggests a month end in the middle, so one more balance halves the search.

The 2023 to 2025 workbook history needs no check. Those months come from the workbook summaries and keep their **Reported** label. The balance check applies only where transactions were imported.

### Quiet days

An export cannot show a day with no transactions, and some banks will not export an empty range at all. Two things now cover that:

- On import, the coverage fields start with the file's first and last transaction dates. Widening them states that the days in between had no transactions. A **Start on …, the day after your last import** button closes the gap to the previous file in one tap.
- In an account's balance check, a gap offers **No transactions on these days**. It records a quiet period, which counts as covered days. A quiet period can be removed, and a transaction inside one blocks the checks around it.

## Changed in this PR

Each item is its own commit on [PR 90](https://github.com/AeroVega/finance-tracker/pull/90).

- **Balance check.** It is the first block of a checking, savings or credit card account's detail. The bank balances run down a timeline, with **Matches**, **Off by** an amount, or **Can’t check yet** between each pair. One form, **Add a balance from your bank**, replaces three. The Reconcile tab left Activity; investment and loan statements use the **Statement check** page, opened from a month in Accounts. The Planning projection starts from an exact balance inside a matching check. That fixed a crash: a month checked by bank balances has no month-end reconciliation record to read.
- **Import.** The file's dates fill the coverage fields. The only account at that institution starts selected. **Import transactions** replaces **Confirm coverage**: pressing it accepts the dates on screen.
- **Plain words.** The save bar says "3 unsaved changes". Buttons name their action: **Apply decision**, **Add account**, **Record closure**, **Set budgets from …**. More offers **Undo last change** and **Discard all unsaved changes**.
- **Planning follows the shared period.** Home, Activity and Planning show the same month, and Planning's arrows move it.
- **Page modules.** Rules, Categories and the Balance check each live in their own module that owns its state. `js/canonical-workspace.mjs` went from 2,357 to 2,019 lines.
- **Smaller fixes.** The phone header puts the period stepper and the account chip on one row. Rules hides its filters until a rule exists. Recovery buttons show only when one can act. The import summary reads "Wells Fargo export · 2 transactions · every row read cleanly." More no longer links the first-generation CSV preview.
- **Browser check.** `scripts/check-apple-ui.cjs` had not passed since the Accounts and Home redesigns. It passes again at all nine viewports in Chromium. Running it found two large-text overflow bugs at 320 px that are also on `main`, and both are fixed.
- **Docs.** Current state lists one line per feature. The two superseded mobile design documents moved to the archive.

## Still open

### Finish the page split

The Activity list, transaction detail and the account editors are still in `js/canonical-workspace.mjs`, with 44 mutable module-level variables on 17 `let` lines. That module is the remaining Jenga risk: every feature added there can read and reset another page's state. Move each into a page module with no behavior change, as Rules and Categories now are. Measure with:

	grep -c "^let " js/canonical-workspace.mjs
	wc -l js/canonical-workspace.mjs

Each new module must be listed in `js/diagnostic-files.mjs`, a guarded file, so every split is a guarded PR. Consider whether that manifest needs the guard, or whether a test that compares it with the files on disk is enough.

### Remove the first-generation app

`js/app.js` is the first version of the app, with its own CSV parser. It loads only from `prototype/local-preview.html`, together with `js/workspace-navigation.js` and `styles.css`. GitHub Pages serves all of them. The deletion is guarded, because `tests/dashboard-clear-race.test.mjs` is in the guarded session-privacy test list and tests only `js/app.js`. It is a separate PR.

### Write less documentation

The current docs total about 625 KB in 54 files at `842c2af`. `PRODUCT_DEFINITION.md` (57 KB) and `PRODUCT_OPEN_DECISIONS.md` (47 KB) repeat decisions; keep each once. `ROADMAP.md` was last reconciled 2026-11-14. `PRODUCT.md` stays: design tooling loads it, and it only points to the authorities.

### Smaller fixes

- Activity prints "7 matching activities of 7 in this account and period." above the list and "Showing 7 of 7" below it. Keep one.
- The inline decision always shows a three-line note box, prefilled from the change. Fold it behind **Add a note**.
- For an unlinked transfer, preselect the other account when `transferCandidates` finds exactly one match. The queued **Match transfers** view uses the same rule.
- The "Synthetic local preview" pill takes header space on every page.
- When the Google configuration fails to load, the start screen shows a raw JSON diagnostic above the Open button.

## What should stay

- **Explicit, verified Save.** A Drive save took 8 seconds in the owner's last live check and can fail partway. Autosave would hide that. The words changed; the model did not.
- **Append-only events with provenance.** Quiet periods and their withdrawals follow the same rule.
- **The static, no-build stack.** It fits an app of this size once the main module is split by page.
