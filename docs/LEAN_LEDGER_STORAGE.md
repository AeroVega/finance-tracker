# Lean ledger v1 storage contract

Lean ledger v1 (identifier `lean-ledger-v1`) is the storage format of every new folder. [ADR-012](ARCHITECTURE_DECISIONS.md#adr-012-lean-ledger-v1-storage-redesign) records why. Status and merge state are in [current state](CURRENT_STATE.md#storage).

Lean ledger v1 uses the [full-snapshot v1](FULL_SNAPSHOT_STORAGE.md) protocol unchanged: two immutable files per save, a clean, published, clean manifest update, closing checks, post-publication readback and recovery. One module implements both formats, `js/full-snapshot-storage.mjs`. This page lists only what differs.

## What differs from full-snapshot v1

| | Full-snapshot v1 | Lean ledger v1 |
| --- | --- | --- |
| Manifest file | `finance-tracker-full-snapshot-manifest.json` | `finance-tracker-lean-ledger-manifest.json` |
| Manifest `format` and Drive kind | `finance-tracker-full-snapshot-manifest` | `finance-tracker-lean-ledger-manifest` |
| Manifest and envelope `version` | 1 synthetic, 2 production | 1 for both classes |
| Envelope `format` | `finance-tracker-full-snapshot-commit` | `finance-tracker-lean-ledger-commit` |
| Envelope `profile` | `canonical-ledger-full-v1`, `canonical-ledger-production-v3` | `lean-ledger-v1-synthetic`, `lean-ledger-v1-production` |
| Immutable file name | `ft-full-<sha256>.bin` | `ft-lean-<sha256>.bin` |
| Snapshot bytes | Canonical JSON of the ledger | Gzip of the canonical JSON of the lean records |
| Snapshot Drive MIME type accepted | `application/octet-stream` | `application/octet-stream`, `application/gzip` or `application/x-gzip`. The app uploads `application/octet-stream`, and Google Drive replaced it with a gzip type in the owner's folder on 2026-12-02. |
| Snapshot limit | 8 MiB of canonical JSON | 5,000,000 stored bytes and 32 MiB of records |
| Open, recovery and backup audit | Every revision | The head and its parent |
| History limit | 10,000 revisions | 1,000,000 revisions |
| Backup format | `finance-tracker-full-snapshot-backup` | `finance-tracker-lean-ledger-backup` |

The class markers are the same in both formats: `syntheticOnly: true`, or `dataClass: "production"`. A production envelope also carries `dataClass`. Envelope and manifest limits (16 KiB) are the same.

## Folder format selection

`inspectFullSnapshotFolder` in `js/full-snapshot-application.mjs` reads the folder listing before any session marker is written:

- A folder with one full-snapshot v1 manifest opens as full-snapshot v1. Saves and backups stay in that format.
- A folder with one lean ledger v1 manifest opens as lean ledger v1.
- An empty folder gets `NEW_FOLDER_FORMAT`, which is `lean-ledger-v1`. Create and Restore both use it.
- A folder with manifests of both formats fails with `ambiguous-manifest`.

The read-only admission names the format. The engine refuses an admission of the other format.

## Moving a full-snapshot v1 folder to lean ledger v1

Existing full-snapshot v1 folders stay supported and keep their format. To move one, create an encrypted backup, close the source folder, and restore the backup to a new empty folder of the same data class. Restore writes lean ledger v1 and independently checks the restored ledger and its report data against the backup. The source's saved records are not changed, and the source folder is not deleted.

Keep the source folder until you have checked the restored copy. An interrupted or unverifiable restore needs recovery before you continue; do not delete either folder to retry.

## Snapshot encoding

`js/lean-ledger-codec.mjs` turns a ledger into stored bytes in two steps.

1. **Records.** An activity created from an observation is stored as `leanFrom`, the position of that observation, plus only the fields that differ from the observation's `candidate`. A field the activity lacks is listed in `leanAbsent`. A `candidate` field equal to the same field of its observation is dropped, and the bit mask `leanShared` names the dropped fields. A review decision's `existingEventIds` lists every event ID at the time of the decision. When the list equals the first N event IDs of `events`, the decision stores `leanEventCount: N` in its place. Any other list is stored whole. The top-level `leanEncoding` is `lean-ledger-v1-records-2`. Every dropped value can be copied back from stored values. `encodeLeanLedger` decodes its own output and fails with `invalid-canonical-ledger` unless the canonical bytes match.

   Snapshots and backups written before 2026-12-24 have `lean-ledger-v1-records` and whole lists. They still decode. A build that knows only that value refuses `lean-ledger-v1-records-2` with `invalid-canonical-ledger`, so it cannot open a folder or restore a backup that a newer build wrote.
2. **Compression.** The canonical JSON of the records is gzipped with the browser's `CompressionStream`. Decompression stops once the output passes the record limit.

The envelope's SHA-256 and byte length bind the stored gzip bytes. Open checks the hash, decompresses, decodes the records and validates the ledger. Save compares the decoded ledger with the candidate, so a compressor that produces different bytes for the same input still verifies.

`CompressionStream` and `DecompressionStream` with `gzip` need Safari 16.4 or later. Without them, Open, Save and Backup fail with `compression-unavailable`. The owner's devices run iOS 27.2.1 (user-confirmed, 2026-12-01).

## Limits

Each limit has its derivation. Measurements use invented data.

- **Stored snapshot: 5,000,000 bytes.** The app uploads with `uploadType=multipart`. Google's [upload guide](https://developers.google.com/workspace/drive/api/guides/manage-uploads) describes multipart as the upload type for "a small file (5 MB or less)" and recommends resumable uploads above 5 MB. Checked 2026-12-01.
- **Records: 32 MiB of canonical lean JSON.** Lean records cost 1,728 bytes per transaction in the dense fixture (`node tests/benchmark-lean-ledger.mjs`), so 32 MiB holds about 19,400 transactions. At the owner's 725 transactions a year that is about 26 years. In Node 26, decoding and validating a lean snapshot raised peak resident memory by about 8 KB per transaction: 27 MB at 2,340 transactions, 71 MB at 7,020 and 95 MB at 11,700. At the limit that is about 160 MB while one snapshot decodes. A decoded ledger then retained about 1.9 KB of heap per transaction, about 37 MB at the limit. A save holds about five decoded ledgers at once: the input, the candidate, the base and the two re-reads after publication. This is Node memory, not iPhone Safari memory, which is not measured.
- **Which limit binds first.** With random IDs the dense fixture compresses to about 171 bytes per transaction, so 5,000,000 stored bytes holds about 29,000 transactions and the record limit binds first. Real descriptions vary more and compress less. If real data compresses to half that ratio, the stored limit binds first at about 14,600 transactions, 20 years at the owner's volume. The [five-year storage test](FIVE_YEAR_STORAGE_TEST.md#2026-12-24-review-decisions-store-an-event-count) measured a realistic invented history on 2026-12-24: the record limit binds first, so 14 years fit and year 15 is refused.

- **History: 1,000,000 revisions.** No operation reads more than the two newest revisions, so the count bounds no cost. The limit keeps revision numbers far inside their 16-digit field. It is about 270 saves a day for ten years. Full-snapshot v1 keeps 10,000, because its Open reads every revision.

Reproduce the capacity rows with `FORMAT=lean-ledger-v1 YEARS=1,3,5,10 node --expose-gc tests/benchmark-snapshot-capacity.mjs`. On 2026-12-02 the dense fixture used 12%, 36% and 60% of the record limit at one, three and five years. At ten years, 40.5 MB of records, the save refused with `byte-limit`.

On 2026-12-07 on Node v26.13.1, `FORMAT=lean-ledger-v1 YEARS=1,3,5 node --expose-gc tests/benchmark-snapshot-capacity.mjs` measured the stored gzip size against the 5,000,000-byte limit and admitted every save:

- **One year (2,340 activities):** 4,042,377 record bytes (12.0% of 32 MiB) and 152,242 stored bytes (3.0% of 5,000,000 bytes); save 379 ms, open 149 ms.
- **Three years (7,020 activities):** 12,126,919 record bytes (36.1% of 32 MiB) and 445,535 stored bytes (8.9% of 5,000,000 bytes); save 1,041 ms, open 397 ms.
- **Five years (11,700 activities):** 20,216,185 record bytes (60.2% of 32 MiB) and 738,226 stored bytes (14.8% of 5,000,000 bytes); save 1,656 ms, open 638 ms.

Because sequential fixture IDs compress better than real UUIDs, `node scripts/bench-app.mjs --years=1,3,5` also estimates stored gzip size with random UUIDs: 0.4 MB (8% of 5 MB) at one year, 1.188 MB (24% of 5 MB) at three years, and 1.977 MB (40% of 5 MB) at five years. On the phone-latency Drive model and headless browser at five years, `bench-app.mjs` measured Drive open in 5.38 s (33 requests, 734 KB) and save in 10.5 s (65 requests), with browser cold open 7,607 ms, save 11,221 ms, and 242.9 MB heap.

## History, retention and audits

The owner chose to keep every save and audit less on Open (option A, 2026-12-01). No saved file is deleted.

Every saved revision is verified once its save publishes it. The save reads back the base and the new snapshot from Drive and checks the transition between them. The next Open checks that newest transition again. So every transition back to the first save was checked against the stored bytes at least once, and no operation needs to read further back.

- **Open and recovery** audit the head revision and its parent: both envelopes, both snapshots and the transition between them. Recovery of a pending save needs exactly these two.
- **A backup** opens the folder the same way, then exports the head ledger.
- **Full-snapshot v1** keeps its full audit on Open and backup. Nothing in this section changes it.

Open, save and backup therefore read the same history at 3 saves or 3,000. `tests/full-snapshot-application.test.mjs` checks this: a lean folder with 12 saves reads exactly as many snapshots as one with 3.

The app never re-reads an older saved copy. Damage to one is not detected, and it does not affect the current ledger, which carries the full event history. `open({full:true})` in the engine re-reads every revision; no screen calls it.

### Drive space

Drive space is the one cost that grows with the number of saves: each save keeps a compressed copy of the whole ledger. A year of the owner's data, about 725 transactions, is about 150 KB compressed with invented data, and real descriptions may double that. The copies kept after Y years of S saves a year total about S × Y² / 2 × 0.15 to 0.3 MB. Estimates, not measurements:

| Saves a year | After 5 years | After 10 years | After 20 years |
| ---: | ---: | ---: | ---: |
| 50, about 1 a week | 90 to 190 MB | 0.4 to 0.75 GB | 1.5 to 3 GB |
| 150, about 3 a week | 280 to 560 MB | 1.1 to 2.3 GB | 4.5 to 9 GB |

Drive files count against the owner's Google storage quota, which Gmail and Google Photos share. The [owner review trigger](FULL_SNAPSHOT_BACKUP_RECOVERY.md#retention-and-capacity) of 1 GB of saved history applies. It was 100 MB from 2026-11-24 to 2026-12-24.

## Backup format

A lean ledger v1 folder exports `finance-tracker-lean-ledger-backup`, version 1. The plaintext envelope holds the canonical SHA-256 of the ledger and `snapshot`, the base64 of the gzipped lean records, instead of the ledger itself. Encryption, the key derivation and the production encrypted-only rule are unchanged; see [backup and recovery](FULL_SNAPSHOT_BACKUP_RECOVERY.md#backup-format-and-limitations).

Restore reads both backup formats and always writes a new lean ledger v1 folder. A full-snapshot v1 backup restored this way moves a ledger to lean ledger v1 without changing its source folder.

A lean backup admits any ledger its folder can store. The full-snapshot v1 backup format still refuses a ledger over 8 MiB of canonical JSON.

## Latency model

`node tests/benchmark-drive-latency.mjs --profile=phone --history=N --format=F` runs the real session, lifecycle and adapters against the invented-HTTP Drive. The profile and its assumptions are described in [full-snapshot storage](FULL_SNAPSHOT_STORAGE.md#measured-in-the-latency-model). One run each, 2026-12-02, synthetic year of about 0.9 MB:

| Ledger and retained saves | Operation | Full-snapshot v1 | Lean ledger v1 |
| --- | --- | ---: | ---: |
| Synthetic year, 3 saves | Save | 7.93 s, 4,597 KB down | 7.00 s, 170 KB down |
| Synthetic year, 3 saves | Open | 5.21 s, 57 requests | 4.91 s, 41 requests |
| Synthetic year, 30 saves | Save | 8.08 s | 7.04 s |
| Synthetic year, 30 saves | Open | 16.37 s, 273 requests, 28,844 KB down | 4.89 s, 41 requests, 132 KB down |
| Synthetic year, 30 saves | Open after a crashed tab | 17.01 s | 5.32 s |
| Dense one year, 5 saves | Save | 16.21 s, 29,676 KB down | 7.48 s, 772 KB down |
| Dense one year, 5 saves | Open | 10.11 s | 5.00 s |

The dense fixture's sequential IDs compress better than real IDs, so its lean download sizes are low. Node peak memory for the dense runs was 446 MB for full-snapshot v1 and 378 MB for lean ledger v1, including the invented Drive.

These are assumed latencies, not live Drive or iPhone timings.

## Verification

- `tests/lean-ledger-codec.test.mjs`: round trips, both limits, decompression past the record limit, corrupt gzip and a browser without compression streams.
- `tests/lean-ledger-protocol.test.mjs`: runs the storage protocol suites again with lean ledger v1. They cover interrupted writes, corruption, version settling, manifest settling, early audit, witness concurrency, recovery outcomes, provider scenarios and the production class.
- `tests/lean-ledger-backup.test.mjs`: the lean backup format, a ledger over the full-snapshot v1 backup limit, tampering and the class checks.
- `tests/full-snapshot-application.test.mjs`: a new folder is lean ledger v1, an existing full-snapshot v1 folder stays full-snapshot v1, its backup restores to a new lean ledger v1 folder, and Open, save and backup cost the same at 3 and 12 saves.

Live Google Drive and physical iPhone checks are not done.
