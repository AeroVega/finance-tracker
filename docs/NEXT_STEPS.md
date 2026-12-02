# Next steps

**Updated:** 2026-12-01
**Release target:** v1.0.0 on 2027-01-01, conditional on all release gates. Defer the date rather than weaken a gate.

This is the active priority queue. It grants no permission to merge, deploy or change production configuration. [Current state](CURRENT_STATE.md) owns authorization. The [product definition](PRODUCT_DEFINITION.md) owns the v1.0.0 scope.

## Goals to v1.0.0

Checked against `main` at `2bc19fa` on 2026-11-28. The target is 2027-01-01, five weeks out. The shell, Home, Activity, Accounts, Planning, storage, backup and the three provider imports are merged. What remains is a few missing scope items, owner decisions, owner-only data entry, live acceptance and release hardening.

### 1. Close the scope gaps (build)

The [v1.0.0 scope table](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05) lists items that a search of `js/` and `index.html` does not find. Confirm each gap before building.

- **Insights.** Merged in [PR 94](https://github.com/AeroVega/finance-tracker/pull/94): the four confirmed types, a five-finding cap, a Dismissed list and append-only `insight-dismissal` planning records. See [Design § Insights](DESIGN.md#insights).
- **Savings and net-worth reporting.** Merged in PR 94: a Savings rate figure and a Net worth card with a labelled known subtotal. The trend card stays money in and out under Q1. See [Design § Home](DESIGN.md#home).
- **Custom date range.** Merged in PR 94: **Range** of whole months beside Month, Year and Lifetime.
- **Data-quality indicators.** Merged in PR 94: the Data quality page, opened from Needs attention.
- **No-directory start screen and folder-title data class.** Until a Drive directory is open, the app offers only: open an existing directory, create a new empty directory, restore from a backup, and app settings (owner, 2026-11-27). Remove the data-class selector and the separate invented-data preview. Choose the class from the Picker folder title after the metadata read and before any folder-content read: a title containing "synthetic" opens or creates a synthetic folder (creation seeds the invented 2025 year), and any other title is a production folder. The header check keeps refusing a class mismatch, so a real ledger in a folder titled "synthetic", or the reverse, is refused (`data-class-mismatch`). A title never authorizes a folder. This changes the session class selection, so the PR is guarded code. Merged in [PR 95](https://github.com/AeroVega/finance-tracker/pull/95); see [Class from the folder title](PERSISTENCE_DATA_CLASS.md#class-from-the-folder-title). App settings before a folder opens are diagnostics and build identity (Q5).
- **Finding and ordering rules** (owner request, 2026-11-27). The owner expects hundreds of rules. The Rules page in `js/rules-page.mjs` lists every rule in run order. The owner compared the goal to Microsoft Outlook's rules list and settled these details on 2026-11-27:
  - Build it as its own PR after PR 76. It changes no storage or session module, so the regular full Node suite applies without the guarded owner merge step.
  - **Find.** Merged in [PR 86](https://github.com/AeroVega/finance-tracker/pull/86): a search box over the description text, category name, and account names, and filters for category, type, account, and status. The items below are still open.
  - **No sorting.** The list always shows the run order with position numbers. A filter hides rules and never reorders the rest.
  - **Reorder.** Merged in [PR 93](https://github.com/AeroVega/finance-tracker/pull/93): **Move to top**, **Move to bottom**, and drag to reorder beside **Move up** and **Move down**. A move in a filtered list moves the rule within the full run order, and each move is one `rule-order` record. See [Rules](RULES.md#run-order-on-the-rules-page).
  - **Overlaps.** Flag a rule that an earlier usable rule always beats. That happens when the earlier rule's text is contained in the later rule's text, ignoring case, and the earlier rule covers every account the later rule covers. The amount direction of the two rules' types must also overlap. On 2026-12-01 the owner added amount conditions: the earlier rule's amount range must cover the later rule's. Built on branch `t3/retire-correction-rules`, not merged; see [Rules § Overlap flag](RULES.md#overlap-flag).
- **Link transfers in bulk** (owner, 2026-11-28). Merged in [PR 93](https://github.com/AeroVega/finance-tracker/pull/93); see [Design § Activity](DESIGN.md#activity). One rule differs from the text below: at least one side of a pair must already be a transfer, so two unclassified rows are never paired by amount alone. Build it after the rules-list PR. A transfer rule names the other account but never links the pair, so each filed transfer stays in Needs review as "Transfer not matched" until someone links it.
  - **Where.** Add a **Match transfers** view to Activity, opened from a button on the Needs review list that shows the number of suggested pairs. A filter would list single rows, but each suggestion is two rows that belong together, so the view shows both sides of every pair.
  - **Which pairs.** A pair has two active, unlinked rows in different accounts and the same currency. One amount is the exact opposite of the other, and the dates are at most 7 days apart. Each row is a transfer or still unclassified. A row that names its other account pairs only with a row in that account. These are the rules `transferCandidates` in `js/canonical-workspace-model.mjs` already applies.
  - **Ambiguous rows.** A row with two or more possible partners, or a partner that two rows could claim, is listed under **Choose a match**. You pick its partner by hand, and **Link all** skips it. Amount alone never decides a pair.
  - **Confirm.** Each pair has **Link**. **Link all** opens a preview of every unambiguous pair and links them only after you confirm. Either action stages ordinary `classification`, `transfer-account` and `transfer-link` events as one undoable step, the way the inline decision does. Saving stays a separate action.
  - The transfer matching behavior belongs in the ledger-editing module and workspace view. The regular full Node suite applies unless the change also edits a guarded storage or session module.
- **Remove the old correction rules from the app** (owner, 2026-11-27). On 2026-12-01 the owner confirmed that their production ledger has no old correction rule left in force, so the filter for old correction rules is no longer needed. Built on branch `t3/retire-correction-rules`, not merged: the **Rules from earlier corrections** section and the `createRule` path are gone, and a new correction command refuses `createRule`. The replay in `js/canonical-import.mjs` still applies saved rules up to each retirement boundary, because saved activity events are never rewritten and past transactions keep the category those rules gave them. Validation still accepts a saved event with a rule turned on. See [Rules § Correction rules](RULES.md#correction-rules).
- **Dashboard customization** is not a v1.0.0 requirement. Leave it out.

### 2. Owner decisions (done 2026-11-27, build what they change)

The owner closed every v1.0.0 product question on 2026-11-27 in four reviews, and deferred the 17 later-work entries. See [Open decisions](PRODUCT_OPEN_DECISIONS.md#owner-review-bundles-closed-2026-11-27). Two answers need code:

- **Savings rate** (Q12): negative when spending exceeds income, not applicable at zero or negative income. Build it with goal 1.
- **Start screen and folder-title data class**: see goal 1.

Engineering detail inside these answers, such as exact screens, does not return to the owner unless it changes a financial meaning.

### 3. Migrate the workbook history (owner, done 2026-12-01)

The owner finished typing the workbook history into the History migration page on 2026-12-01. The History migration page stays. Retiring it waits on the owner's GO; do not remove or change the page before then.

### 4. Live acceptance on the deployed build (owner with agent support, by 2026-12-18)

Each item below has Node or simulator evidence only. Record each on a named commit, separately from CI.

1. SoFi Checking and Savings and Fidelity import, save and reopen. Only Wells Fargo is owner-confirmed. The Planning projection stays blocked until this passes.
2. Planning: set a budget, exclude a row, save, reopen on a live Drive folder.
3. History migration: save one year, reopen, check the Home trend against the typed values.
4. Encrypted backup and restore into a new folder, then compare against the source.
5. Physical iPhone and iPad pass over every tab: standalone launch, keyboard, safe areas, portrait and landscape.
6. Check the served source stamp, Google configuration and release profile after the last deploy.

### 5. Release hardening (agents, from 2026-12-04)

- Empty, partial and failed states on every tab, with the first-run path from an empty private database to a first import. Built on branch `t3/retire-correction-rules`, not merged: a **Start here** checklist on Home and correct no-account reasons on Home, Activity, Import, Accounts, Insights and Data quality. See [Design § Home](DESIGN.md#home). Planning's empty state was not rechecked; no device check yet.
- Account for the 8 MiB snapshot limit against five years of history. Run the dense-ledger benchmark at three years of imports and compare with the capacity triggers in [Current state](CURRENT_STATE.md#acceptance-and-verification). Measured 2026-12-01 on branch `t3/retire-correction-rules` with invented data (`node --expose-gc tests/benchmark-snapshot-capacity.mjs`): the dense fixture (about 2,340 transactions a year, 195 a month) is 5.8 MiB at one year, 72% of the limit. At three years it is 17.4 MiB and the real save refuses it with `byte-limit`; at five years it is 29.0 MiB. Each transaction costs about 2.6 KB in the dense ledger and 3.7 KB in the synthetic year, mostly its source observation and activity records. At 2.6 KB, 8 MiB holds about 3,200 transactions, so five years fit only below about 650 a year, or 54 a month. The capacity trigger of 100 MB of saved history arrives after about 17 saves of a one-year dense snapshot, because each save keeps a full snapshot. The Open-over-60-seconds trigger needs an iPhone; in Node, validating three dense years takes about 40 ms. The owner records about 725 a year, above that line, so the owner chose a new storage format, lean ledger v1 (below).
- `scripts/check-apple-ui.cjs` passes again at all nine viewports in Chromium on the onboarding-review branch ([PR 90](https://github.com/AeroVega/finance-tracker/pull/90)). Run it before each release candidate with `CHROMIUM_PATH` set to a local Chromium and a local server at `FINANCE_UI_URL`. It is not a Safari or device check.
- Stamp the build as 1.0.0, add a short user guide for the weekly check-in and import, and write release notes with the known limitations.
- Documentation pass, still open. [ROADMAP.md](ROADMAP.md) was last reconciled 2026-11-14. [PROJECT_STATUS.md](PROJECT_STATUS.md) predates the Home, Accounts and Planning merges. [PRODUCT_DEFINITION.md](PRODUCT_DEFINITION.md) is 56 KB and repeats decisions that also sit in the open-decisions file. Keep one statement of each. PR 90 archived the two superseded mobile design documents and shortened the Current state feature list.

### Storage redesign: lean ledger v1 (owner, 2026-12-01)

The owner chose to replace full-snapshot v1 with a new format, lean ledger v1, and to ship it before v1.0.0. [PR 100](https://github.com/AeroVega/finance-tracker/pull/100) builds it and is guarded: the owner merges after an agent-assisted review. New folders and restores use lean ledger v1; existing full-snapshot v1 folders keep working unchanged. The decisions are in [ADR-012](ARCHITECTURE_DECISIONS.md#adr-012-lean-ledger-v1-storage-redesign) and the reference is [lean ledger v1 storage](LEAN_LEDGER_STORAGE.md).

After it merges:

1. Owner check on iPhone with a new synthetic folder: create, import, save, close, open, back up and restore.
2. Deprecation warning and migration guidance (owner request, 2026-12-02). A later PR does both of these:
   - When a folder opens and its manifest identifies it as full-snapshot v1, the app shows a deprecation callout. The callout says that the folder uses the older format, that it still works, and that a migration is recommended.
   - The callout gives clear in-app, step-by-step instructions to migrate the folder to a new lean ledger v1 folder. The migration follows [ADR-012](ARCHITECTURE_DECISIONS.md#adr-012-lean-ledger-v1-storage-redesign) decision 4: it writes to a new empty folder, verifies the result independently, and never modifies or deletes the source folder.

   Until that PR ships, the migration is manual: back up the full-snapshot v1 folder, then restore the backup to a new empty folder.

### 6. Simplify the daily workflow (agents, before the feature freeze)

The [onboarding review](ONBOARDING_REVIEW_2026-11-29.md) explains each item. The owner approved all of them on 2026-11-29 and settled three decisions: balance checks between any two bank balances, quiet periods without a file, and the name "Balance check". [PR 90](https://github.com/AeroVega/finance-tracker/pull/90) carries items 1 to 6 and is guarded, because new modules are listed in `js/diagnostic-files.mjs`.

1. **Split `js/canonical-workspace.mjs` by page.** Done on PR 90 for Rules, Categories and the Balance check. Built on branch `t3/retire-correction-rules`, not merged, for the Activity list (`js/activity-list-page.mjs`), transaction detail (`js/transaction-detail-page.mjs`) and the account editors (`js/account-editors.mjs`). The controller went from 2,195 lines to 1,294 (`wc -l js/canonical-workspace.mjs`).
2. **Balance check.** Done on PR 90. Any two bank balances check the months between them; quiet periods state days without transactions; Reconcile left Activity, and investment and loan statements use the Statement check page.
3. **Plain words.** Done on PR 90. The interface says "unsaved changes" and names each button for its action.
4. **Import.** Done on PR 90. The only account is preselected and **Import transactions** replaces Confirm coverage.
5. **Import coverage suggestion.** Done on PR 90. The fields start with the file's first and last transaction dates, with a one-tap start on the day after the last import.
6. **Planning follows the shared period.** Done on PR 90.
7. **Delete the first-generation app.** Done on PR 91. `js/app.js`, `js/workspace-navigation.js`, `styles.css` and `prototype/local-preview.html` are removed, with the tests and guard entries that covered only them.

### 7. Release gate

| Date | Milestone |
| --- | --- |
| 2026-12-04 | Gaps in goal 1 merged or cut. Goal 2 decisions recorded. First migration year saved. |
| 2026-12-11 | Goal 4 items 1 to 4 accepted. Hardening PRs merged. |
| 2026-12-18 | Feature freeze. Migration complete. Goal 4 items 5 and 6 on the release candidate. |
| 2026-12-25 | Only blocking fixes. Owner reviews the evidence. |
| 2027-01-01 | Tag v1.0.0, or move the date. Incorrect totals, data loss and privacy failures block the release. Documented cosmetic issues do not. |

Run the 3-month encrypted backup and restore cadence from [Current state](CURRENT_STATE.md#acceptance-and-verification) once before the tag.

Before each versioned minor release, complete the [manual safeguards checklist](RELEASE_VERIFICATION.md) on its release candidate. Do not repeat that full checklist for each PR.

## Acceptance boundaries

- **Full-snapshot v1 and lean ledger v1** are the supported formats. Do not migrate, overwrite, revive or delete older layouts.
- **Performance:** the reported open and save goal is accepted. The ledger still loads and validates in full, so make no bounded-memory claim. Preserve integrity and financial checks.
- **Provider imports:** only the Wells Fargo path has owner confirmation. Do not extend it to SoFi, Fidelity or other devices.
- **Diagnostics:** reports are bounded and privacy-safe and are Copy/Select only. They do not prove a live provider cause or replace acceptance.
- **Deployment:** green CI or a Pages run does not verify the served SHA. Record each state separately.
- **Data:** invented fixtures only. No real transactions, private workbook, owner Drive data or production credentials in the repository or CI.

## Alpha completion

A merged PR does not complete Alpha. Demonstrate one traceable synthetic journey: supported import, review and correction, financial position and coverage, monthly history, explicit save, independent reopen, and encrypted backup and restore. Show exact reconciliation, provenance and interruption recovery.

Record these separately: implementation on a named commit; automated tests and CI on that commit; physical-device and live synthetic acceptance; deployment and the independently checked served SHA; unresolved limitations and accepted risks. Incorrect totals, data loss and privacy failures block release.

## Verification

For application changes follow [Testing](TESTING.md). For documentation changes run `node scripts/check-docs.mjs` and `git diff --check`. Do not report a check you did not run as a pass.
