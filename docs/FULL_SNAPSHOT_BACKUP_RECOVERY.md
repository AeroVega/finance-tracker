# Full-snapshot backup and recovery

## Acceptance contract

Backup exports the last verified saved logical database; staged drafts are either saved first or explicitly excluded. Automated tests and CI use invented data only. See [Current state](CURRENT_STATE.md#owner-decision-go-for-real-financial-data) for real-data authorization status. Portable exports preserve the complete validated logical ledger, historical entries, source records, provenance and relationships, while excluding physical Drive revisions, ownership state and credentials. Restore is fresh-empty-folder-only and requires independent verification using a fresh application/adapter instance, full open, exact logical equality and recomputed-report equality.

## Save and recovery outcomes

| Evidence after a failed write | Outcome | Safe next action |
| --- | --- | --- |
| Exact attempted authority and complete logical candidate independently verify | Saved | Clear only the matching draft; do not repeat the save |
| Original authority unchanged, no authority publication was dispatched, and local mutations settled | Not saved | Retain draft and offer explicit retry |
| Save stopped before the engine recorded an attempt (for example, revoked access refused its first read), and Drive still holds the exact manifest and ledger the draft was based on | Not saved | Retain draft and offer explicit retry; the engine records an attempt before any ledger or manifest write (only the session marker may have changed) |
| Authority request dispatched but result unknown, even if immediate read still shows old base | Unverifiable | Keep draft and block retry; a late remote write may still arrive |
| Different valid authority or logical database found | Different | Keep draft and block retry; explicit reopen can discard only after confirmation |
| Ownership, folder, transport, authentication or content validation cannot be established | Unverifiable | Keep draft and require reconnect/recovery |
| App reloaded with no in-memory attempt evidence | No attempt context | Verify stored data without claiming whether the lost draft was saved |

An explicit recheck may reclaim only this page's own conclusively expired session marker (read-only admission first, exact stale marker reread before takeover); another session, live or stale, keeps the outcome unverifiable. An unverifiable recheck records its registered cause for diagnostics. Recovery is single-flight, does not race outstanding local mutations and may finalize an independently verified publication. It must never resubmit a candidate automatically. A completed transport promise does not prove a dispatched remote mutation cannot commit late. This remains a provider limitation: Drive update requests do not supply the atomic compare-and-swap guarantee needed to rule out every concurrent-writer race.

## Backup format and limitations

A full-snapshot v1 folder exports `finance-tracker-full-snapshot-backup`, with the canonical ledger inside, up to 8 MiB. A lean ledger v1 folder exports `finance-tracker-lean-ledger-backup`, with the gzipped lean snapshot inside, so it admits any ledger the folder can store. Restore reads both and writes a new lean ledger v1 folder. See [lean ledger storage](LEAN_LEDGER_STORAGE.md#backup-format).

Optional encryption uses AES-256-GCM with a fresh random 96-bit IV and 128-bit tag. PBKDF2-HMAC-SHA-256 uses a fresh random 128-bit salt and fixed 600,000 iterations. The password is not persisted/logged; lost passwords are unrecoverable. JavaScript cannot promise memory zeroization. The archive is bounded but buffered in memory, not streamed. Apple-device KDF latency and peak memory remain unmeasured.

A plaintext SHA-256 checksum detects accidental corruption, not malicious replacement or sender authenticity. The archive codec preserves ledger fields accepted by the validator; it does not scrub arbitrary secrets inserted into free-text or extension fields. Treat downloaded backups as private files. Local copies cannot be remotely erased by the static app.

## Retention and capacity

**Owner review trigger:** when the saved history passes 1 GB, or Open takes over 60 seconds on the owner's iPhone, stop and revisit retention before continuing. The owner decided both triggers on 2026-11-24, with 100 MB of saved history, and raised that figure to 1 GB on 2026-12-24.

Portable backup contains logical history and provenance, not original CSV payloads or physical Drive revision history. Restore must reject unsupported archives that carry originals. See [ADR-010](ARCHITECTURE_DECISIONS.md#adr-010-local-only-original-csv-files).

The full-snapshot store retains all prior snapshots. Per-snapshot, manifest/envelope and commit-count caps do not cap aggregate history bytes. Every changed save uploads a full snapshot. Cold-open/recovery audits grow with retained commits; backup/restore are additional bounded but expensive operations. No automated garbage collection is implemented in the selected route.

Both storage formats keep every save; the owner chose this for lean ledger v1 on 2026-12-01. A full-snapshot v1 backup audits every saved revision. A lean ledger v1 Open and backup audit only the newest transition, because each save already checked its own, so their time does not grow with saved history. Drive space still does. See [lean ledger storage](LEAN_LEDGER_STORAGE.md#history-retention-and-audits).

## User procedure (synthetic acceptance; not production authorization)

**Owner backup cadence (decided 2026-11-24):** one encrypted backup every 3 months; keep the latest two; password stored separately. A backup contains only what was saved when it was made. Optional: keep bank CSV exports made since the last backup until the next one, in case they need re-importing.

1. Save the current draft and wait for an explicit verified Saved state, or choose the backup option that excludes the staged draft. Do not close the page during a write.
2. Download a verified portable backup. Prefer password encryption when storing outside a trusted private location; keep the password separately because it cannot be recovered.
3. Keep at least one prior known-good backup until the new copy has been restored and independently verified.
4. To recover, validate the local backup before choosing a new, empty, dedicated synthetic folder. Do not choose an existing database folder.
5. Restore once. Wait for a verified release and fresh-instance full reopen; compare record/history and recomputed reports. Never delete or reinitialize a partial/uncertain destination.
6. If a save or restore result is Unverifiable, stop writes, retain the tab/folder and use explicit recovery. Do not retry until the application establishes a safe retry state.
7. Keep exported backup files private and manage retention/deletion separately from Drive data.

## Verification scope and residual limitations

Automated tests exercise invented provider responses and cryptographic operations. Simulator request counts and modeled service sums are not live Google quota, cost, latency, propagation or physical Safari proof. Live synthetic Google/provider acceptance, physical-device download and KDF capacity, and browser retained-state inspection are separate gates. No real-data authorization follows from code tests or a successful synthetic restore.
