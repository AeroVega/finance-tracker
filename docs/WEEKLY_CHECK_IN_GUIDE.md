# Weekly check-in and import guide

Use this guide to update your Finance Tracker folder once a week, reconcile accounts, and keep encrypted backups current. Keep original CSV files on your own device.

## Before you start

- Use one tab and one device at a time. Opening the same folder elsewhere moves the session there, and the older tab stops saving.
- Never enter real financial data into a folder whose title contains `synthetic`.
- Never place bank passwords or account numbers in notes, descriptions, or category names.

## Open your folder

1. Open Finance Tracker in Safari or your desktop browser.
2. Select **Open a folder** on **Home**.
3. Sign in with your designated Google account and pick your Finance Tracker folder in Google Drive.
4. Wait until the mode pill in the top right shows that the saved folder is open.

If authorization fails or expires, select the reconnect action offered by the app. Do not retry an uncertain write until verification finishes.

## Import new CSV files

Export a CSV file from each account you are updating. Finance Tracker supports Wells Fargo (checking and credit card), SoFi (checking and savings), and Fidelity (Accounts History exports).

1. Select **Import** on **Home**, or open **More** and select **Import a CSV**.
2. Choose the matching account. Do not mix exports from two different accounts in one import.
3. Select the CSV file from your device. The browser reads the file locally and never uploads the original CSV.
4. Confirm the inclusive start and end dates for the period the file covers. If the importer suggests a start date, check it before confirming.
5. Check every flagged date mismatch or unmatched row before staging the import. If a transaction date falls outside the declared range, fix the dates or inspect the export.
6. Confirm the import to stage the new records as unsaved changes.

## Review and categorize

1. Open **Activity** and select **Needs review**, or select **Review** on **Home**.
2. Check any imported source rows awaiting a match, keep, or reject decision.
3. For each flagged transaction, select **Decide**.
4. Choose the transaction type and, for spending or income, the category. Transfers take no category and ask for the other account.
5. Leave **Make a rule from this decision** unchecked unless you want to open the rule editor for future matches.
6. Select **Apply decision**.
7. If **Match transfers** shows suggested pairs, review each pair and link only transfers that match both accounts.

To run existing rules on remaining unreviewed items, open **Rules** under **Activity**, preview the proposed changes, and confirm **Apply**.

## Check balances and data quality

1. Open **Accounts**.
2. Select any account marked stale, missing a balance, or needing a fix.
3. Select **Add a balance from your bank**, enter the exact balance and its date, and record where it came from.
4. For checking, savings, and credit card accounts, inspect the **Balance check** timeline.
5. If a gap has no transactions on those days, record a quiet period. Otherwise import the missing CSV file.
6. Open **Data quality** from **Home** to confirm no unexpected stale imports, missing balances, or conflicts remain.

## Save and close

1. Inspect the count in the bottom save bar. Select it to list unsaved changes, or select **Undo** to revert the last change.
2. Keep the tab open until the save completes. Select **Save changes**.
3. Wait until the save bar clears and shows **Saved and verified**.
4. If a save is interrupted or marked unverifiable, stop editing and keep the tab open. Open **More**, select **Recovery and diagnostics**, and select **Verify save outcome**.
5. When you finish, open **More**, select **This workspace**, and select **Close this folder**.

## Three-month encrypted backup cadence

Make one encrypted backup every three months. Keep the latest two backups and store the password separately from the backup file. A lost password cannot be recovered.

1. Save all unsaved changes first.
2. Open **More** and select **Backup**.
3. Check **Encrypt backup with a password** and enter a strong password twice.
4. Select **Download verified backup** and store the downloaded file in your private backup location.
5. Once a year, or after a storage-format change, restore your latest backup into a new empty test folder to confirm recovery works. Never restore over an existing folder.

See [Current state](CURRENT_STATE.md) for the capacity-review triggers (1 GB of saved history, or Open over 60 seconds on iPhone) and [Lean ledger storage](LEAN_LEDGER_STORAGE.md#moving-a-full-snapshot-v1-folder-to-lean-ledger-v1) if you want to move an older full-snapshot v1 folder to lean ledger v1.
