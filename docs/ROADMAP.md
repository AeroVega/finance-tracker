# Roadmap to v1.0.0

**Plan date:** 2026-12-07

**Target:** v1.0.0 on 2027-01-01, conditional on every release gate.

This roadmap schedules the unfinished work only. Completed milestones are omitted. [Current state](CURRENT_STATE.md) records implementation and authorization facts. [Next steps](NEXT_STEPS.md) records release working rules. [Product definition](PRODUCT_DEFINITION.md) owns the v1.0.0 scope. [Release verification](RELEASE_VERIFICATION.md) owns the manual release checklist.

## Remaining milestones

| Due date | Owner | Milestone and exit condition |
| --- | --- | --- |
| 2026-12-09 | Owner, with engineering support | Complete the live synthetic lean-ledger check on iPhone. Create a folder, import a supported CSV, save, close, reopen, create an encrypted backup, and restore it to a new folder. Record the build and observed result. |
| 2026-12-12 | Engineering | Complete any confirmed v1 scope gaps and release hardening. Verify import reconciliation, financial totals, history provenance, balances and holdings, report coverage, projection prerequisites, and empty or partial states against invented fixtures. Measure a five-year synthetic history against lean ledger v1's stored-size limit and record the supported result. |
| 2026-12-16 | Owner, with engineering support | Finish acceptance on a named build. Complete one synthetic Alpha journey from provider CSV import through review, correction, position and coverage checks, explicit save, independent reopen, encrypted backup, and restore comparison. Also use invented SoFi Checking, SoFi Savings, and Fidelity exports, then save and reopen. Set a budget and projection exclusion, then save and reopen. The owner alone checks that the previously entered workbook history survives save and reopen and matches the Home trend. Keep private values out of the repository and logs. Keep the projection unavailable when its checked-month prerequisites are unmet. |
| 2026-12-18 | Owner, with engineering support | Complete the physical-device pass on iPhone and iPad across every tab. Check standalone launch, keyboard use, safe areas, portrait, landscape, navigation, and long or missing content. Record any release-blocking defect. |
| 2026-12-19 | Engineering | Freeze features. Build a release candidate and pass the full Node suite, the nine-viewport Apple UI check in Chromium, relevant financial-invariant checks, and the [release safeguards checklist](RELEASE_VERIFICATION.md). Resolve all failures before proceeding. |
| 2026-12-23 | Engineering | Verify the release candidate deployment independently. Confirm the served source stamp, Google configuration, release profile, workflow result, served commit, and zero recurring cost. Run the required three-month encrypted backup and restore check. Record deployment and device acceptance as separate evidence. |
| 2026-12-27 | Owner | Review the complete acceptance record, known limitations, unresolved risks, cost posture, and release safeguards. Accept the release or identify the exact blocking gate. Do not treat the standing authorization for real-data use as release acceptance. |
| 2026-12-30 | Engineering | Prepare and deploy the final candidate with version 1.0.0, a short guide for the weekly check-in and imports, and release notes that state supported behavior and known limitations. Rerun the full release checks on the exact candidate commit. Confirm its served source stamp, Google configuration, release profile, workflow result, and served commit. |
| 2027-01-01 | Owner | Tag and release v1.0.0 only if every gate passes and the owner accepts the evidence. Otherwise move the release date without weakening correctness, privacy, recovery, or financial-data safeguards. |

## 2026-12-04 scope reconciliation

**Checked:** 2026-12-02 on the current branch. The scope baseline is the [owner-confirmed minimum v1.0.0 scope](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05) and its explicitly limited capabilities. Deferred features are excluded. This is a code and test review. It does not establish live Drive, iPhone, or iPad acceptance.

| Capability | Current implementation and focused checks | Empty, partial, stale, and failure state review |
| --- | --- | --- |
| Historical migration | Monthly history validation, provenance, persistence, review, and Home reporting exist. Checks: `tests/history-migration.test.mjs`, `tests/historical-workspace-persistence.test.mjs`, `tests/historical-monthly-summary.test.mjs`. | Missing months and incomplete breakdowns remain explicit. Historical summaries do not age, so stale is not applicable. Validation and persistence failures have separate states. |
| CSV imports | Wells Fargo, SoFi, and Fidelity parsers feed the canonical import and reconciliation workflow. Checks: `tests/provider-csv.test.mjs`, `tests/provider-csv-import-workflow.test.mjs`, `tests/import-reconciliation.test.mjs`, `tests/canonical-import.test.mjs`. | Empty exports need explicit confirmation. Partial rows and coverage remain reviewable. Import coverage is distinct from file age. Import errors and retry outcomes are surfaced. |
| Financial ledger and categories | Append-only corrections, deduplication, review, transfers, categories, and ordered rules exist. Checks: `tests/import-reconciliation.test.mjs`, `tests/activity-discovery.test.mjs`, `tests/category-catalog.test.mjs`, `tests/rules.test.mjs`. | Empty Activity has an import prompt. Unclassified and unmatched records remain outside complete totals. Stale source coverage is shown separately. Failed actions preserve drafts and report errors. |
| Accounts, assets, and liabilities | Dated balances, holdings, account types, reconciliation, and coverage exist. Checks: `tests/financial-position.test.mjs`, `tests/account-history.test.mjs`, `tests/synthetic-financial-position.test.mjs`. | Missing balances are unavailable, not zero. Partial and provisional values are labeled. Stale balances, conflicts, and failed checks have distinct outcomes. |
| Financial reporting and historical trends | Home periods, cash flow, savings rate, net worth, Insights, and workbook history are implemented. Checks: `tests/home-period-report.test.mjs`, `tests/insights.test.mjs`, `tests/historical-monthly-summary.test.mjs`. | Empty periods return unavailable values; incomplete periods are qualified; stale balances remain dated and qualified. Calculation failures clear the report and preserve records. |
| Private storage and portability | Lean ledger v1, full-snapshot compatibility, authentication boundaries, recovery, encrypted backup, and restore are implemented. Checks: `tests/lean-ledger-protocol.test.mjs`, `tests/lean-ledger-backup.test.mjs`, `tests/full-snapshot-recovery-outcomes.test.mjs`, `tests/production-app-flow.test.mjs`. | Empty destination is required for create and restore. Partial or uncertain writes require recovery. Stale sessions have an explicit recovery path. Failures do not claim a verified save. Live synthetic acceptance remains scheduled for Dec 9. |
| Core interface | Home, Activity, Accounts, Planning, and More are present. Checks: `tests/workspace-pages.test.mjs`, `tests/canonical-workspace-ui.test.mjs`, `tests/activity-discovery.test.mjs`. | No-ledger and empty-activity states exist. Partial and stale financial data are qualified in the relevant views. Workspace errors use registered diagnostics. Recent merges still need the scheduled iPhone and iPad pass on Dec 18. |
| Insights | Evidence-backed findings, dismissals, withheld checks, and failure presentation exist. Checks: `tests/insights.test.mjs`; presentation: `js/insights-page.mjs`. | No findings and no ledger have separate messages. Incomplete comparisons are withheld or qualified. Sources not checked against bank balances are labeled. Calculation failure clears findings. |
| Investments | Imported investment activity, dated balances, holdings, and partial holding statements are represented. Live pricing and performance are explicitly deferred. Checks: `tests/provider-csv.test.mjs`, `tests/financial-position.test.mjs`, `tests/canonical-workspace-ui.test.mjs`. | Missing positions stay unavailable; partial holdings and dated or stale values are qualified. Import and statement failures use the shared review and error states. |
| Budgets | Monthly category targets, comparisons, history, and setup suggestions exist. Checks: `tests/budget-report.test.mjs`, `tests/planning-persistence.test.mjs`, `tests/planning-page-ui.test.mjs`. | No targets and no spending are distinct. Incomplete coverage withholds unreliable estimates. Budgets do not age independently of the underlying period data. Invalid edits report an error and retain the draft. |
| Cash projection | Three-month baseline, checked-month gate, explicit one-off exclusions, and assumptions exist. Checks: `tests/cash-projection.test.mjs`, `tests/planning-page-ui.test.mjs`, `tests/balance-check.test.mjs`. | No cash accounts, mixed currencies, or missing checked months block the result with reasons. The flat estimate states its seasonal limitation. Projection failures are reported by the workspace. |
| Data quality | Coverage, stale imports, stale or missing balances, conflicts, and reconciliation issues are listed. Checks: `tests/data-quality.test.mjs`, `tests/account-history.test.mjs`; presentation: `js/data-quality-page.mjs`. | No accounts and no issues have distinct states. Partial totals are labeled as subtotals. Stale evidence is dated. A failed calculation clears the page and reports failure. |

The review found one verified implementation gap in the v1.0.0 scope:

| Gap | Evidence | Scoped work | Acceptance check | Owner |
| --- | --- | --- | --- | --- |
| Activity can filter by built-in type families and group rows by month, but it cannot group rows by transaction type as required by [Product definition section 6](PRODUCT_DEFINITION.md#6-dashboard-reporting-and-navigation). | `js/canonical-workspace-model.mjs` groups rows by month; `js/activity-list-page.mjs` renders month sections. `tests/activity-discovery.test.mjs` covers type filters and month grouping, with no type-grouping control or check. | Add an Activity grouping choice for transaction type, retaining the existing month grouping. Keep type groups distinct from category and review filters. | Before the Dec 12 scope-gap completion, add a focused `tests/activity-discovery.test.mjs` case for type grouping with mixed categories and review states. Assert every row appears once, group labels match the selected type, and report totals stay unchanged. Run `node --test tests/activity-discovery.test.mjs tests/canonical-workspace-ui.test.mjs`. | Engineering |

This is the only implementation gap added from this review. The SoFi real-record workflow, live lean-ledger acceptance, and current iPhone and iPad acceptance are verification gates already listed above; they are not inferred code defects. The owner-confirmed requirements defer live pricing, investment performance, goals, saved scenarios, and advanced budget customization.

**Merged follow-up, 2026-12-07:** Activity grouping by transaction type and the full-snapshot v1 deprecation notice and migration guide merged in [PR 105](https://github.com/AeroVega/finance-tracker/pull/105). The local sandbox server, browser journeys, scale benchmark, and updated nine-viewport UI check merged in [PR 106](https://github.com/AeroVega/finance-tracker/pull/106). On `f9f469c`, the full CI Node suite (1,452/1,452 in 189.5 s), the nine-viewport UI check, and the five-year lean-ledger capacity and browser benchmark (738,226 stored bytes, 14.8% of the 5,000,000-byte limit; random-UUID estimate 1.977 MB, 40%) pass. On the `roadmap/2026-12-12-release-hardening` branch, all seven browser journeys (including empty and partial states) and the guarded-code checks pass. Live Drive and device acceptance remain open.

## Dependencies and release rules

1. Finish the scope reconciliation before adding work. Build only gaps confirmed against the owner-approved [minimum v1.0.0 scope](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05).
2. Complete the migration instructions before asking the owner to use them. The source folder remains unchanged throughout migration.
3. Complete automated and synthetic checks before live synthetic acceptance. Complete live acceptance before the feature freeze.
4. Run final deployment and release checks against the exact release candidate. A successful CI or Pages run does not prove which build is served.
5. Keep invented data in development, tests, CI, diagnostics, and public artifacts. Never put private financial data or credentials in the repository or logs.
6. Changes merge on the repository's required checks. This roadmap does not authorize a merge, deployment, or production configuration change.

## Release blockers

Incorrect totals, duplicate or missing financial records, data loss, privacy failures, failed recovery, or an unverified deployed build block release. The owner may accept documented cosmetic defects after reviewing the evidence. January 1 is a target, not a reason to lower a gate.

## Deferred work

Dashboard customization, live investment pricing, investment performance calculations, advanced tax-lot analysis, debt-payoff modeling, sophisticated forecasting, goals, saved what-if scenarios, advanced budget customization, additional institution integrations, and simultaneous multi-device editing remain outside v1.0.0. The [product definition](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05) records the full deferred scope. A later release requires a separate product decision.

### Design review findings

The owner decided on 2026-12-30 to address these findings in a later minor version, together with the deferred work that the owner schedules for it. No version number or date is set. They do not block v1.0.0 unless the iPhone or iPad pass shows a defect.

The Impeccable design detector reported 10 findings and 1 advisory for `index.html` on 2026-12-30. `impeccable detect index.html` regenerates the list. Nobody has checked the findings in a browser.

| Finding | Count | Where | What to check |
| --- | --- | --- | --- |
| Text at 11px | 3 | The notes under the Home figures (`.metric-note`) | Read them on an iPhone. The detector recommends at least 14px and flags text below 12px. |
| Glow shadow | 4 | The brand mark (`.brand-mark`), **Open a folder** (`#open-ledger`), and **Show results** (`#apply-filter-sheet`). One result has no line number and repeats the brand mark's color. | Decide whether the glow is intended. |
| Content flush against a border | 1 | The Activity table (`#transaction-table-wrap`) | Check the table's edges on a phone. |
| Cards inside cards | 1 | `article` elements. The detector gives no line number. | Decide whether to flatten the layout. |
| Repeated sentence pattern | 1 | Interface copy, such as "Search changes rows only. No folder is open yet." | Keep the sentences that tell the reader the current state. |
| Striped gradient (advisory) | 1 | The detector gives no line number. | Decide whether the stripes are intended. |
