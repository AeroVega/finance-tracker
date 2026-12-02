// Runs the storage protocol suites again with lean ledger v1. Each suite reads
// its format from tests/helpers/storage-format.mjs.
process.env.FINANCE_TRACKER_STORAGE_FORMAT = 'lean-ledger-v1';
for (const suite of ['full-snapshot-storage', 'full-snapshot-early-audit', 'full-snapshot-manifest-convergence',
	'full-snapshot-version-convergence', 'full-snapshot-witness-concurrency', 'full-snapshot-recovery-outcomes',
	'full-snapshot-provider-scenarios', 'production-storage-engine']) await import(`./${suite}.test.mjs`);
