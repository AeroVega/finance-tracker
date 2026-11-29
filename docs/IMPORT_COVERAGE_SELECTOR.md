# Declared import coverage selector

**Status:** Reusable component integrated into the supported CSV workflow on PR53, with a standalone synthetic demonstration retained. This integration is not complete Alpha acceptance or real-data authorization.

## Semantics

Observed transaction dates describe rows found, not completeness. Suggestions fill the fields and never confirm a declaration:

- Source coverage metadata, when the file has it.
- Otherwise the first and last usable transaction dates (owner decision, 2026-11-29). An export covers at least those days, so this suggestion never claims more than the file shows. The owner widens it to the export's real range.
- When the day after a prior confirmed coverage end is earlier than the suggested start, a **Start on …, the day after your last import** button sets it. Choosing it declares that nothing happened on the days in between.

Days inside a confirmed range that have no transactions count as covered. The component never expands a range to fit outliers or removes rows.

The caller supplies usable transaction dates as ISO dates or objects with a date and optional rowReference, rowOrdinal, or row. Invalid observed values remain visible as review findings. Every usable date outside the inclusive range is reported with its row reference where available.

## API

Import mountImportCoverageSelector from components/import-coverage-selector.mjs. Supply a container element, observedDates, optional sourceCoverage {start,end}, optional priorConfirmedCoverageEnd, optional contextKey, optional confirmButton (default true), and onConfirm/onCancel/onInvalidate callbacks.

With `confirmButton: false`, the component shows no Confirm button. It confirms valid dates as it shows them, and every edit invalidates that confirmation before the new dates are confirmed. The supported CSV workflow uses this mode: pressing **Import transactions** is the explicit act that accepts the dates on screen, and nothing is recorded before it.


Example caller setup:

    let acceptedCoverage = null;
    const selector = mountImportCoverageSelector({
      container: document.querySelector("#coverage"),
      observedDates: [{ date: "2024-02-01", rowReference: 2 }],
      sourceCoverage: { start: "2024-02-01", end: "2024-02-29" },
      onConfirm(result) {
        // Persist/accept only in the later caller workflow, not in this component.
        acceptedCoverage = result.coverage;
        const observedRange = result.observedDateRange;
      },
      onCancel() { /* accept nothing */ },
      onInvalidate(event) {
        // Clear any caller-owned accepted declaration immediately.
        acceptedCoverage = null;
        document.querySelector("#result").textContent = "Needs review: " + event.reason;
      }
    });

The returned instance exposes getState(), updateContext(next), reset(), and destroy(). updateContext replaces file context, reapplies suggestions, and invalidates confirmation. reset restores current suggestions. destroy is idempotent, removes the instance's delegated click/change/keydown listeners, clears rendered content and clears model state.

The onInvalidate callback is the caller-visible revocation contract. When a previously confirmed result is cleared by an edit, reset, context replacement, cancellation, or destroy, it receives `{status: "invalidated", reason, previous}`. Reasons are `date-edit`, `reset`, `context-replaced`, `cancelled`, and `destroyed`; `previous` is the prior confirmation result. The caller must immediately stop presenting that result as accepted and clear any caller-owned accepted declaration. No invalidation callback is emitted when no confirmation existed.

The onConfirm callback is emitted only after explicit user activation and valid dates, start <= end, at least one usable observed date, no malformed observed date values, and no out-of-range dates. It receives {status: confirmed, coverage, observedDateRange}. The coverage object contains start, end, and provenance: kind user-confirmed, coverageSource (source-metadata only when both metadata dates are valid and unchanged; otherwise user-declaration), confirmationMethod explicit-component-confirmation, sourceMetadata, priorConfirmedCoverageEnd, and contextKey. observedDateRange is the minimum/maximum usable transaction date and remains separate from declared coverage. This provenance records the user's explicit declaration; it does not certify provider completeness, parsing correctness, or reconciliation. Cancellation returns accepted:false and never calls onConfirm; it is terminal until reset or context replacement.

## Interaction and accessibility

Two independently navigable, Monday-first calendars are rendered alongside two independently editable native date fields. Arrow keys move by day/week; Home/End move to week boundaries; PageUp/PageDown navigate months. Calendar controls and date inputs have accessible names and visible focus. Layouts collapse to one calendar column on narrow screens; calendar and action controls have 44px minimum heights.

## Synthetic demonstration

Run a local static server from the repository root, e.g. python3 -m http.server 8000, then open /prototype/import-coverage-selector.html. The fixture uses invented dates and row references only.

## Tests

Run `node --test tests/import-coverage-selector.test.mjs`. Component validation and lifecycle failures use the established `fail()`/`AppError` contract with existing registered `invalid-options` and `unknown` codes; no shared registry change is needed. The component is now included in the shipped diagnostic source inventory, error-code audit, and browser-module syntax checks.

## Remaining limits

This component does not parse files, decide parser row validity, map accounts, prepare canonical imports, reconcile duplicates, persist transactions, retain source files, or provide provider-file acceptance. The future caller must pass dates it considers usable and retain source rows independently. Physical iPhone/iPad Safari, VoiceOver, touch/keyboard interoperability, and owner integration acceptance remain outstanding. No real financial data, private workbook, Drive, or production credentials were used. No merge or deployment is included.

### Application empty-export adapter

The supported CSV workflow may pass `reviewedEmptyExport: true` only for a recognized header-only export after explicit owner confirmation. This permits a date declaration with zero observed items; it never permits malformed dates or implies reconciled completeness. The structured confirmation provenance records this fact and the file/account context. Other callers retain the default review-required behavior when no usable dates exist.
