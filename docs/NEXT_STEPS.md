# Next steps

**Updated:** 2026-12-30
**Release target:** v1.0.0 on 2027-01-01, conditional on every release gate.

The dated execution plan is the [roadmap to v1.0.0](ROADMAP.md). It lists unfinished milestones only and sets an owner, due date, and exit condition for each one. The [product definition](PRODUCT_DEFINITION.md) owns release scope. [Current state](CURRENT_STATE.md) owns implementation evidence and authorization.

## Working rules

- Reconcile each proposed task against the owner-confirmed [minimum v1.0.0 scope](PRODUCT_DEFINITION.md#minimum-coherent-v100-scope-owner-confirmed-2026-11-05). Do not add dashboard customization or other deferred capabilities to the release.
- Use invented records in development, tests, CI, diagnostics, and public artifacts. The owner performs any live synthetic acceptance using the steps in the roadmap.
- Keep implementation, automated checks, physical-device acceptance, deployment, and the served commit as separate evidence.
- Apply the [release safeguards checklist](RELEASE_VERIFICATION.md) to the final candidate using the [dated owner acceptance record](CURRENT_STATE.md#v100-owner-acceptance). Repeat only checks justified by a change or a material unresolved risk.
- Keep the three-month encrypted backup cadence and the capacity-review triggers in [current state](CURRENT_STATE.md#acceptance-and-verification).
- After v1.0.0, maintain the app for normal single-user use. Do not schedule further polish or feature sprints without an owner request or a demonstrated defect. Move the release date if correctness, privacy, recovery, or deployment remains blocked.
