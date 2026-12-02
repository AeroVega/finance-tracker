// The storage format a protocol suite runs against. Each suite runs once as
// full-snapshot v1; tests/lean-ledger-protocol.test.mjs runs it again with
// FINANCE_TRACKER_STORAGE_FORMAT=lean-ledger-v1.
export const STORAGE_FORMAT = process.env.FINANCE_TRACKER_STORAGE_FORMAT || 'full-snapshot-v1';
export const LEAN = STORAGE_FORMAT === 'lean-ledger-v1';
export const MANIFEST_KIND = LEAN ? 'finance-tracker-lean-ledger-manifest' : 'finance-tracker-full-snapshot-manifest';
export const MANIFEST_NAME = MANIFEST_KIND + '.json';
export const SNAPSHOT_PREFIX = LEAN ? 'ft-lean-' : 'ft-full-';
