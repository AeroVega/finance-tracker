# Financial position and reconciled coverage

**Status:** Synthetic-only implementation under the owner's November 10, 2026 approval of the financial-position plan. Real-data authorization is recorded only in [Current state](CURRENT_STATE.md#owner-decision-go-for-real-financial-data). Merge, deployment and live Drive tests require separate authorization.

## Scope and sources

This milestone adds dated balances, dated holdings evidence, explicit balance-conflict decisions, account closure evidence and account/month reconciliation to the existing canonical workspace. It uses the existing canonical ledger, verified store, transaction/recovery machinery and portable backup. It does not add a database, external pricing, performance calculations, debt forecasts or historical-workbook migration.

Transaction imports remain evidence of activity. The supported Fidelity history CSV is not a holdings or account-valuation export. A trade price, quantity, dividend, contribution or running sum of transactions must not become an invented market value. The existing CSV parser does not gain an unsupported balance/holdings importer in this milestone.

Every balance has an account, effective date, exact amount, account currency, basis and source reference. Statement, provider and manual records remain distinguishable from derived estimates. References in the bundled fixture are deliberately invented. Agents must not substitute actual account identifiers or financial records in code, tests, screenshots or public PR material.

## Point-in-time rules

- Select the latest applicable balance date at or before the requested as-of date. Future snapshots cannot affect an earlier view. Do not roll a stale balance forward by adding transactions.
- Preserve all competing same-date evidence. A differing amount requires an explicit selection and reason. A resolution names the full candidate set and the chosen record. New contradictory evidence reopens the conflict rather than inheriting an old choice silently. Corroborating evidence with the same selected date and exact value does not revoke existing reconciliation or closure references.
- Show the selected balance's effective date, source, basis and freshness. The initial warning threshold is more than 35 calendar days. A value exactly 35 days old is not stale. No live-current claim follows from a dated value.
- Missing and unresolved balances remain unavailable. Known assets, liabilities and net worth are labeled subtotals for the selected account scope. Withhold complete totals when that scope is not fully supported. Separate currencies; no implicit exchange rate or cross-currency total.
- Checking, savings, brokerage and retirement balances are assets. Credit cards, mortgages and auto loans are liabilities. Debt balances represent amounts owed, not negative asset entries or invented payment components. Unsupported account types remain visible and block complete claims.
- Investment account balances count once. Holdings are dated supporting evidence, never an additional asset total. Unsupported holdings and mismatches remain visible. No source trade row is promoted to a holding.
- Account closure is explicit and append-only. Closure needs a zero balance anchor and source evidence. It applies on its effective date, preserves account identity and prior balances, and remains incomplete when later activity, unresolved source evidence or nonzero holdings contradict it. Missing imports never imply closure.

## Reconciliation is a calculated result

Declared import windows, observed activity dates and reconciled-complete coverage answer different questions. A dated balance alone does not establish complete activity history.

For each account/month the model checks declared coverage, unresolved observations, posting/date/money support, opening and closing balance anchors, balance conflicts, reconciliation evidence and exact movement discrepancy. Invalid or unknown source dates cannot be silently filtered out to make a month complete. Pending items remain visible and do not enter finalized movement.

Bank and credit-card reconciliation uses the effective canonical amounts, including transfers and card payments. Movement uses a known posting date, falling back to the source effective date for other posted activity; refunds require their posting date. This prevents a January pending item or refund that posts in February from entering January movement. It does not use the spending report subtotal. Card activity signs invert when checking the amount owed. Manual corrections affect the rollforward while preserving original source evidence.

### Balance check for checking, savings and credit cards

The owner chose this rule on 2026-11-29. Its code is `js/balance-check.mjs`.

A balance check runs between each pair of consecutive independent balances for one account. Independent means statement, provider or manual basis. A derived estimate is never one end of a check. A same-date conflict blocks the checks on both sides until a resolution selects one balance.

A check from balance A on date `a` to balance B on date `b` covers the days after `a` through `b`. It matches when all of these hold:

- Declared coverage reaches every day in that stretch. Declared coverage is the union of import runs and quiet periods.
- No source row with a date in the stretch waits for a decision, and no source row for the account has an unreadable date.
- No activity in the stretch has an unknown or reversed status or an unknown amount, and no refund for the account lacks its posting date.
- No active quiet period that overlaps the stretch contains an activity.
- A plus the posted movement in the stretch equals B exactly. Credit card movement uses the amount-owed sign.

Pending activity stays out of the movement, as it does in a bank's posted balance. It still keeps its own month from completing.

A calendar month of one of these accounts is complete when matching checks cover every day of it, and no month-level reason above applies. A valid month-end reconciliation still completes a month. A reconciliation that used an estimated balance stays in the ledger, but it does not block a later independent check. Two balances months apart therefore check every month between them. A missing transaction and a duplicate of the same amount in one stretch cancel out; more balances narrow that risk, and a mismatch names the stretch to look at.

Inside a matching check, the balance at the end of any day is exact: the first balance plus the posted movement through that day. The cash projection uses it as its starting balance when no month-end statement exists. A balance is never calculated outside a matching check.

### Quiet periods

A `quiet-period` position record states that an account had no transactions from `start` through `end`. It needs a source with kind `manual` or `statement`. It counts as declared coverage, like an import run, for checks, month coverage, backfill and the import start suggestion. A `quiet-period-withdrawal` names one quiet period and a reason, and removes it; a quiet period can be withdrawn once. A transaction inside an active quiet period blocks every overlapping check and calendar reconciliation. The backfill also refuses a contradicted quiet period in its coverage window.

### Provisional cash balance backfill

In an account's detail, **Estimate month-end balances** starts from one of the account's bank balances, the calculation anchor. The balance date must fall inside declared coverage. The planner calculates estimates for every fully covered month end before and after the anchor inside the same continuous declared coverage window. It stops at coverage gaps and leaves partial months without month-end estimates.

For month ends before the anchor, the calculation subtracts posted movement after the month end through the anchor date. For later month ends, it adds posted movement after the anchor date through the month end. Credit card movement uses the liability sign convention. The preview refuses unknown dates or amounts, unresolved source rows, pending or unresolved activity, refunds without a posting date, and conflicts or differences with existing month-end balance evidence. It stages estimates as append-only balance snapshots with the starting balance, activity IDs, date range and exact movement recorded as derivation evidence. An estimate becomes stale when its amount, activity, or required coverage no longer agrees with the ledger. Withdrawing a quiet period stales an estimate only when the required coverage is no longer supported. You can refresh a stale estimate from the same independent balance. The app keeps the earlier estimate and records a balance resolution that selects the refreshed estimate.

Estimates appear in position views as estimates. Account-month coverage uses the **Estimated balance** state when estimates are the only missing evidence. A month that uses a derived opening or closing balance stays incomplete even when the arithmetic difference is zero, and an estimate never ends a balance check. The backfill never writes reconciliation events. A statement or other independent balance record is still required for reconciled-complete coverage. Investment and loan accounts stay on statement-based reconciliation because transaction activity does not establish their historical value.

The workspace supports manual account creation, dated holdings entry, holdings-conflict selection, cash/card reconciliation and investment/loan statement components. These are explicit synthetic inputs, not provider file importers. Complete and partial holdings sets remain distinct. Same-date holdings conflicts require an append-only holdings-resolution with a reason and the exact candidate set.

Investment and loan statements may use explicitly evidenced statement components rather than inferring market changes or a principal/interest split from cash movement. A component needs its own statement reference. An optional explicit full-month statement declaration can supply declared coverage for a manual investment or loan statement without fabricating a CSV import. It must match the selected calendar month exactly. It does not bypass anchor, discrepancy, posting or unresolved-evidence checks. An unsupported or missing method stays incomplete.

A reconciliation event is a request supported by evidence, not a trusted `complete` flag. Reports recompute the result after new imports, corrections, decisions and balance evidence. A previously reconciled month can become incomplete without rewriting or deleting its prior audit event.

## Compatible records and recovery

The version-1 ledger gains an optional `positionEvents` collection. Old six-collection ledgers remain readable and keep their exact graph, including the absence of this property. The collection is added only when needed. New immutable records carry an event ID, command ID, timestamp, account ID and event type. A derived balance snapshot records its selected anchor, movement date range, exact movement and contributing activity IDs. The current app recomputes this evidence. New activity or a correction that changes the calculation marks the estimate stale.

The records are indexed in both supported per-record v1 and fragmented v3 layouts. They cannot be hidden in index metadata, rewritten or removed on later saves. Deprecated standalone grouped v2 remains refused. Existing old app versions cannot safely read the new collection; they must refuse it rather than discard it. Keep a reviewed compatible app version for reopening an upgraded copy.

Workspace position changes are staged. Explicit save uses the same verified storage path as activity corrections. Undo can remove a staged change before saving, and reverting restores the exact loaded baseline. Persisted changes need additional events. A lost save response blocks blind retry and editing until recovery/verified reopen resolves the outcome. Portable export and restore preserve position events and validate their history with the other canonical records.

## Adversarial review follow-up

The [PR36 review](archive/PR36_ADVERSARIAL_REVIEW.md) records reproduced financial and audit-integrity defects, corrections, editor improvements, scoped CPU measurements and the remaining rendered/device acceptance limits. Position reports reuse a defensive snapshot during search and pagination without changing financial scope or losing unfinished conflict decisions.

## Page layout

**Accounts** lists balances by institution, each account with 12 months of calculated account-month coverage. An account's detail holds its balance check (checking, savings and credit cards), the balance form, dated balance observations, coverage gaps, holdings (investment accounts) and the holdings and closure editors; see [Design § Accounts](DESIGN.md#accounts). Investment and loan statements are checked on the **Statement check** page, opened from a month in the account's coverage. Setup, undo/revert, reopening and release are on **Storage**. The compact draft bar offers explicit saving when needed. Page changes preserve the mounted editors and staged ledger.

## Invented scenario and acceptance

`createSyntheticFinancialPosition()` supplies six invented USD accounts as of January 31, 2025:

| Measure | Exact amount |
| --- | ---: |
| Checking | 2,200.00 |
| Savings | 2,500.00 |
| Brokerage account total | 5,000.00 |
| Credit card owed | 300.00 |
| Mortgage owed | 99,000.00 |
| Auto loan owed | 8,000.00 |
| Assets | 9,700.00 |
| Liabilities | 107,300.00 |
| Net worth | -97,600.00 |

The brokerage holdings support its 5,000.00 total. They are not added again. January checking, savings and card activity reconcile against December 31 and January 31 statements. Investment and loan activity coverage is intentionally incomplete; their dated balances do not prove full history.

**Verified adversarial follow-up on Node 24.22.1:** The serial suite passed 1,097/1,097 tests with no failures or skips, including manual account/holdings/component entry, no-CSV reconciliation and the review regressions:

```sh
node --max-old-space-size=768 --test --test-concurrency=1 tests/*.test.mjs
```

Changed JavaScript modules passed `node --check`; `git diff --check` and changed-document relative file links passed. Independent review reproduced and verified fixes for cross-month observations, missing monetary evidence, refund/posting dates and contradicted closures. These checks use synthetic records and controlled in-memory storage, not live Google.

**Unverified:** Actual rendered browser/device behavior and live synthetic Drive flows. Local Chromium could not create its required socket in this environment; the provided browser could not reach the local server. Node 26 verification is delegated to the repository CI and must be checked on the published head.

Owner acceptance should cover:

1. Choose **Explore a synthetic preview** from Overview, or **More → Sample data → Load invented balances and reconciliation**, without Google access. Select January 31, 2025 and inspect dates, sources, amounts and January coverage.
2. Move the as-of date before the first balance and beyond the freshness threshold. Confirm missing and stale labels. Change account scope without letting transaction search change totals.
3. Stage conflicting same-date balance evidence. Confirm the conflict withholds the affected amount until an explicit reasoned selection. Inspect all original evidence after resolution.
4. Add an invented mortgage or auto-loan account and stage a dated balance. Enter a complete or partial holdings set, then correct and resolve same-date conflicting holdings. Stage statement components using separate evidence references and an explicit full-month declaration. Confirm a discrepancy or unresolved source still prevents completeness. Undo these changes and revert a mixed activity/position draft. No operation should write before explicit save.
5. Save to a newly chosen empty synthetic folder, independently reopen and compare position, source evidence and audit history. Export/restore into another fresh synthetic copy and compare again. These live actions are owner-run only.
6. Interrupt a synthetic save, recover and independently reopen before retrying. Retain uncertain copies and record the actual outcome.
7. Check narrow iPhone and iPad Safari layouts, keyboard focus, long evidence, repeated actions and cancellation. Record device and source SHA. Emulated desktop-browser checks do not replace physical Safari evidence.

No automated in-memory test proves live Google behavior, actual device behavior or production authorization. The full Alpha exit still requires the other steps in [next steps](NEXT_STEPS.md).
