// One registry for report-safe codes and fixed user-facing copy. The grouped
// literals are reviewed source identifiers, not runtime strings discovered from errors.
// Unknown/ambiguous validation remains loud: the same slug can be raised while
// reading stored data, not only while entering a form. No code grants retry rights.
const workspace = {
  'invalid-historical-summary-input': 'Select supported normalized historical summary JSON with a valid expected month range.',
  'invalid-historical-summary-review': 'Decide which valid rows to accept or exclude, with a reason for each choice. Only one source can be accepted per month.',
  'invalid-historical-summary-ledger': 'The saved historical summary or its decision evidence is invalid. Keep this copy unchanged.',
  'stale-historical-summary-review': 'The working ledger changed. Review the historical data again before adding it.',
  'invalid-budget-target': 'Enter a budget target above zero for one category and currency.',
  'budget-target-before-current-month': 'A budget change applies from the current month on. Earlier months keep their targets.',
  'invalid-projection-exclusion': 'Give a reason for excluding or restoring this row in the projection average.',
  'invalid-insight-dismissal': 'That finding is already dismissed or already shown. Reload Insights and try again.',
  'category-name-required': 'Enter a category name of up to 60 characters.',
  'duplicate-category-name': 'A category with that name already exists in the same place. Choose another name.',
  'category-has-subcategories': 'Move or delete its subcategories first. A category with subcategories cannot be deleted or become a subcategory.',
  'invalid-category-parent': 'Choose a top-level category of the same kind as the parent. Subcategories cannot have their own subcategories.',
  'unknown-category': 'That category no longer exists. Choose another one.',
  'retired-category': 'The saved category records reuse a deleted category. Keep this copy unchanged.',
  'rule-text-required': 'Enter the text the description contains, up to 100 characters.',
  'invalid-rule-accounts': 'Choose accounts that exist in this database, or none for every account.',
  'invalid-rule-action': 'Choose a type for the rule. A category is optional.',
  'invalid-rule-amount': 'Enter amounts such as 25 or 25.50, without a minus sign. For Between, the first amount must not be more than the second.',
  'unknown-rule': 'That rule no longer exists. Reload the Rules page.',
  'no-rule-matches': 'No transaction that needs review matches. Nothing was changed.',
  'transfer-pair-unavailable': 'That transfer pair is no longer a suggestion. Check Match transfers again; nothing was linked.',
  'invalid-transfer-account': 'Choose another imported account for this transfer. A linked transfer keeps the account of its other side.',
  'historical-detail-not-reconciled': 'The transaction detail does not yet qualify to replace the workbook summary.',
  'unsupported-ledger-version-transition': 'The ledger format changed in an unsupported way. Keep the original copy unchanged.',
  'records-must-be-an-array': 'The normalized history must include an array of records.',
  'valid-expected-month-range-required': 'Choose a valid inclusive month range for the normalized history.',
  'backup-password-mismatch': 'The passwords do not match. Enter the same password twice before creating the encrypted backup.',
  'backup-password-required': 'Enter a password to use an encrypted backup. A lost password cannot be recovered.',
  'backup-decryption-failed': 'The backup could not be decrypted. Check the password and file; no Drive copy was changed.',
  'backup-staged-changes': 'This backup excludes unsaved changes. Save first or explicitly back up the last saved copy.',
  'verified-retry-required': 'Retry is blocked until the previous change is conclusively verified as not saved and you confirm retry.',
  'verified-backup-required': 'Validate a backup locally before restoring it into a new empty folder.',
  'restore-verification-mismatch': 'The restored copy did not pass independent verification. Keep the backup and destination unchanged.',
  'unsupported-canonical-profile': 'Only canonical version 5 is supported. Keep this folder unchanged and choose a new empty synthetic folder. Older copies are not migrated.',
  'unsupported-canonical-layout': 'Only canonical version 5 is supported. Create a new synthetic copy; existing files will not be changed.',
  'canonical-ledger-required': 'This copy has no saved canonical ledger. Create a copy in a new empty folder, then open that saved copy here.',
  'existing-copy-required': 'No saved copy was found in that folder. To start in an empty folder, choose Create a new folder. Open a folder only opens an existing copy.',
  'correction-rationale-required': 'Explain the evidence or reason for this correction.',
  'classification-amount-conflict': 'That classification conflicts with the amount. Income must not be negative and spending must not be positive.',
  'category-required': 'Enter a category for this transaction.',
  'invalid-posting-status-correction': 'Choose Posted with a valid posting date, or Pending or Unknown without a posting date. Explain the evidence for the change.',
  'posting-status-unchanged': 'The posting status and date are unchanged. Choose a different value or another correction.',
  'invalid-amount': 'Enter an exact decimal amount, for example -125.50.',
  'reopen-before-editing': 'Reopen verified saved records before editing. Your local changes have not been discarded.',
  'authorization-cancelled': 'Google authorization was cancelled or declined. Your selected folder and local draft are unchanged. Try connecting again when ready.',
  'authorization-popup-blocked': 'The Google authorization popup could not open. Allow popups for this site, then try the connection button again. Your selected folder and local draft are unchanged.',
  'authorization-failed': 'Google authorization could not complete. Your selected folder and local draft are unchanged. Try connecting again; check Google access or browser restrictions if it keeps failing.',
  'picker-cancelled': 'Folder selection was cancelled. No saved records were replaced.',
  'folder-unavailable': 'Google Drive did not return a usable folder. Choose an available folder, not a file, and try again. No saved records were replaced.',
  'private-folder-proof-failed': 'The selected folder could not be confirmed as an unshared Drive folder owned only by this account. No folder changes were made.',
  'base-conflict': 'The saved copy changed. Reopen verified records before deciding what to retry.',
  'reconnect-required': 'The connection could not be verified. Reconnect and reopen saved records before editing.',
  'verified-draft-required': 'There is no verified draft eligible for saving. Reopen saved records before editing.',
  'verified-preview-required': 'Close the open folder, and resolve any unverified save, before creating or restoring into a new folder.',
  'new-empty-folder-required': 'The selected folder did not pass fresh-copy admission. No existing copy was changed; choose a newly created empty synthetic folder.',
  'seed-readback-mismatch': 'The new copy could not be independently verified. Keep this tab open, recover if offered, then reopen before deciding what to do next.',
  'transfer-link-rationale-required': 'Explain why these two activities represent the same transfer.',
  'invalid-transfer-link': 'These activities cannot be linked. Confirm that both are active transfers in different accounts, with equal opposite amounts in the same currency, and that neither is already linked.',
  'invalid-holding': 'Each holding needs a unique identifier, type, nonnegative exact quantity and value.',
  'invalid-reconciliation-component': 'Each component needs a supported movement kind, signed exact amount and statement reference.',
  'invalid-position-amount': 'Enter an exact decimal balance without a currency symbol or separators.',
  'invalid-derived-balance': 'The calculated balance does not match its dated anchor and recorded activity.',
  'invalid-position-money': 'Enter an exact decimal amount without currency symbols or separators.',
  'negative-holding-value': 'Enter a nonnegative statement value for each holding. Short positions are not supported.',
  'invalid-position-month': 'Choose a calendar month before recording reconciliation evidence.',
  'closure-requires-selected-zero-balance': 'Choose a zero balance for this account on its closure date.',
  'invalid-statement-coverage': 'The complete statement declaration must match the selected account and calendar month.',
  'reconciliation-requires-selected-anchors': 'Resolve conflicting balances first, then choose the selected opening and closing evidence.',
  'invalid-account': 'Enter an invented account name, a listed institution and account type, and a three-letter uppercase currency.',
  'invalid-position-date': 'Choose a valid effective date.',
  'invalid-reconciliation-anchors': 'Choose the previous month-end opening balance and selected month-end closing balance for this account.',
  'invalid-position-source': 'Add a source evidence reference.',
  'invalid-quiet-period': 'Choose a first and last day, with the first day on or before the last.',
  'invalid-quiet-period-withdrawal': 'That quiet period no longer applies to this account. Reopen saved data and try again.',
  'liability-balance-must-be-positive': 'Enter a nonnegative amount owed for this liability, without a minus sign.',
  'release-unconfirmed': 'Closing the folder was not verified. Choose Open a folder on any tab or device to continue there.'
};
const inputs = {
  'account-mapping-required': 'Choose a destination for every source account.',
  'coverage-dates-required': 'Choose both declared coverage dates for every account.',
  'coverage-order-invalid': 'Declared end must be on or after declared start.',
  'coverage-confirmation-required': 'Confirm the declared coverage for every account.',
  'empty-export-confirmation-required': 'Confirm that this recognized header-only export intentionally contains zero transaction rows.',
  'import-coverage-conflict': 'This file was already imported with different declared coverage. Prior coverage provenance is not silently rewritten; a dedicated correction flow is required.',
  'review-reversal-dependency': 'This decision has later changes that depend on it. It cannot be returned to review automatically.',
  'distinct-account-required': 'Map each source account to a distinct destination account.',
  'reconnect-required': 'Reconnect before changing review decisions.'
};
const seeder = {
  'write-unresolved': 'A dispatched storage write could not be independently verified. Preserve this folder and leave this tab open. Do not upload again, reconnect, recover or delete files until the diagnostic below has been inspected.',
  'ownership-unknown': 'Session ownership could not be verified. A session marker may already have been written even when this counter shows zero. Preserve this folder and marker for inspection. Do not delete the marker or blindly retry or reconnect.',
  'session-operation-cancelled': 'Session verification was cancelled. A dispatched marker write may still finish. Preserve the folder and marker; do not retry creation.',
  'empty-folder-required': 'The selected folder is not empty. No upload was started. Choose a newly created empty synthetic folder.',
  'existing-copy-required': 'No existing synthetic copy was found. Reconnect does not initialize a folder.',
  'new-empty-folder-required': 'This tab cannot safely retry into this copy. Preserve it and choose a new empty folder.',
  'seed-readback-mismatch': 'Read-back did not match the invented year. Success is not verified. Preserve this folder for inspection.',
  'authorization-required': 'Google authorization expired or is unavailable. Reconnect to the same folder, then verify before retrying.',
  'reconnect-required': 'Reconnect and resolve the storage session before continuing.',
  'release-unconfirmed': 'Release was not verified. Resolve the connection before switching devices.'
};
const copyGuideMessages = Object.freeze({
  "authorization-cancelled": "Google authorization was cancelled or declined. Try the source button again when ready.",
  "authorization-required": "Google authorization is unavailable or expired. Release sessions, then reconnect before retrying.",
  "source-changed": "The source changed since verification. Release sessions and choose the source again. Do not rerun the 25 live checks.",
  "recovery-required": "The source needs catalog transaction recovery. Release its session, then use the PR28 workbench recovery controls on this same source. Recovering a stale session alone does not repair a transaction.",
  "stale-session": "A previous source session is stale. Stop its other tabs/devices, then use Confirm stopped sessions below.",
  "session-active": "Another session is active. Release it on the other tab/device before trying again.",
  "release-unconfirmed": "Session release was not confirmed. This step has not passed. Keep this tab open and use Release sessions. Do not switch devices or reuse the destination.",
  "ownership-lost": "This page could not revalidate its original session identity. No takeover occurred. Preserve the folders and resolve the current session on its owning tab/device before continuing."
});

const extra = Object.freeze({
  'account-mismatch': 'This is not the designated Google account. Keep this tab open and reconnect using the original account.',
  'account-verification-failed': 'The Google account identity could not be verified. Keep your draft and retry with the same account.',
  'account-designation-unavailable': 'The browser could not retain the designated account. Allow site storage before connecting.',
  'data-class-mismatch': 'This folder, backup or record belongs to a different data class than this session (synthetic test copy versus private database). Nothing was opened, restored or changed.',
  'data-class-not-released': 'This build does not include private-database storage. It remains synthetic-only; no folder was selected or changed.',
  'conflicting-match-requires-correction': 'The selected match has a different account, currency or amount, or is missing an amount. Choose a compatible activity or resolve the evidence with an explicit correction before matching.',
  'inactive-match-target': 'The selected activity is no longer active. Choose an active match target before submitting this review decision.',

  'recovery-required': 'Storage needs recovery before more changes can be saved. Keep this tab and folder unchanged. Use the recovery controls offered for this copy, then reopen and verify before retrying.',
  'stale-session': 'This tab’s storage session expired. Choose Open a folder to recover it here; your unsaved changes stay in this tab. Do not delete the session marker.',
  'session-active': 'Another tab or device has this folder open. Choose Open a folder to continue here; the other tab or device stops saving.',

  "unexpected-error": "The application encountered an unexpected error. Stop this operation and keep the tab and any selected folder unchanged. Copy diagnostics before retrying; a save may not have finished verification.",

  'unknown': 'Action did not complete. Keep this tab and any selected folder unchanged. Copy diagnostics for inspection before retrying an operation that may have saved data.',
  'offline': 'The device is offline. Loaded records remain visible. Return online, then reopen and verify the saved copy before editing.',
  'authorization-required': 'Google authorization is unavailable. Keep your draft in this tab. Reconnect to the same copy and verify its state before retrying a save.',
  'ownership-lost': 'This folder was opened on another tab or device, or this tab could not verify its session, so saving is off here. Choose Open a folder to continue here. Your unsaved changes stay in this tab until you open again.',
  'not-owner': 'This tab does not own the storage session. Resolve the active session before reopening this copy.',
  'base-conflict': 'The saved copy changed. Reopen verified records before deciding what to retry.',
  'drive-network-error': 'A storage request failed to reach Google. Keep the folder unchanged and inspect its saved state before retrying any write.',
  'drive-request-failed': 'Google did not complete a storage request. Keep the folder unchanged and copy diagnostics before retrying any write.',
  'compression-unavailable': 'This browser cannot compress or decompress data, which lean ledger v1 folders need. Use Safari 16.4 or later. Nothing was opened or changed.',
  'invalid-compressed-data': 'A stored or backed-up ledger could not be decompressed. Keep the folder and backup file unchanged and copy diagnostics.'
});
const startup = Object.freeze({
  "google-config-network": "Google deployment configuration could not be reached because the request failed. Saved copies are unavailable until the configuration can be loaded.",
  "google-config-http": "Google deployment configuration could not be loaded (HTTP {status}). Saved copies are unavailable.",
  "google-config-json": "The deployed Google configuration file is not valid JSON. Saved copies are unavailable.",
  "google-config-invalid": "The deployed Google configuration is incomplete or invalid. Check the Google deployment settings. Saved copies are unavailable.",
  "google-libraries-unavailable": "Google's browser libraries did not load ({components}). This is a Google script/network or browser-blocking problem, not a missing deployment configuration. Saved copies are unavailable.",
  "google-picker-unavailable": "Google Picker could not initialize. The deployment configuration was loaded, but the Picker library failed. Check Google script access and browser content blockers. Saved copies are unavailable."
});

const codeGroups = {
  startup: `
    google-config-http google-config-invalid google-config-json google-config-network
    google-libraries-unavailable google-library-timeout google-picker-unavailable
  `,
  backup: `
    backup-password-mismatch backup-password-required backup-decryption-failed
    backup-staged-changes verified-retry-required verified-backup-required
    restore-verification-mismatch archive-hash-mismatch history-mismatch invalid-backup-source
    invalid-base64 invalid-bytes invalid-count source-changed unsupported-archive
  `,
  catalog: `
    immutable-metadata-mismatch invalid-metadata-batch invalid-transaction
    manifest-readback-mismatch object-location-mismatch
  `,
  csv: `
    invalid-csv-quoting invalid-source-bytes invalid-source-encoding missing-csv-header
    unsupported-csv-header unsupported-source-format empty-export-confirmation-required
    import-coverage-conflict
  `,
  diag: `
    clipboard-unavailable account-mapping-required authorization-cancelled
    authorization-popup-blocked authorization-failed coverage-confirmation-required
    coverage-dates-required coverage-order-invalid diagnostic-self-test
    distinct-account-required empty-folder-required existing-copy-required
    history-order-change-refused history-removal-refused history-rewrite-refused
    import-evidence-rewrite-refused invalid-synthetic-year-options ledger-identity-mismatch
    ledger-metadata-rewrite-refused module-load-failed picker-cancelled folder-unavailable
    retry-history-rewrite-refused source-evidence-rewrite-refused unexpected-error unknown
    unsupported-canonical-layout unsupported-object unsupported-value utf8-string-required
  `,
  drive: `
    content-hash-mismatch drive-network-error drive-request-failed drive-response-interrupted
    drive-response-too-large drive-stream-unavailable http-error immutable-readback-mismatch
    incomplete-folder-enumeration incomplete-metadata-batch incomplete-search
    invalid-adapter-config invalid-content invalid-drive-response invalid-engine-config
    invalid-filter invalid-generated-id invalid-json-object invalid-response-limits
    invalid-visibility-retry-config manifest-metadata-mismatch manifest-version-mismatch
    missing-token mutation-in-flight pagination-loop permission-denied
    verification-metadata-changed visibility-timeout
  `,
  import: `
    account-already-exists account-mapping-conflict activity-outside-declared-coverage
    invalid-historical-summary-input invalid-historical-summary-review
    invalid-historical-summary-ledger invalid-historical-record-shape
    stale-historical-summary-review historical-detail-not-reconciled
    unsupported-ledger-version-transition records-must-be-an-array
    valid-expected-month-range-required candidate-money-mismatch category-required
    classification-amount-conflict classification-history-mismatch confirmed-coverage-required
    conflicting-match-requires-correction correction-evidence-required
    correction-history-mismatch cyclic-refund-link duplicate-attempt-id duplicate-row-ordinal
    event-command-conflict event-command-id-required explicit-account-mapping-required
    explicit-currency-resolution-required import-counts-mismatch import-status-mismatch
    inactive-financial-target inactive-match-target invalid-account invalid-activity
    invalid-activity-kind invalid-activity-money invalid-bank-correction
    invalid-canonical-ledger invalid-category-correction invalid-classification invalid-clock
    invalid-effective-refund invalid-event-command invalid-event-metadata invalid-event-money
    invalid-exact-amount invalid-financial-commands invalid-import invalid-import-counts
    invalid-import-observations invalid-ledger-collection invalid-lifecycle-event invalid-money
    invalid-observation invalid-observation-state invalid-or-duplicate-record-id
    invalid-parsed-import invalid-posted-date invalid-posting-status-correction
    invalid-prospective-category-rule invalid-refund-link invalid-refund-posted-date
    invalid-report-scope invalid-report-scopes invalid-retry-audit invalid-review
    invalid-review-decision invalid-review-reversal invalid-review-target
    invalid-row-cannot-be-accepted invalid-settlement-date invalid-transfer-link
    ledger-session-busy ledger-session-closed missing-currency non-json-ledger
    observation-account-conflict observation-already-resolved observation-evidence-mismatch
    observation-outside-declared-coverage observation-resolution-without-decision
    posting-status-history-mismatch posting-status-unchanged refund-evidence-required
    refund-exceeds-original retry-normalization-changed retry-row-missing
    review-reversal-dependency rows-must-be-array session-activity-id-required
    session-generation-exhausted session-json-and-storage-binding-required session-json-required
    session-primitive-event-metadata-required session-revision-exhausted
    stale-ledger-session-revision synthetic-only-required unknown-account unknown-activity
    unsupported-classification unsupported-financial-event unsupported-money-precision
    unsupported-persisted-event unsupported-synthetic-retention-or-completeness uuid-v4-required
  `,
  lifecycle: `
    base-conflict compression-unavailable crypto-unavailable invalid-compressed-data
    object-not-found recovery-required private-folder-proof-failed verification-scope-closed
    data-class-mismatch data-class-not-released
  `,
  paged: `
    ambiguous-manifest byte-limit canonical-preparation-mismatch cyclic-value hash-mismatch
    invalid-guard invalid-hash invalid-identity invalid-initialization invalid-input
    invalid-json invalid-number invalid-options invalid-plan invalid-shape invalid-unicode
    metadata-mismatch node-byte-limit noncanonical-json operation-in-progress
    unsupported-canonical-profile verified-base-required write-unresolved
  `,
  session: `
    account-mismatch account-verification-failed account-designation-unavailable
    ambiguous-session-record authorization-required confirmation-required drive-create-failed
    drive-read-failed drive-update-failed fetch-unavailable invalid-adapter invalid-operation
    invalid-response invalid-timing missing-folder network-error no-session-context not-owner
    not-stale offline ownership-lost ownership-unknown read-before-write-required
    release-unconfirmed session-active session-marker-not-visible session-operation-cancelled
    session-read-failed session-released stale-session timer-unavailable
  `,
  workspace: `
    invalid-amount canonical-ledger-required cash-reconciliation-cannot-add-components
    closure-requires-selected-zero-balance correction-rationale-required
    invalid-balance-resolution invalid-holding invalid-holdings-snapshot
    invalid-position-account-scope invalid-position-amount invalid-position-as-of
    invalid-position-basis invalid-derived-balance invalid-position-command
    invalid-position-date invalid-position-event invalid-position-events invalid-position-money
    invalid-position-month invalid-position-source invalid-position-source-import
    invalid-quiet-period invalid-quiet-period-withdrawal invalid-reconciliation-anchors
    invalid-reconciliation-component invalid-reconciliation-method invalid-statement-coverage
    invalid-workspace-month invalid-workspace-options liability-balance-must-be-positive
    negative-holding-value new-empty-folder-required no-staged-changes position-command-conflict
    position-source-required reconciliation-requires-selected-anchors
    budget-target-before-current-month invalid-budget-target invalid-planning-event
    invalid-planning-events invalid-projection-exclusion invalid-insight-dismissal
    planning-command-conflict unknown-planning-activity category-command-conflict
    category-has-subcategories category-name-required duplicate-category-name
    invalid-category-event invalid-category-events invalid-category-parent retired-category
    unknown-category invalid-legacy-rule-retirement invalid-rule-accounts invalid-rule-action
    invalid-rule-amount invalid-rule-event invalid-rule-events invalid-rule-order
    no-rule-matches rule-text-required unknown-rule invalid-transfer-account
    transfer-pair-unavailable reconnect-required recovery-not-required release-before-preview
    reopen-before-editing seed-readback-mismatch statement-reconciliation-evidence-required
    synthetic-data-required transfer-link-rationale-required unknown-position-account
    unsupported-workspace-correction verified-draft-required verified-preview-required
  `,
};
const inputCodes = new Set(`rule-text-required invalid-rule-amount category-required category-name-required duplicate-category-name correction-rationale-required transfer-link-rationale-required empty-export-confirmation-required import-coverage-conflict account-mapping-required coverage-dates-required coverage-order-invalid coverage-confirmation-required distinct-account-required`.split(/\s+/).filter(Boolean));
const stateCodes = new Set(`no-rule-matches transfer-pair-unavailable offline authorization-required authorization-cancelled authorization-popup-blocked authorization-failed picker-cancelled folder-unavailable session-active stale-session reconnect-required reopen-before-editing verified-preview-required existing-copy-required data-class-not-released`.split(/\s+/).filter(Boolean));
const defectCodes = new Set(`unknown unexpected-error diagnostic-self-test module-load-failed invalid-options invalid-adapter invalid-adapter-config invalid-engine-config invalid-clock compression-unavailable crypto-unavailable`.split(/\s+/).filter(Boolean));
const fixedFallback = 'An application check failed. Keep the tab and selected folder unchanged, and copy diagnostics before retrying.';
const userAction = 'Keep the tab and selected folder unchanged. Copy diagnostics for inspection before retrying a write.';
const entries = Object.create(null);
for (const [area, codes] of Object.entries(codeGroups)) {
  for (const code of codes.trim().split(/\s+/)) {
    if (Object.hasOwn(entries, code)) throw new Error('Duplicate diagnostic registry entry');
    const messages = {};
    for (const [surface, source] of Object.entries({workspace, import: inputs, 'synthetic-year': seeder, 'copy-guide': copyGuideMessages})) {
      if (Object.hasOwn(source, code)) messages[surface] = source[code];
    }
    // Preserve the former default precedence (surface > extra > combined copy).
    let message = extra[code] ?? seeder[code] ?? workspace[code] ?? inputs[code] ?? copyGuideMessages[code] ?? fixedFallback;
    if (Object.hasOwn(startup, code)) message = startup[code].replace('{status}', 'unknown').replace('{components}', 'one or more required Google scripts');
    const kind = inputCodes.has(code) ? 'input' : stateCodes.has(code) ? 'state' : defectCodes.has(code) || area === 'diag' ? 'defect' : 'integrity';
    entries[code] = Object.freeze({area, kind, message, userAction: kind === 'input' ? 'Correct the highlighted input and try again.' : userAction,
      retryable: false, writeOutcome: 'unknown', context: Object.freeze({}), messages: Object.freeze(messages)});
  }
}
export const ERRORS = Object.freeze(entries);
export function getEntry(code) {
  return typeof code === 'string' && Object.hasOwn(ERRORS, code) ? ERRORS[code] : null;
}
// Fixed templates for the existing startup formatter, not report-safe raw values.
export const startupMessageTemplates = startup;
