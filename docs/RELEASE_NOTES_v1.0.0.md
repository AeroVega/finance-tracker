# Release notes: v1.0.0 (draft)

- **Status.** Draft until the owner accepts. `v1.0.0` is not tagged until every remaining gate passes and the owner signs off.
- **Target release date.** 2027-01-01.
- **Companion docs.** [Product definition](PRODUCT_DEFINITION.md), [Roadmap](ROADMAP.md), [Current state](CURRENT_STATE.md), [Release verification](RELEASE_VERIFICATION.md), and [Weekly check-in and import guide](WEEKLY_CHECK_IN_GUIDE.md).

## Supported behavior

- **Historical migration.** Enter legacy monthly workbook summaries starting from January 2023 in **History migration** under **More**, and inspect them apart from imported transactions in **Workbook history**.
- **Local-only CSV import.** Import Wells Fargo (checking and credit card), SoFi (checking and savings), and Fidelity (Accounts History) exports directly in the browser. Original CSV files are never uploaded or stored in backups.
- **Canonical ledger and review.** Preserve append-only corrections, duplicate reconciliation across overlapping exports, pending-to-posted handling, transfer account naming and matching, custom two-level categories with colors, and ordered description and amount rules.
- **Accounts and financial position.** Group accounts by institution with 12-month coverage strips, dated balances, balance checks with quiet periods for checking, savings, and credit cards, statement checks, holdings evidence, and explicit closure.
- **Reporting and insights.** **Home** supports Month, Year, Lifetime, and custom Range periods with income, spending, savings rate, cash movement, category donut, net worth, and a responsive trend chart. **Insights** lists up to five ranked findings with inputs, rules, and append-only dismissals. **Data quality** lists stale balances, stale imports, coverage gaps, and conflicts.
- **Planning.** Use monthly spending-category budgets with setup suggestions and month-end estimates, a three-month baseline cash projection gated on three checked months with reversible one-off exclusions, and three SVG charts (budget vs. spent, monthly spending distribution, and cash projection line).
- **Storage and portability.** New folders and restores use **lean ledger v1** (gzipped lean records, a 5,000,000-byte stored limit, a 32 MiB record limit, and newest-transition audit on open and backup). Existing **full-snapshot v1** folders remain supported. Portable encrypted backup (AES-256-GCM with PBKDF2-HMAC-SHA-256) and fresh-empty-folder restore are included.
- **Privacy and diagnostics.** Use Google Drive `drive.file` scope with designated-account pinning, folder-title data-class selection (`synthetic` versus private), allowlisted diagnostics, and a zero-recurring-cost static GitHub Pages architecture.

A possible SoFi overlap with a changed provider Type or a changed dash or bullet in a transfer description goes to source review. Activity detail can resolve a confirmed duplicate without discarding either source observation or the retained transaction's existing transfer link.

## Storage compatibility note

Since PR 115 (2026-12-24), lean ledger v1 writes `leanEncoding: "lean-ledger-v1-records-2"`, storing `leanEventCount` in place of each review decision's `existingEventIds` prefix.

- Snapshots and backups written before 2026-12-24 (`lean-ledger-v1-records`) still open and restore.
- Builds before 2026-12-24 refuse `lean-ledger-v1-records-2` snapshots and backups with `invalid-canonical-ledger`.
- Five-year realistic invented history (725 transactions a year) uses 28.9% of the 5,000,000-byte stored limit and 34.3% of the 32 MiB record limit. Fourteen years fit before year 15 hits the record limit. See [Five-year storage test](FIVE_YEAR_STORAGE_TEST.md#2026-12-24-review-decisions-store-an-event-count).

## Known limitations

- **Single-device best-effort coordination.** Drive lacks atomic compare-and-swap. Opening the same folder on another tab or device moves the session there, and simultaneous editing is unsupported.
- **First restore attempt.** On 2026-12-14 a first restore failed once with `no-session-context` and passed on retry. On 2026-12-20 the owner reported a first-try restore passing. `js/session-coordination.mjs`, `js/canonical-workspace-session.mjs`, and the `js/full-snapshot-*.mjs` modules have not changed since 2026-12-15. The record codec that backup and restore use, `js/lean-ledger-codec.mjs`, changed on 2026-12-24 (PR 115), after that report.
- **No offline mode or service worker.** Viewing and editing require connectivity. Unsaved drafts stay in memory only and are lost if the tab closes.
- **In-memory expansion of review decisions.** Open and save still rebuild `existingEventIds` lists in memory. Memory use on physical iPhone Safari is not measured.
- **Compression API requirement.** Lean ledger v1 requires `CompressionStream` and `DecompressionStream` with `gzip` (Safari 16.4 or newer).
- **Limited Drive visibility.** The `drive.file` scope exposes only app-created or Picker-selected files, so the app cannot prove a folder is globally empty.
- **No automated pruning.** Every saved revision stays in Drive. Owner review triggers are 1 GB of saved history or Open over 60 seconds on iPhone.
- **VoiceOver is out of scope.** The owner decided on 2026-11-26 not to test, tune, or claim VoiceOver behavior. Semantic markup, labels, and keyboard navigation remain supported.
- **Deferred capabilities.** Dashboard customization, live investment pricing, investment performance math, tax-lot analysis, debt-payoff modeling, goals, saved scenarios, subcategory budgets, multi-currency conversion, and the numerical Data Quality Health Score are deferred past v1.0.0.

## Remaining release checks

The [owner acceptance record](CURRENT_STATE.md#v100-owner-acceptance) records the 2026-12-30 decision and evidence. The owner accepts the normal single-user tracking workflow based on actual use. Prior accepted checks remain evidence for unchanged behavior. A comprehensive new physical-device or multi-provider synthetic pass is not claimed. Unverified cases remain documented, not marked passed.

- Owner: the encrypted backup and independent restore passed on 2026-12-31. Verify the duplicate-transfer repair on the served candidate before release.
- Engineering: pass required checks on the final candidate, confirm GitHub Pages source and the served build stamp, Google configuration, release profile, and $0 recurring-cost posture. Resolve any release-blocking failure.
- Owner: review the remaining evidence, merge PR 117, and tag `v1.0.0`. No automatic merge or tag.

Cosmetic findings and optional improvements stay deferred unless the owner identifies a defect that blocks normal use. No financial correctness, privacy, or recovery safeguards are relaxed.
