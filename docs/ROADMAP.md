# Roadmap to v1.0.0

**Plan date:** 2026-12-07

**Target:** v1.0.0 on 2027-01-01, conditional on every release gate.

This roadmap schedules the unfinished work only. Completed milestones are omitted. [Current state](CURRENT_STATE.md) records implementation and authorization facts. [Next steps](NEXT_STEPS.md) records release working rules. [Product definition](PRODUCT_DEFINITION.md) owns the v1.0.0 scope. [Release verification](RELEASE_VERIFICATION.md) owns the manual release checklist.

## Remaining milestones

The [v1.0.0 owner acceptance record](CURRENT_STATE.md#v100-owner-acceptance) replaces the earlier dated manual-acceptance schedule. The normal workflow is owner-accepted. Prior evidence and applicable current automated checks remain valid for unchanged paths. The owner has not reported a new exhaustive device matrix or every synthetic scenario.

| Due date | Owner | Milestone and exit condition |
| --- | --- | --- |
| 2026-12-31 | Engineering and owner | Resolve overlapping SoFi transfer duplicates and verify the repair. The owner reported the post-PR 115 encrypted restore passed. |
| 2026-12-30 | Engineering | Complete required CI on the final candidate. Confirm Pages source, deployed build stamp, Google configuration, release profile, and zero recurring cost. Resolve release-blocking failures. |
| 2027-01-01 | Owner | Review the evidence, merge PR 117 and tag v1.0.0 if the remaining checks pass. Otherwise address the specific blocker. |

## 2026-12-04 scope reconciliation

**Checked:** 2026-12-02 on the current branch. The scope baseline is the [owner-confirmed minimum v1.0.0 scope](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05) and its explicitly limited capabilities. Deferred features are excluded. This is a code and test review. It does not establish live Drive, iPhone, or iPad acceptance.

| Capability | Current implementation and focused checks | Empty, partial, stale, and failure state review |
| --- | --- | --- |
| Historical migration | Monthly history validation, provenance, persistence, review, and Home reporting exist. Checks: `tests/history-migration.test.mjs`, `tests/historical-workspace-persistence.test.mjs`, `tests/historical-monthly-summary.test.mjs`. | Missing months and incomplete breakdowns remain explicit. Historical summaries do not age, so stale is not applicable. Validation and persistence failures have separate states. |
| CSV imports | Wells Fargo, SoFi, and Fidelity parsers feed the canonical import and reconciliation workflow. Checks: `tests/provider-csv.test.mjs`, `tests/provider-csv-import-workflow.test.mjs`, `tests/import-reconciliation.test.mjs`, `tests/canonical-import.test.mjs`. | Empty exports need explicit confirmation. Partial rows and coverage remain reviewable. Import coverage is distinct from file age. Import errors and retry outcomes are surfaced. |
| Financial ledger and categories | Append-only corrections, deduplication, review, transfers, categories, and ordered rules exist. Checks: `tests/import-reconciliation.test.mjs`, `tests/activity-discovery.test.mjs`, `tests/category-catalog.test.mjs`, `tests/rules.test.mjs`. | Empty Activity has an import prompt. Unclassified and unmatched records remain outside complete totals. Stale source coverage is shown separately. Failed actions preserve drafts and report errors. |
| Accounts, assets, and liabilities | Dated balances, holdings, account types, reconciliation, and coverage exist. Checks: `tests/financial-position.test.mjs`, `tests/account-history.test.mjs`, `tests/synthetic-financial-position.test.mjs`. | Missing balances are unavailable, not zero. Partial and provisional values are labeled. Stale balances, conflicts, and failed checks have distinct outcomes. |
| Financial reporting and historical trends | Home periods, cash flow, savings rate, net worth, Insights, and workbook history are implemented. Checks: `tests/home-period-report.test.mjs`, `tests/insights.test.mjs`, `tests/historical-monthly-summary.test.mjs`. | Empty periods return unavailable values; incomplete periods are qualified; stale balances remain dated and qualified. Calculation failures clear the report and preserve records. |
| Private storage and portability | Lean ledger v1, full-snapshot compatibility, authentication boundaries, recovery, encrypted backup, and restore are implemented. Checks: `tests/lean-ledger-protocol.test.mjs`, `tests/lean-ledger-backup.test.mjs`, `tests/full-snapshot-recovery-outcomes.test.mjs`, `tests/production-app-flow.test.mjs`. | Empty destination is required for create and restore. Partial or uncertain writes require recovery. Stale sessions have an explicit recovery path. Failures do not claim a verified save. Live-use and restore evidence are in [Current state](CURRENT_STATE.md#v100-owner-acceptance). |
| Core interface | Home, Activity, Accounts, Planning, and More are present. Checks: `tests/workspace-pages.test.mjs`, `tests/canonical-workspace-ui.test.mjs`, `tests/activity-discovery.test.mjs`. | No-ledger and empty-activity states exist. Partial and stale financial data are qualified in the relevant views. Workspace errors use registered diagnostics. Physical-device coverage is limited to recorded evidence. |
| Insights | Evidence-backed findings, dismissals, withheld checks, and failure presentation exist. Checks: `tests/insights.test.mjs`; presentation: `js/insights-page.mjs`. | No findings and no ledger have separate messages. Incomplete comparisons are withheld or qualified. Sources not checked against bank balances are labeled. Calculation failure clears findings. |
| Investments | Imported investment activity, dated balances, holdings, and partial holding statements are represented. Live pricing and performance are explicitly deferred. Checks: `tests/provider-csv.test.mjs`, `tests/financial-position.test.mjs`, `tests/canonical-workspace-ui.test.mjs`. | Missing positions stay unavailable; partial holdings and dated or stale values are qualified. Import and statement failures use the shared review and error states. |
| Budgets | Monthly category targets, comparisons, history, and setup suggestions exist. Checks: `tests/budget-report.test.mjs`, `tests/planning-persistence.test.mjs`, `tests/planning-page-ui.test.mjs`. | No targets and no spending are distinct. Incomplete coverage withholds unreliable estimates. Budgets do not age independently of the underlying period data. Invalid edits report an error and retain the draft. |
| Cash projection | Three-month baseline, checked-month gate, explicit one-off exclusions, and assumptions exist. Checks: `tests/cash-projection.test.mjs`, `tests/planning-page-ui.test.mjs`, `tests/balance-check.test.mjs`. | No cash accounts, mixed currencies, or missing checked months block the result with reasons. The flat estimate states its seasonal limitation. Projection failures are reported by the workspace. |
| Data quality | Coverage, stale imports, stale or missing balances, conflicts, and reconciliation issues are listed. Checks: `tests/data-quality.test.mjs`, `tests/account-history.test.mjs`; presentation: `js/data-quality-page.mjs`. | No accounts and no issues have distinct states. Partial totals are labeled as subtotals. Stale evidence is dated. A failed calculation clears the page and reports failure. |

The review found one verified implementation gap in the v1.0.0 scope:

| Gap | Evidence | Scoped work | Acceptance check | Owner |
| --- | --- | --- | --- | --- |
| Activity can filter by built-in type families and group rows by month, but it cannot group rows by transaction type as required by [Product definition section 6](PRODUCT_DEFINITION.md#6-dashboard-reporting-and-navigation). | `js/canonical-workspace-model.mjs` groups rows by month; `js/activity-list-page.mjs` renders month sections. `tests/activity-discovery.test.mjs` covers type filters and month grouping, with no type-grouping control or check. | Add an Activity grouping choice for transaction type, retaining the existing month grouping. Keep type groups distinct from category and review filters. | Before the Dec 12 scope-gap completion, add a focused `tests/activity-discovery.test.mjs` case for type grouping with mixed categories and review states. Assert every row appears once, group labels match the selected type, and report totals stay unchanged. Run `node --test tests/activity-discovery.test.mjs tests/canonical-workspace-ui.test.mjs`. | Engineering |

This is the only implementation gap added from this review. Those were verification questions at the time of the review, not inferred code defects. See the current owner acceptance record. The owner-confirmed requirements defer live pricing, investment performance, goals, saved scenarios, and advanced budget customization.

**Merged follow-up, 2026-12-07:** Activity grouping by transaction type and the full-snapshot v1 deprecation notice and migration guide merged in [PR 105](https://github.com/AeroVega/finance-tracker/pull/105). The local sandbox server, browser journeys, scale benchmark, and updated nine-viewport UI check merged in [PR 106](https://github.com/AeroVega/finance-tracker/pull/106). On `f9f469c`, the full CI Node suite (1,452/1,452 in 189.5 s), the nine-viewport UI check, and the five-year lean-ledger capacity and browser benchmark (738,226 stored bytes, 14.8% of the 5,000,000-byte limit; random-UUID estimate 1.977 MB, 40%) pass. On the `roadmap/2026-12-12-release-hardening` branch, all seven browser journeys (including empty and partial states) and the guarded-code checks pass. See the current owner acceptance record for later live-use evidence.

## Dependencies and release rules

1. Finish the scope reconciliation before adding work. Build only gaps confirmed against the owner-approved [minimum v1.0.0 scope](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05).
2. Complete the migration instructions before asking the owner to use them. The source folder remains unchanged throughout migration.
3. Use prior accepted evidence for unchanged behavior and current required checks. Repeat affected verification after relevant changes or a demonstrated defect.
4. Run final deployment and release checks against the exact release candidate. A successful CI or Pages run does not prove which build is served.
5. Keep invented data in development, tests, CI, diagnostics, and public artifacts. Never put private financial data or credentials in the repository or logs.
6. Changes merge on the repository's required checks. This roadmap does not authorize a merge, deployment, or production configuration change.

## Release blockers

Incorrect totals, duplicate or missing financial records, data loss, privacy failures, failed recovery, or an unverified deployed build block release. The owner may accept documented cosmetic defects after reviewing the evidence. January 1 is a target, not a reason to lower a gate.

## Deferred work

Dashboard customization, live investment pricing, investment performance calculations, advanced tax-lot analysis, debt-payoff modeling, sophisticated forecasting, goals, saved what-if scenarios, advanced budget customization, additional institution integrations, and simultaneous multi-device editing remain outside v1.0.0. The [product definition](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05) records the full deferred scope. A later release requires a separate product decision.

### Design review findings

The owner decided on 2026-12-30 to address these findings in a later minor version, together with the deferred work that the owner schedules for it. No version number or date is set. They do not block v1.0.0 unless evidence shows a defect that prevents normal use.

The Impeccable design detector reported 10 findings and 1 advisory for `index.html` on 2026-12-30. `impeccable detect index.html` regenerates the list. Nobody has checked the findings in a browser.

| Finding | Count | Where | What to check |
| --- | --- | --- | --- |
| Text at 11px | 3 | The notes under the Home figures (`.metric-note`) | Read them on an iPhone. The detector recommends at least 14px and flags text below 12px. |
| Glow shadow | 4 | The brand mark (`.brand-mark`), **Open a folder** (`#open-ledger`), and **Show results** (`#apply-filter-sheet`). One result has no line number and repeats the brand mark's color. | Decide whether the glow is intended. |
| Content flush against a border | 1 | The Activity table (`#transaction-table-wrap`) | Check the table's edges on a phone. |
| Cards inside cards | 1 | `article` elements. The detector gives no line number. | Decide whether to flatten the layout. |
| Repeated sentence pattern | 1 | Interface copy, such as "Search changes rows only. No folder is open yet." | Keep the sentences that tell the reader the current state. |
| Striped gradient (advisory) | 1 | The detector gives no line number. | Decide whether the stripes are intended. |
