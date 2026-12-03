# Roadmap to v1.0.0

**Plan date:** 2026-12-02

**Target:** v1.0.0 on 2027-01-01, conditional on every release gate.

This roadmap schedules the unfinished work only. Completed milestones are omitted. [Current state](CURRENT_STATE.md) records implementation and authorization facts. [Next steps](NEXT_STEPS.md) records release working rules. [Product definition](PRODUCT_DEFINITION.md) owns the v1.0.0 scope. [Release verification](RELEASE_VERIFICATION.md) owns the manual release checklist.

## Remaining milestones

| Due date | Owner | Milestone and exit condition |
| --- | --- | --- |
| 2026-12-04 | Engineering | Reconcile every v1.0.0 requirement against the current app and its tests. Record only verified gaps as scoped work, with a named acceptance check and owner. Confirm each capability has an honest empty, partial, stale, and failure state where applicable. |
| 2026-12-08 | Engineering, owner review for guarded changes | Deliver the full-snapshot v1 deprecation notice and guided migration instructions. The steps must create a new empty lean-ledger folder, verify the restored records, and preserve the original folder unchanged. Pass focused tests and the required guarded-code review. See [ADR-012](ARCHITECTURE_DECISIONS.md#adr-012-lean-ledger-v1-storage-redesign). |
| 2026-12-09 | Owner, with engineering support | Complete the live synthetic lean-ledger check on iPhone. Create a folder, import a supported CSV, save, close, reopen, create an encrypted backup, and restore it to a new folder. Record the build and observed result. |
| 2026-12-12 | Engineering | Complete any confirmed v1 scope gaps and release hardening. Verify import reconciliation, financial totals, history provenance, balances and holdings, report coverage, projection prerequisites, and empty or partial states against invented fixtures. Measure a five-year synthetic history against lean ledger v1's stored-size limit and record the supported result. |
| 2026-12-16 | Owner, with engineering support | Finish acceptance on a named build. Complete one synthetic Alpha journey from provider CSV import through review, correction, position and coverage checks, explicit save, independent reopen, encrypted backup, and restore comparison. Also use invented SoFi Checking, SoFi Savings, and Fidelity exports, then save and reopen. Set a budget and projection exclusion, then save and reopen. The owner alone checks that the previously entered workbook history survives save and reopen and matches the Home trend. Keep private values out of the repository and logs. Keep the projection unavailable when its checked-month prerequisites are unmet. |
| 2026-12-18 | Owner, with engineering support | Complete the physical-device pass on iPhone and iPad across every tab. Check standalone launch, keyboard use, safe areas, portrait, landscape, navigation, and long or missing content. Record any release-blocking defect. |
| 2026-12-19 | Engineering | Freeze features. Build a release candidate and pass the full Node suite, the nine-viewport Apple UI check in Chromium, relevant financial-invariant checks, and the [release safeguards checklist](RELEASE_VERIFICATION.md). Resolve all failures before proceeding. |
| 2026-12-23 | Engineering | Verify the release candidate deployment independently. Confirm the served source stamp, Google configuration, release profile, workflow result, served commit, and zero recurring cost. Run the required three-month encrypted backup and restore check. Record deployment and device acceptance as separate evidence. |
| 2026-12-27 | Owner | Review the complete acceptance record, known limitations, unresolved risks, cost posture, and release safeguards. Accept the release or identify the exact blocking gate. Do not treat the standing authorization for real-data use as release acceptance. |
| 2026-12-30 | Engineering | Prepare and deploy the final candidate with version 1.0.0, a short guide for the weekly check-in and imports, and release notes that state supported behavior and known limitations. Rerun the full release checks on the exact candidate commit. Confirm its served source stamp, Google configuration, release profile, workflow result, and served commit. |
| 2027-01-01 | Owner | Tag and release v1.0.0 only if every gate passes and the owner accepts the evidence. Otherwise move the release date without weakening correctness, privacy, recovery, or financial-data safeguards. |

## Dependencies and release rules

1. Finish the scope reconciliation before adding work. Build only gaps confirmed against the owner-approved [minimum v1.0.0 scope](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05).
2. Complete the migration instructions before asking the owner to use them. The source folder remains unchanged throughout migration.
3. Complete automated and synthetic checks before live synthetic acceptance. Complete live acceptance before the feature freeze.
4. Run final deployment and release checks against the exact release candidate. A successful CI or Pages run does not prove which build is served.
5. Keep invented data in development, tests, CI, diagnostics, and public artifacts. Never put private financial data or credentials in the repository or logs.
6. Guarded-code changes require owner merge after agent-assisted review. Other changes follow the repository's required-check merge policy. This roadmap does not authorize a merge, deployment, or production configuration change.

## Release blockers

Incorrect totals, duplicate or missing financial records, data loss, privacy failures, failed recovery, or an unverified deployed build block release. The owner may accept documented cosmetic defects after reviewing the evidence. January 1 is a target, not a reason to lower a gate.

## Deferred work

Dashboard customization, live investment pricing, investment performance calculations, advanced tax-lot analysis, debt-payoff modeling, sophisticated forecasting, goals, saved what-if scenarios, advanced budget customization, additional institution integrations, and simultaneous multi-device editing remain outside v1.0.0. The [product definition](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05) records the full deferred scope. A later release requires a separate product decision.
