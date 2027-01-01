# Current project state

**Checked:** 2026-12-30
**Repository:** [AeroVega/finance-tracker](https://github.com/AeroVega/finance-tracker)

This is the one place for mutable project status and the permission boundary. Other documents link here instead of copying it. [Project history](PROJECT_STATUS.md) holds the dated timeline.

## Owner decision: GO for real financial data

On 2026-11-24 the owner confirmed that the [PR 57 acceptance checks](https://github.com/AeroVega/finance-tracker/pull/57) were complete and declared the project **GO for real financial data**. [PR 61](https://github.com/AeroVega/finance-tracker/pull/61) has merged to `main`; its merge was the owner's authorization act. This record names no commit SHA.

**This GO is standing.** The authoritative statement of it, the merge rules and the standing rules is [Standing owner authorization in AGENTS.md](../AGENTS.md#standing-owner-authorization), so this frequently edited page cannot change them. The pre-GO checklist is archived as [OWNER_ACCEPTANCE_2026-11-24.md](archive/OWNER_ACCEPTANCE_2026-11-24.md).

What this means for every later merge to `main`:

- Real financial data is a supported-use requirement. Preserve account and folder isolation, verified saves and recovery, encrypted private backups, and the existing required checks.
- A change that affects those safeguards needs evidence suited to its scope. The required checks must pass before merge.
- Development, CI, diagnostics and public artifacts still use invented data only. Private account and folder details stay private.

The merge listed `production` in the checked-in [release profile](../js/release-profile.mjs), so Private database mode is available in the served build under the [release gate](PERSISTENCE_DATA_CLASS.md#release-gate-what-static-code-can-and-cannot-enforce). Synthetic remains the default.

Practices for real records:

1. After a deployment, spot-check the served build stamp and profile; this is a check for the owner or agent, not a gate.
2. Do not enter real records into the synthetic workspace.
3. The workbook history migration is in the app's History migration page for the private database (owner direction, 2026-11-25; see [In-app history migration](HISTORICAL_MONTHLY_SUMMARY.md#in-app-history-migration)). Only the owner types real figures; agents and tests use invented values.

The [security and cost review](SECURITY_AND_COST_REVIEW.md) retains its dated findings and pre-approval status.

## Storage

The owner selected **full-snapshot v1** after live synthetic testing. Each save writes one immutable full logical-ledger snapshot and one small commit envelope, then verifies the published/clean authority update. Open and recovery audit the complete ancestry. Save validates the current and new financial transition. Reports are recomputed from validated canonical data.

- **Lean ledger v1** merged in [PR 100](https://github.com/AeroVega/finance-tracker/pull/100); [PR 101](https://github.com/AeroVega/finance-tracker/pull/101) accepts Drive's gzip MIME type. New folders and restores use lean ledger v1. Existing full-snapshot v1 folders still open, save, and back up unchanged. It uses gzipped lean records, a 5,000,000-byte stored limit, and audits only the newest transition on Open and backup. The owner chose to keep every save and to ship lean ledger v1 before v1.0.0 (2026-12-01). See [ADR-012](ARCHITECTURE_DECISIONS.md#adr-012-lean-ledger-v1-storage-redesign) and [lean ledger storage](LEAN_LEDGER_STORAGE.md). See [v1.0.0 owner acceptance](#v100-owner-acceptance) for current live-use and restore evidence.
- **Creating:** *Create a new folder* needs a fresh empty folder, and *Open a folder* opens a supported copy. The folder title selects the class ([PR 95](https://github.com/AeroVega/finance-tracker/pull/95)).
- **Older layouts** (per-record, grouped, fragmented, partitioned) are unsupported. They are not converted, overwritten or deleted. Their code and exclusive tests are removed; see [retired storage designs](archive/RETIRED_STORAGE_DESIGNS.md).
- **Limits (full-snapshot v1):** snapshot 8 MiB, envelope/manifest 16 KiB, history 10,000 commits. Full-history cost grows with retained snapshots. These are not whole-database memory or Safari capacity claims. There is no compare-and-swap guarantee.
- **Contracts:** [full-snapshot storage](FULL_SNAPSHOT_STORAGE.md), [lean ledger storage](LEAN_LEDGER_STORAGE.md) and [backup and recovery](FULL_SNAPSHOT_BACKUP_RECOVERY.md).
- **Five-year storage test** (2026-12-23, [PR 114](https://github.com/AeroVega/finance-tracker/pull/114), based on `e899b98`): a realistic invented history at 725 transactions a year used 42.4% of lean ledger v1's stored-size limit at five years, and year 9 was refused, so 8 years fit against the owner's 10-year pass line. It passed the then-current 100 MB review trigger in year 4 (raised to 1 GB on 2026-12-24). See [five-year storage test](FIVE_YEAR_STORAGE_TEST.md).
- **Review decision storage** (2026-12-24, [PR 115](https://github.com/AeroVega/finance-tracker/pull/115)): the lean encoding (`lean-ledger-v1-records-2`) stores a count in place of each review decision's event ID list. The same history uses 28.9% of the stored-size limit at five years and 14 years fit. The owner raised the saved history review trigger to 1 GB. See [the 2026-12-24 result](FIVE_YEAR_STORAGE_TEST.md#2026-12-24-review-decisions-store-an-event-count).
- **Open and save speed** (owner request, 2026-11-26) merged in [PR 70](https://github.com/AeroVega/finance-tracker/pull/70). A live synthetic run was confirmed 2026-11-27. Independent verification reads run together, and repeated checks are removed. No check is dropped. An admitted Open audits history while it claims the session. Backup and restore are unchanged. See [overlapped verification reads](FULL_SNAPSHOT_STORAGE.md#overlapped-verification-reads-2026-11-26).

## Application features

One line per feature, newest first. The PR holds the detail and evidence; the focused contract holds the rules.

- **Review decision event count and five-year storage test** merged in [PR 114](https://github.com/AeroVega/finance-tracker/pull/114) and [PR 115](https://github.com/AeroVega/finance-tracker/pull/115). See [Five-year storage test](FIVE_YEAR_STORAGE_TEST.md).
- **iPad Activity layout fixes and CSS stacking scale** merged in [PR 113](https://github.com/AeroVega/finance-tracker/pull/113). See [Design § Layering](DESIGN.md#layering).
- **App cleanup, More-page split, and error-registry pruning** merged in [PR 112](https://github.com/AeroVega/finance-tracker/pull/112). Each More drawer row now routes directly to its own page (`#import`, `#storage`, `#migration`, `#backup`, `#workbook`, `#recovery`).
- **Workspace stability and chart edge cases** merged in [PR 111](https://github.com/AeroVega/finance-tracker/pull/111).
- **Planning SVG charts and mobile horizontal Home trend** merged in [PR 110](https://github.com/AeroVega/finance-tracker/pull/110). See [Planning § Visualizations](PLANNING.md#visualizations).
- **Storage, CSV, math, and workspace lifecycle boundary hardening** merged in [PR 109](https://github.com/AeroVega/finance-tracker/pull/109). Added zero-emit TypeScript checking (`tsc --noEmit`) to CI.
- **Guarded-code merge policy removed** in [PR 108](https://github.com/AeroVega/finance-tracker/pull/108). Merges now rely on the required CI checks on `main`.
- **Release-hardening checks and five-year lean-ledger limits** merged in [PR 107](https://github.com/AeroVega/finance-tracker/pull/107).
- **Local sandbox, browser journeys, and scale benchmarks** merged in [PR 106](https://github.com/AeroVega/finance-tracker/pull/106). See [agent verification and benchmarking](AGENT_TESTING_AND_BENCHMARKING.md).
- **Activity grouping by transaction type and full-snapshot v1 migration guide** merged in [PR 105](https://github.com/AeroVega/finance-tracker/pull/105). See [Design § Activity](DESIGN.md#activity) and [Moving a full-snapshot v1 folder to lean ledger v1](LEAN_LEDGER_STORAGE.md#moving-a-full-snapshot-v1-folder-to-lean-ledger-v1).
- **Correction-rule retirement, rule overlap warnings, page split, and first-run states** merged in [PR 99](https://github.com/AeroVega/finance-tracker/pull/99). New corrections no longer create rules; saved rules still replay ([Rules](RULES.md#correction-rules)). The Rules page flags overlaps. Home has a **Start here** checklist. Node tests only; device and live Drive acceptance remain open.
- **Owner tweaks after PR 96** (2026-11-30) merged in [PR 97](https://github.com/AeroVega/finance-tracker/pull/97). Open takes over a live session, so Release is no longer needed and is renamed **Close this folder** ([Takeover on Open](SESSION_COORDINATION.md#takeover-on-open)). A CSV import replaces the migrated months it overlaps everywhere but the Workbook view ([Imports replace overlapping months](HISTORICAL_MONTHLY_SUMMARY.md#imports-replace-overlapping-months)). Home's donut uses category colors. The save bar opens a list of unsaved changes. The inline decision on a linked transfer no longer fails with `invalid-transfer-account` (diagnostic report `6o6p1q2z3t191`). Node tests only; no device or live Drive check yet.
- **Mobile quality of life** (2026-11-29) merged in [PR 93](https://github.com/AeroVega/finance-tracker/pull/93). Category colors, search and collapsible subcategories ([Categories](CATEGORIES.md#colors)). Rule amount conditions and moves to the top, the bottom or by drag ([Rules](RULES.md#amount-conditions)). Activity date and amount search across every date ([Design § Activity](DESIGN.md#activity)). Inline confirmation of unknown posting status, and the owner's Fidelity Run Date rule ([Posting-status corrections](POSTING_STATUS_CORRECTIONS.md#fidelity-run-date-rule)). Match transfers and the Workbook history view. Node tests only; no device or live Drive check yet.
- **Start screen and folder-title data class** (2026-11-29) merged in [PR 95](https://github.com/AeroVega/finance-tracker/pull/95). Guarded: the owner merges after an agent-assisted review. Until a folder is open, Home offers Open, Create, Restore and App settings; the invented-data preview and class selector are gone. See [Class from the folder title](PERSISTENCE_DATA_CLASS.md#class-from-the-folder-title).
- **Scope gaps: reporting** (2026-11-29) merged in [PR 94](https://github.com/AeroVega/finance-tracker/pull/94): Insights, the Savings rate figure, the Net worth card, the Data quality page and a custom month Range. See [Design § Home](DESIGN.md#home) and [Design § Insights](DESIGN.md#insights).
- **Onboarding review** (2026-11-29) merged in [PR 90](https://github.com/AeroVega/finance-tracker/pull/90). It adds the balance check with quiet periods and moves Reconcile into Accounts ([Financial position](FINANCIAL_POSITION.md#balance-check-for-checking-savings-and-credit-cards)). Import suggests the file's dates and preselects the only account. Planning follows the shared period. The interface says "unsaved changes" instead of "staged". See [the review](ONBOARDING_REVIEW_2026-11-29.md).
- **Unique CSV overlaps** auto-match when exactly one existing row fits an incoming row and their posting details agree ([PR 89](https://github.com/AeroVega/finance-tracker/pull/89)). The owner used `036efdb` for several hours on 2026-11-29 and reported it stable.
- **Provisional balance backfill** ([PR 85](https://github.com/AeroVega/finance-tracker/pull/85), [PR 87](https://github.com/AeroVega/finance-tracker/pull/87)): estimated month-end balances from one bank balance. Estimates never complete a month.
- **Rules search and filters** ([PR 86](https://github.com/AeroVega/finance-tracker/pull/86)). Move to top, Move to bottom and drag are on the mobile quality-of-life branch above.
- **Fixes after PR 77** (2026-11-28): older category IDs work in rules and category edits ([PR 78](https://github.com/AeroVega/finance-tracker/pull/78), [PR 82](https://github.com/AeroVega/finance-tracker/pull/82), [PR 83](https://github.com/AeroVega/finance-tracker/pull/83)); opening a saved database shows no confirmation pop-ups, and the account and folder checks still run ([PR 79](https://github.com/AeroVega/finance-tracker/pull/79)); the guarded paths cover only storage, session, Google and backup modules ([PR 84](https://github.com/AeroVega/finance-tracker/pull/84)).
- **UX interaction pass** ([PR 77](https://github.com/AeroVega/finance-tracker/pull/77)): the More drawer, pinned Activity filters, Undo beside Save, and motion. Owner-checked on iPhone.
- **Transfer accounts** ([PR 76](https://github.com/AeroVega/finance-tracker/pull/76)): a transfer names its other account and stays in Needs review until linked. Owner-checked on iPhone.
- **Rules** ([PR 75](https://github.com/AeroVega/finance-tracker/pull/75)): ordered "description contains" rules, applied after a preview. Owner-checked on iPhone. See [Rules](RULES.md).
- **Category management** ([PR 74](https://github.com/AeroVega/finance-tracker/pull/74)): add, rename, nest and delete categories, with a separate income list. Owner-checked with a live Drive save. See [Categories](CATEGORIES.md).
- **Planning** ([PR 69](https://github.com/AeroVega/finance-tracker/pull/69)): monthly budgets and the baseline cash projection. No live Drive save or physical-device check yet. The projection is not usable with real records until every checking and savings account has three checked months and the owner has confirmed the SoFi Checking and Savings import. See [Planning](PLANNING.md).
- **Home periods and categories** ([PR 68](https://github.com/AeroVega/finance-tracker/pull/68)): Month, Year and Lifetime, spending by category and a period-aware trend. See [Design § Home](DESIGN.md#home).
- **History migration page** ([PR 66](https://github.com/AeroVega/finance-tracker/pull/66)): type the old workbook's monthly history in, one year at a time. No live Drive acceptance run yet. See [In-app history migration](HISTORICAL_MONTHLY_SUMMARY.md#in-app-history-migration).
- **Accounts redesign** ([PR 65](https://github.com/AeroVega/finance-tracker/pull/65)): accounts by institution, a 12-month coverage strip and per-account detail. See [Design § Accounts](DESIGN.md#accounts).
- **Activity discovery** ([PR 64](https://github.com/AeroVega/finance-tracker/pull/64)): filters, sorting, month sections and inline review decisions. Later category rules are opt-in; see [Product § 4.6](PRODUCT_DEFINITION.md#46-categories).
- **Redesigned shell and Home** ([PR 62](https://github.com/AeroVega/finance-tracker/pull/62)). See [Design](DESIGN.md).
- **Historical monthly summaries** ([PR 54](https://github.com/AeroVega/finance-tracker/pull/54), [workflow](HISTORICAL_MONTHLY_SUMMARY.md)) are on the served synthetic build.
- **Supported CSV import** for Wells Fargo, SoFi and Fidelity. The owner confirmed the Wells Fargo import, save and reopen path; that is not evidence for the other providers or all devices.
- **Portable encrypted backup and restore** and recovery are implemented. Do not infer live acceptance beyond the evidence in the relevant PRs.
- **VoiceOver** is out of scope, by the owner's 2026-11-26 decision. See [Product § 3](PRODUCT_DEFINITION.md#3-intended-user-and-platforms).

Post-merge Node and Pages workflow success is not an independent live-browser check.

## Acceptance and verification

The table records dated evidence, including the 2026-11-24 GO. It is not a list of open gates.

| Claim | Evidence | Scope |
| --- | --- | --- |
| **Verified** pre-release baseline (2026-12-27) | On `f6c2e9a` (PR 115): `Node contract tests` run `51741649891` passed `test` and `transaction-contracts`; local Node v26.13.1 passed `node scripts/agent-check.mjs --fast` (106 syntax checks, error codes, docs, CSS layers, 7/7 browser journeys), `tsc --noEmit`, and `node scripts/check-apple-ui.cjs` (9/9 viewports, 3/3 extra checks). Live Pages `js/build-info.js` served `f6c2e9a` (from `workflow_dispatch` run `51964941232` on 2026-12-26) with `clientId`, `apiKey`, and `projectNumber` present in `js/google-config.json`. | Local Node, Chromium, simulated Drive, CI, and public static asset check only. GitHub Pages is still `build_type: "legacy"` (branch source), so a repository Settings change to GitHub Actions is needed to prevent unconfigured branch-deploy races. Live Drive and physical iPhone/iPad Safari acceptance remain open. |
| **Verified** release-hardening baseline (2026-12-07) | On `f9f469c` (Node v26.13.1), `FINANCE_EXTENDED_STORAGE_TESTS=1 node --max-old-space-size=768 --test --test-concurrency=1 tests/*.test.mjs` passed 1,452/1,452 in 189.5 s; `node scripts/check-apple-ui.cjs` passed all 9 viewports and 3 UI/diagnostics checks; `FORMAT=lean-ledger-v1 YEARS=1,3,5 node --expose-gc tests/benchmark-snapshot-capacity.mjs` measured 738,226 stored bytes (14.8% of 5,000,000 bytes) at 5 years; `node scripts/bench-app.mjs --years=1,3,5` estimated 1.977 MB (40% of 5 MB) with random UUIDs. | Local Node, Chromium, and simulated Drive only. Does not replace physical iPhone/iPad Safari or live Google Drive checks. |
| **User-confirmed** PR 77 device check (2026-11-28) | The owner deployed `21b82d3` and checked it on iPhone: the More drawer, the Google-boundary behavior, a session-privacy check from a second tab, verified storage, and backup and restore. The sticky filter bar behaved as expected, and the owner accepted the motion quality. The owner accepted the single-tap deletes with Undo (see [Categories](CATEGORIES.md) and [Rules](RULES.md)). | That build and device only. iPad, landscape and a live Drive save of the saved receipt were not reported. `check-apple-ui.cjs` was failing on `main` at the time; it now passes (see the 2026-12-07 baseline above). |
| **User-confirmed** PR 76 device check (2026-11-28) | The owner deployed `0853a04` and saw the Needs review count rise as expected. On iPhone, the owner named an unlinked transfer's other account and linked the suggested match. The owner also ticked **Make a rule from this decision** on that transfer. After saving, releasing and reopening, the pair was out of Needs review. | That build and device only. On `ad1461e` the owner then confirmed on iPhone that a transfer's decision shows no Category field. Filing on import and encrypted backup restore were not reported as part of this check. |
| **User-confirmed** PR 75 device check (2026-11-27) | The owner deployed `3e8acda` and, on iPhone, made a rule, saw how many transactions it would file, edited rules, and saved. Releasing the session and reopening showed the rule edits persisted. The owner also stopped one correction rule from PR 64. | That build and device only. Filing on import and encrypted backup restore were not reported as part of this check. |
| **User-confirmed** PR 74 device check (2026-11-27) | On `5df12b0`, the owner ran a live Drive save and checked category management on iPhone, and reported being happy with the results. That build includes the fix for the Release error in diagnostic report `2c4r5p4t3q725`. | That build and device only. iPad, landscape, and encrypted backup restore were not part of this check. |
| **User-confirmed** open and save speed | On `86d1f2b`: synthetic open 11 s, save 25 s, persistence confirmed. Last reported seed time was 42 s, a separate concern. | The reported workflow only. Not every device, history size or network. |
| **User-confirmed** PR 64 device check (2026-11-25) | The owner deployed `fa25e1d` and, in iPhone Safari, corrected flagged transactions, staged and saved them, and set and cleared filters. The two-tab check passed: a second tab was refused the same Drive folder while the first tab's heartbeat held the claim. The release check also passed. | That build only. Later PR 64 changes (opt-in rules, template notes) were not part of this check. |
| **User-confirmed** PR 57 acceptance (2026-11-24) | Live synthetic acceptance on `58f7a52`; revocation and reconnect on `f387592`. No billing account is linked, so the project cannot be charged. The owner accepted best-effort single-device coordination and the uncertain-last-write procedure, set a 3-month encrypted backup cadence, and set a capacity review trigger (100 MB of saved history, or Open over 60 s on iPhone). On 2026-12-24 the owner raised the saved history trigger to 1 GB. | See the [owner gate record](SECURITY_AND_COST_REVIEW.md#owner-gate-record-2026-11-24). |
| **Verified** pre-cleanup tree | Local extended suite 2,339/2,339. [Node CI 44013565187](https://github.com/AeroVega/finance-tracker/actions/runs/44013565187) passed both required jobs. | That tree, not later changes. |
| **Verified** cleanup | Retained suite 858/858 with no failures or skips. PR 46 merged, then PR 47 removed obsolete formats. Exact-head Node CI 44019112471 passed. Merged `main` `ae10e45` has tree `5c97803`. | Cleanup only. New feature tests and CI are separate gates. |
| **Simulated, not live** | One latency-injected comparison: save 27.80 → 25.97 s, seed 36.02 → 34.94 s. | See [simulator scope](DRIVE_SIMULATOR.md). Google sign-in, Picker and physical Safari are not emulated. |
| **Simulated, not live** (2026-11-26) | Latency model, base `c5bdfcb` against `t3/optimize-drive-load-save`, 3 retained saves: save went from 19.35 s to 8.09 s, open from 12.45 s to 5.23 s, and open with a stale marker from 12.84 s to 5.46 s. | Assumed latencies. See [the measurements](FULL_SNAPSHOT_STORAGE.md#measured-in-the-latency-model). Not live Drive or iPhone timing. |
| **User-confirmed** overlapped reads (2026-11-27) | Live synthetic run of `t3/optimize-drive-load-save`: open 5 s, save of 3 changes 8 s. Release then reopen confirmed persistence. After a tab closed without releasing, a second tab reopened the folder through the recovery flow in nearly the time of a regular open. | One synthetic folder. Device, exact head SHA, backup and restore were not recorded or exercised. |

**Deployment** must be checked independently: verify the served source stamp and generated Google configuration. Branch-source Pages publication can omit those generated assets, and CI success alone does not prove a usable configured deployment. The [Nov 23 verification update](SECURITY_AND_COST_REVIEW.md#november-23-verification-update) records one checked build.

### v1.0.0 owner acceptance

**User-confirmed, 2026-12-30.** The owner has used the current deployed app for about a week. Normal CSV imports across all tracked accounts, review of every flagged transaction, save, close, and reopen worked. The owner reports no outstanding review items or unresolved functional problems. Month-end balance entry is planned ordinary use, not a completed test. The precise served commit, devices, and individual test dates were not recorded. This is practical owner acceptance of the normal workflow, not a fresh synthetic test suite.

The owner is the sole intended user. Prior accepted manual checks and current applicable automated evidence can satisfy unchanged requirements. Do not demand a repeat of completed acceptance work or cosmetic review without evidence of a defect or a change that affects it. The exact-device matrix, dedicated multi-provider synthetic journey, and unexercised planning cases were not reported as freshly completed. Retain those limitations and use focused verification if a relevant fault or change warrants it.

**User-confirmed, 2026-12-31.** The owner exported an encrypted backup, restored it into a separate empty folder, opened the restored copy, and verified its data. This satisfies the requested post-PR 115 restore check. The exact build and device were not recorded.

**Open engineering checks.** The owner found duplicate outgoing transfers after overlapping CSV imports on 2026-12-31. PR 117 adds a conservative SoFi overlap review and explicit duplicate resolution. The owner verified four duplicate repairs survived save and reopen on a restored copy. A wider export revealed a further duplicate with a dash versus bullet in its SoFi transfer description. The candidate now recognizes that narrow variant for review and explicit duplicate resolution. Verify this last case on the served candidate before release. Required CI on its final head, served build/configuration verification, Pages source and zero-cost posture still need confirmation before tagging. Do not claim those checks have passed until verified. No new application feature or broad polish pass is required. The owner will merge and tag only after the acceptance record and release checks are satisfactory.

## Authorization and data boundaries

- Use invented fixtures for development and verification. Do not give agents or test jobs real transaction records, the private workbook, owner Drive financial data, or production credentials.
- Do not access, delete or modify existing Drive folders as part of code cleanup.
- Preserve the $0 recurring-cost constraint, permanent manual file imports, no stored bank passwords and no unauthorized scraping.
- Green tests, owner synthetic acceptance, a merge and a deployment are distinct facts.

## Next work

See the [roadmap](ROADMAP.md) for dated work to v1.0.0 and [release working rules](NEXT_STEPS.md). Do not reopen accepted performance or recovery gates without a demonstrated defect. Revisit performance only for a demonstrated workload or regression, without weakening verification. Legacy Excel migration stays a separate workflow.

## Reading map

[Agent quick start](AGENT_QUICK_START.md) · [Documentation map](README.md) · [Canonical financial model](CANONICAL_LEDGER_CONTRACT.md) · [Session coordination](SESSION_COORDINATION.md) · [Drive response bounds](DRIVE_RESPONSE_BOUNDS.md) · [Diagnostics](APP_DIAGNOSTICS.md) · [Testing](TESTING.md) · [Product definition](PRODUCT_DEFINITION.md)
