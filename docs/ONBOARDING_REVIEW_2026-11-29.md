# Onboarding review, 2026-11-29

This page records what an experienced web developer sees when they join the project today, and what they would change before v1.0.0. It is an explanation with opinions. [Next steps](NEXT_STEPS.md) owns the priority queue; the items this review adds are listed there under goal 6.

**Checked against:** `main` at `842c2af`.
**Method:** read the docs and code, then used the app in WebKit at 390 px and 320 px wide with the invented preview data, and imported `fixtures/wells-fargo.csv`. No live Drive folder, real data, or physical iPhone was used.

## Short answer

The financial core is in good shape. The ledger, import, storage, and recovery code has narrow contracts and a large test suite, and nothing in this review asks to change a financial rule.

The parts the owner touches every week are less steady. Three habits cause most of the friction:

- Every safeguard is shown all the time. At `842c2af`, `index.html` has 45 help paragraphs, 37 buttons that start disabled, and 16 copies of "Unavailable until the workspace is ready."
- New features were added as new forms beside old ones, instead of being merged into them. Three different forms record a dated balance. Five links in `index.html` open Import. Planning has its own month, separate from the period bar.
- The interface uses the storage engine's words: stage, ledger, session, release, evidence, declared coverage, parser-valid.

An iPhone feels easy because it shows one obvious next step and hides the machinery until something goes wrong. The recommendations below apply that rule without weakening a check.

## Changed in this PR

These are presentation changes. No ledger record, storage path, or guarded file changes.

- **Activity and Home header on a phone.** The period stepper and the account chip now share one row. At 390 px the first transaction moves above the fold. At 320 px, or with large text, the controls wrap to the earlier stacked layout.
- **Rules.** The search and the four filter menus stay hidden until at least one rule exists.
- **Recovery and diagnostics.** A recovery button shows only when it can act. When none can, the section says "Nothing needs recovery right now." Storage format and timing details move into a closed **Storage details** disclosure. Recent problems stay visible.
- **Import summary.** "wells-fargo-csv-v1 · 2 transaction rows · 2 parser-valid · 0 requiring review. All source rows remain represented." now reads "Wells Fargo export · 2 transactions · every row read cleanly." The account menu label is "Which account is this?"
- **First-generation app unlinked.** More no longer links to `prototype/local-preview.html`. Deleting the files is a guarded change; see [Remove the first-generation app](#remove-the-first-generation-app).
- **Stale docs.** [Current state](CURRENT_STATE.md) listed PR 77 as unmerged and stopped at PR 77. [Canonical main workspace](CANONICAL_MAIN_WORKSPACE.md) said file import was still outstanding. Both are corrected.

## Recommendations

They are ordered by how much daily effort each one removes.

### Reconcile from the statement, on the account

To reconcile a month today, you open Activity, choose Reconcile, pick a month in the period bar, open **Record reconciliation evidence**, choose an account, pick an opening-balance record from a menu, pick a closing-balance record from a second menu, type a reference, and stage. A dated balance comes from one of three places: **Add or correct a dated balance** on the account page, **Seed a balance and backfill month ends** inside the Reconcile form, or a statement-component list.

Banking apps and Quicken use one flow. You open the account, choose **Reconcile**, and type the statement end date and ending balance. The app takes the opening balance from the last reconciled month, shows the difference, and finishes when the difference is zero.

Build that flow in account detail. It writes the same `balance` and reconciliation records as today, so no financial rule changes. The backfill estimate becomes a suggestion inside the same form. Activity keeps three views: Transactions, Categories, and Rules.

### Use one word for a change that is not saved yet

At `842c2af`, the word "stage" and its forms appear 254 times in `index.html` and `js/*.mjs`, outside element IDs and function calls. Most are user-facing text. Count them with:

	grep -oiP "(?<![-\w.])stag(e|ed|es|ing)(?![-\w(])" index.html js/*.mjs | wc -l

Most people know the document model: you edit, the title shows unsaved changes, you save. Name each button for its action, such as **Add balance**, **Apply decision**, or **Add account**. Make the save bar say "3 unsaved changes". Keep the explicit, verified Save. None of these strings sit in a guarded file.

### Stop asking the same import questions

Every import asks for an account and two coverage dates. A Wells Fargo export has no date metadata. The first file for an account starts with both fields empty, and later files suggest only the start, as the day after the last confirmed end. The [coverage contract](IMPORT_COVERAGE_SELECTOR.md#semantics) forbids deriving coverage from the first and last transaction dates.

That rule protects against over-claiming coverage. A suggestion of the first and last transaction dates cannot over-claim: the export covered at least those days. It can under-claim, which leaves a few edge days uncovered. The existing start suggestion then proposes one of those uncovered days for the next file, which over-claims if that file starts later, so the owner still has to check the start date. This changes what a declaration means, so it is an owner decision. My recommendation is to prefill the observed dates as an editable suggestion and still require the explicit confirmation.

Two smaller changes need no decision:

- Preselect the account when the institution has exactly one account in the ledger. The owner still sees it and can change it.
- Merge **Confirm coverage** and **Stage import for review** into one button.

### Keep one period for the whole app

Home, Activity, and Reconcile share the period bar. Planning has its own month stepper. In the preview, Home showed January 2025 while Planning showed November 2026. Make Planning follow the shared period, and show it in the same place.

### Make More a settings page, not an operator console

More shows Save preview, Undo last staged change, Revert all staged changes, Reopen saved, Release session, connection controls, backup with three download buttons, restore, four recovery buttons, sample data, and storage notes. Undo also sits in the save bar.

- Remove **Undo last staged change** from More. The save bar has Undo.
- Name **Release session** for what it does: "Close on this device".
- The no-directory start screen already in [Next steps](NEXT_STEPS.md#1-close-the-scope-gaps-build) removes the data-class menu, the preview, and Sample data. Build it before v1.0.0.

### Split `js/canonical-workspace.mjs` by page

This is the real Jenga risk. One 2,357-line module drives Activity, inline review, transaction detail, Rules, Categories, Reconcile, account editors, More, backup, and recovery. It declares 46 mutable module-level variables on 19 `let` lines and attaches 55 top-level listeners. Every new feature adds state that every other page can read and reset.

`js/planning-page.mjs` and `js/history-migration-page.mjs` already show the better pattern: a mount function per page that owns its state and receives the session. Move Rules, Categories, Reconcile, the account editors, and transaction detail into page modules, one PR each, with no behavior change. The existing UI tests are the guard. Do this before the reconcile and wording changes, so those land in small files.

Measure progress with:

	grep -c "^let " js/canonical-workspace.mjs
	wc -l js/canonical-workspace.mjs

### Remove the first-generation app

`js/app.js` is the first version of the app, with its own CSV parser. It loads only from `prototype/local-preview.html`, together with `js/workspace-navigation.js` and `styles.css`. GitHub Pages serves all of them. Delete them and the prototype hub entry.

The deletion is guarded. `tests/dashboard-clear-race.test.mjs` is in the session-privacy test list in `.github/guarded-code.json`, and it tests only `js/app.js`. `js/diagnostic-files.mjs` also lists the files. Do it in its own guarded PR so the owner review stays short.

### Write less documentation, and keep it true

The current docs total 625 KB in 54 files, plus 100 KB of archive. The JavaScript is 1.04 MB. Today's checks found three stale statements on `main`, and [Next steps](NEXT_STEPS.md) itself notes that the roadmap, project history, and product definition are out of date.

- Keep one line per merged feature in [Current state](CURRENT_STATE.md) with a PR link. Put the evidence table rows in PR descriptions.
- Archive or delete docs that a newer doc supersedes: `PRODUCT.md`, `MOBILE_UI_DESIGN.md`, `ROADMAP.md`, and `PROJECT_STATUS.md` are the first candidates.
- Trim `PRODUCT_DEFINITION.md` (57 KB) and `PRODUCT_OPEN_DECISIONS.md` (47 KB) so each decision appears once.

### Smaller fixes

- Activity prints "7 matching activities of 7 in this account and period." above the list and "Showing 7 of 7" below it. Keep one.
- The inline decision always shows a three-line note box, prefilled from the change. Fold it behind **Add a note**.
- For an unlinked transfer, preselect the other account when `transferCandidates` finds exactly one match. The queued **Match transfers** view uses the same rule.
- Reconcile rows print internal states such as "reconciled complete · Declared: yes · Observed: yes" and "Opening balance: selected". Replace them with one sentence per account, such as "Reconciled. Statement balance matches."
- The "Synthetic local preview" pill takes header space on every page. Show the data class once, in More, and keep a colored dot in the header.
- When the Google configuration fails to load, the start screen shows a raw JSON diagnostic above the Open button. Collapse it behind **Technical details**.

## What should stay

- **Explicit, verified Save.** A Drive save took 8 seconds in the owner's last live check and can fail partway. Autosave would hide that. Keep the model and change the words.
- **Append-only events with provenance.** They make corrections auditable and imports repeatable.
- **The static, no-build stack.** It fits an app of this size once the main module is split by page.

## Suggested order

| Order | Change | Guarded | Owner decision |
| --- | --- | --- | --- |
| 1 | Split `js/canonical-workspace.mjs` by page | No | No |
| 2 | Reconcile from the statement, on the account | No | No |
| 3 | Plain words for unsaved changes | No | No |
| 4 | Import: preselect the only account, one confirm button | No | No |
| 5 | Import: suggest observed dates as coverage | No | Yes |
| 6 | Planning follows the shared period | No | No |
| 7 | Remove the first-generation app | Yes | No |
| 8 | Documentation trim | No | No |
