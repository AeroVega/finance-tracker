# Release verification

Use this checklist to assess each versioned release candidate. Reuse dated acceptance and applicable automated evidence for unchanged behavior. Repeat affected checks after changes to safeguards, when evidence is insufficient for a material risk, or when a defect warrants it. Do not repeat the whole manual checklist for each PR. The [v1.0.0 owner acceptance record](CURRENT_STATE.md#v100-owner-acceptance) identifies the remaining owner and engineering checks.

Use dedicated synthetic Google accounts, synthetic folders, and invented records. Never use the owner's real account or folder. Do not put credentials, account identifiers, backup files, passphrases, or financial records in the repository, CI, or public release notes.

## Google account and folder

1. Sign in with the designated synthetic account and open its designated synthetic folder.
2. Confirm a wrong account, a shared folder, and a folder with the wrong owner are refused before any financial write.
3. Cancel sign-in and folder selection. Confirm the current local draft and saved folder remain unchanged.
4. Expire authorization, then reauthorize explicitly. Confirm the app opens the same folder and does not silently retry a financial write.

## Session ownership and privacy

1. Open the same synthetic folder in two tabs. Confirm the non-owner tab cannot edit or save.
2. Stage an invented change, cancel release, and confirm the draft remains.
3. Complete verified release. Confirm loaded financial displays and unfinished forms clear from the tab.
4. Inspect the exported diagnostic report. Confirm it contains no financial values, account identifiers, credentials, or folder identifiers.

## Interrupted save and recovery

1. Interrupt a synthetic save after publication begins.
2. Use Verify or Recovery. Do not retry until the app proves that the proposal was not saved and asks for confirmation.
3. Reopen the saved copy independently. Confirm the result is either the prior ledger or the full proposed ledger, with no duplicate write.

## Encrypted backup and restore

1. Export an encrypted backup of the synthetic ledger.
2. Confirm a wrong passphrase is refused and leaves the preview unchanged.
3. Confirm a nonempty destination is refused without writes.
4. Restore to a different empty synthetic folder, then reopen it independently.
5. Compare the restored records with the source and confirm the source folder did not change.

## Limits and provider cost

Run this section when the release changes storage limits, request budgets, or provider cost assumptions. Record the workload size, request counts, rejection and recovery behavior at admitted limits, and current provider quota assumptions.

## Record the result

Record the release version, candidate commit, test date, device and browser, result for each section, failures, and remaining limitations in [Current state](CURRENT_STATE.md#acceptance-and-verification). Do not include private identifiers or backup material.

Distinguish previous evidence, current automated verification, new manual results, and unverified cases. Do not mark a check passed without evidence. Incorrect totals, missing or duplicate records, data loss, privacy failures, failed recovery, and an unverified deployed build block release. Fix a failure through a PR, rerun its automated suites, and repeat the affected release checks on the candidate build.
