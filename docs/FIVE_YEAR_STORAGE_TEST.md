# Five-year storage test

This page records the realistic five-year storage test for lean ledger v1. It closes the 2026-12-12 row of the [roadmap](ROADMAP.md): "Measure a five-year synthetic history against lean ledger v1's stored-size limit and record the supported result."

**Supported result:** lean ledger v1 holds five years of a realistic invented history at the owner's volume, at 42.4% of the stored-size limit, but it refuses the save in year 9, so it supports 8 years, short of the 10-year pass line.

## Run

- **Date:** 2026-12-23.
- **Code:** branch `test/five-year-storage`, based on `main` at `e899b98`. No app code changed. The run used only the fixture, the benchmark options and the test added on the branch.
- **Node:** v22.24.0 on Linux. Seed 1.
- **Data:** invented only. The fixture generates every name, amount and account.

Run the measurement:

```sh
node scripts/bench-app.mjs --fixture=realistic --years=5 --find-limit --saves-per-year=50
```

The run took 691 seconds to build and measure the owner-volume history and 435 seconds for the double-volume history. Add `--breakdown` to print each stored collection gzipped alone, and `--save=<file>` to keep the JSON results. A second run with `--breakdown` and without `--find-limit` reproduced every byte count below.

Run the regression test, under 30 seconds:

```sh
node --test tests/five-year-storage.test.mjs
```

## Pass lines and sources

| Constant in `scripts/bench-app.mjs` | Value | Source |
| --- | --- | --- |
| `PASS_SHARE` | 0.5 of each limit at five years | Owner choice, five-year storage test plan, 2026-12-10 |
| `MIN_YEARS_SUPPORTED` | 10 years | Owner choice, five-year storage test plan, 2026-12-10 |
| `SAVES_PER_YEAR` | 50 saves a year | Owner choice, five-year storage test plan, 2026-12-10 |
| `OWNER_TRANSACTIONS_PER_YEAR` | 725 | [Lean ledger storage limits](LEAN_LEDGER_STORAGE.md#limits) |
| `DRIVE_REVIEW_TRIGGER_BYTES` | 100 MB of saved history | [Owner review trigger](FULL_SNAPSHOT_BACKUP_RECOVERY.md#retention-and-capacity), 2026-11-24 |
| `PHONE_OPEN_REVIEW_SECONDS` | 60 seconds to open on the iPhone | [Owner review trigger](FULL_SNAPSHOT_BACKUP_RECOVERY.md#retention-and-capacity), 2026-11-24 |

The limits are the lean ledger v1 limits in `js/lean-ledger-codec.mjs`: 5,000,000 stored bytes and 32 MiB, 33,554,432 bytes, of records.

## Results

| Measure | Result | Pass line | Outcome |
| --- | --- | --- | --- |
| Stored bytes at 5 years, 725 a year | 2,120,750 bytes, 42.4% of the limit | 50% | Pass |
| Record bytes at 5 years, 725 a year | 12,826,294 bytes, 38.2% of the limit | 50% | Pass |
| Stored bytes at 5 years, 1,450 a year | Refused with `byte-limit`, over 5,000,000 bytes | 50% | Fail |
| Record bytes at 5 years, 1,450 a year | 27,838,741 bytes, 83.0% of the limit | 50% | Fail |
| Years that fit, 725 a year | 8. Year 9 is refused with `byte-limit` on stored bytes | 10 years | Fail |
| Drive space after 5 years at 50 saves a year | 257.9 MB in 250 saves. It passes 100 MB in year 4 | Review trigger, not a failure | Review in year 4 |
| Modelled phone open at 5 years | 5.41 s, 33 requests, 2,085 KB down. Save 14.02 s | 60 s | Pass |

The owner-volume history has 3,799 transactions at five years. The double-volume history has 7,404.

Each year, as the benchmark grew the history:

| Year | Stored bytes | Share of 5,000,000 | Record bytes | Share of 32 MiB |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 311,731 | 6.2% | 2,419,272 | 7.2% |
| 2 | 654,652 | 13.1% | 4,850,047 | 14.5% |
| 3 | 1,227,418 | 24.5% | 7,667,874 | 22.9% |
| 4 | 1,835,561 | 36.7% | 10,543,406 | 31.4% |
| 5 | 2,120,750 | 42.4% | 12,826,294 | 38.2% |
| 6 | 2,914,383 | 58.3% | 16,062,462 | 47.9% |
| 7 | 3,714,224 | 74.3% | 19,305,677 | 57.5% |
| 8 | 4,968,411 | 99.4% | 23,422,567 | 69.8% |
| 9 | Refused | | 26,972,210 | 80.4% |

The stored-size limit binds before the record limit.

## Why the stored size grows faster each year

Each collection gzipped alone at five years, from `--breakdown`:

| Collection | Records | Gzip bytes alone |
| --- | ---: | ---: |
| `observations` | 5,400 | 891,481 |
| `reviewDecisions` | 20 | 677,306 |
| `events` | 3,801 | 349,292 |
| `imports` | 300 | 147,610 |
| `positionEvents` | 360 | 17,048 |
| `activities` | 3,799 | 13,411 |
| Other collections | 298 | 22,366 |

Twenty review decisions take about a third of the stored bytes. Each review decision stores `existingEventIds`, the ID of every financial event in the ledger when the owner made the decision. A decision made in year five lists up to about 3,800 random IDs, and random IDs barely compress. So the cost of one decision grows with the history, and the total grows with the square of the history. The fixture makes about four review decisions a year. More decisions bring the limit sooner, and fewer push it later.

Observations are the other large part. Every monthly export overlaps the previous one by 12 days, so about 1.4 observations are stored for each transaction. Each observation keeps the source row, its SHA-256 fingerprint and random IDs.

## Comparison with PR 107

[PR 107](https://github.com/AeroVega/finance-tracker/pull/107) measured the dense fixture on `f9f469c`, recorded in the [roadmap](ROADMAP.md):

| Five-year measure | Dense fixture, PR 107 | Realistic fixture, this test |
| --- | ---: | ---: |
| Transactions | 11,700 | 3,799 |
| Stored bytes | 738,226, 14.8% | 2,120,750, 42.4% |
| Stored bytes with random IDs, estimated | 1.977 MB, 40% | Measured, IDs are random |
| Record bytes | 20,216,185, 60.2% | 12,826,294, 38.2% |
| Stored bytes per transaction | 63 | 558 |

The dense fixture has three times the transactions and one third of the stored bytes. It repeats 180 short descriptions a month, uses sequential IDs, imports each account once and has no review decisions, overlapping exports, rules, budgets, balances or holdings.

## What the fixture contains

`tests/helpers/five-year-history-fixture.mjs` builds the history one month at a time through the app's own APIs: `parseProviderCsv`, `prepareCanonicalImport`, `applyReviewDecision`, `applyFinancialEvents`, `applyRuleEvents`, `applyCategoryEvents`, `applyPlanningEvents`, `applyPositionEvent` and `prepareHistoricalSummaries`.

- Five accounts: SoFi checking and savings, Wells Fargo checking and credit card, and a Fidelity brokerage.
- About 725 transactions a year, plus Fidelity rows: two paychecks a month and a bonus twice a year, rent, three bills, transfers between the accounts, card purchases from 300 invented merchants, returns and Fidelity contributions, purchases, dividends and reinvestments.
- One CSV export per account each month, in each provider's supported format. Each export starts 12 days before the month, so it overlaps the previous one. SoFi rows from the last two days of a month are pending in that export and posted in the next.
- Seeded random UUIDs, so the IDs compress like real ones.
- Rules file most purchases, and the owner files most of the rest by hand. More than 95% of bank and card transactions end up classified. Fidelity rows stay unclassified because the app gives them an unknown lifecycle.
- Three recategorizations a month, a few bank corrections and returns a year, and links for most transfers.
- Forty categories, 20 of them added, and sixty rules. A few categories and rules change each year, and the rule order changes each quarter.
- Month-end statement balances for every account and complete monthly holdings for the brokerage, with seven funds and a cash position.
- Fifteen budget targets, set every January and July, and a few projection exclusions a year.
- Five years of workbook history before the ledger starts, accepted in one batch.

The fixture leaves out three parts that have no public input it can control: Insights dismissals, historical reconciliations, and quiet periods, account closures and statement reconciliations. `FIVE_YEAR_FIXTURE_OMISSIONS` lists them with the reasons.

## Limits of this test

- The data is invented. The owner's descriptions, number of review decisions and export habits set the real growth. Real data may grow faster or slower.
- The Drive space model charges every save the stored size at the end of its month, which slightly overstates saves made earlier in that month.
- Open time is modelled with the `phone` latency profile and the invented HTTP Drive in Node. It is not an iPhone or a live Drive timing.
- Memory use on the iPhone is not measured.
- `--backup-out` writes an encrypted backup of the measured ledger for a device restore check. This run did not use it.
