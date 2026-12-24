# Architecture Decisions and Open Questions

**Status:** Baseline with Google Drive selected as the storage direction; implementation details remain subject to validation
**Status reconciled:** 2026-11-10; accepted decisions retain their original dates

## Current development status and next milestone

**Verified:** the decisions below are implemented on `main` through [project history](PROJECT_STATUS.md). The owner has since authorized real financial data; see [Current state](CURRENT_STATE.md#owner-decision-go-for-real-financial-data). Open work is in [Next steps](NEXT_STEPS.md).

The accepted single-user/single-active-device model remains. Drive's tested stale-`If-Match` update is not a server-enforced lock. Preserve immutable history, serialized operations, ownership/integrity checks and conservative recovery. Synthetic tests and past live observations do not establish production OAuth/configuration, privacy, cost or new device-path acceptance.

## ADR-001 — File imports for MVP1
**Status: Accepted.** MVP1 ingests CSV files downloaded by the project owner. MVP2 may add free, authorized direct integrations only after cost, authorization, sustainability, and security are verified. This keeps delivery independent of an unproven API and makes import correctness a first-class capability.

## ADR-002 — Public repository contains no private financial records
**Status: Accepted.** The public repo contains application code, documentation, and deliberately synthetic tests only. Real exports, records, balances, holdings, credentials, and secrets are prohibited. Removing a file in a later commit does not erase prior history.

## ADR-003 — Source-independent canonical ledger
**Status: Accepted; canonical contract recorded in PR #11 and merged.** File and future API adapters feed one normalized ledger and the same deduplication, review, and reporting pipeline. Preserve source identity, descriptions, identifiers, and import provenance.

## ADR-004 — No recurring operating cost
**Status: Accepted release constraint.** No recurring fees for hosting, storage, aggregation, refresh, or AI. A development sandbox or expiring trial does not qualify as free production access. Production terms and any potential billable conditions must be verified before release.

## ADR-005 — Static modular frontend
**Status: Provisional direction.** Prefer modular static HTML/CSS/JavaScript on GitHub Pages; avoid frameworks/build systems without a documented reason. Static hosting is public and is not private storage or a secret store.

## ADR-006 — Deterministic-first categorization
**Status: Accepted principle.** Use inspectable, editable, reversible rules and route ambiguous records to review. AI is not the default categorizer.

## ADR-007 — Conservative, idempotent overlapping imports
**Status: Accepted.** MVP1 automatically merges only confidently matched records and routes ambiguous candidates to review. Stable provider transaction/activity IDs are preferred when their semantics are understood and are scoped to provider and account. Without stable IDs, an exact composite can match only when one active activity and one incoming row identify each other across the full import. The lifecycle status, posted date, and settlement date must also agree. Repeated incoming occurrences, competing historical states, and multiple candidate activities remain in review. Date, amount, and description alone are not sufficient proof of duplication. Identical file retries must be idempotent; new overlapping exports are reconciled row by row rather than replacing date ranges. Preserve source observations, import provenance, and correction/lifecycle history. Never silently discard legitimate-looking rows or overwrite conflicting accepted data. Keep successful pipeline completion (`processed`) distinct from financial settlement and from explicit human sign-off. Persist human review decisions as auditable, scoped events and reuse identity-match approvals as evidence on later imports without treating them as universal duplicate signatures.

**Owner direction, November 28, 2026:** A unique one-to-one composite overlap with matching lifecycle and posting dates is sufficient identity evidence for imports that lack stable provider IDs. This replaces the earlier rule that sent every composite-only candidate to review.


## ADR-008 — Google Drive as the private-storage direction
**Status: Selected direction; validation required before production use.** Use the owner's own Google Drive as the intended canonical private data store for cross-device access. Continue down this path unless implementation or primary-source verification reveals a concrete blocker that cannot reasonably be worked around. Do not reopen the choice solely because of hypothetical scaling concerns.

### Rationale
- The owner directly controls the Drive account and can access stored files outside the app.
- A browser-based app can potentially use an authorized Google OAuth flow and Drive API without introducing a separately operated database backend.
- A user-owned cloud location supports sequential device handoff: imports on iPhone can later be viewed on iPad, but simultaneous use is unsupported.
- This direction aligns with the $0 recurring-cost constraint better than relying on a paid production database, but free production use is not considered proven until current terms and configuration are verified.

### Constraints and design requirements
- Use an authorized OAuth flow; never ask for or store the user's Google password.
- Request the narrowest practical Drive permission. Evaluate `drive.file` and a dedicated app-created/user-selected folder; verify its actual behavior before committing to a scope.
- Do not put OAuth client secrets, access tokens, refresh tokens, or financial data in the public repository or static frontend source.
- Parse selected CSVs locally in the browser. The app must never upload or persist original CSV files, including in backups or restores. Preserve normalized records and necessary import provenance only, after explicit save to approved private storage. The owner may keep the original files locally.
- Treat browser storage as a cache, not the canonical store. The app is single-user and single-active-device: never support simultaneous use on two devices; refuse writes when another active session is detected. Device changes require an orderly handoff.
- Plan for expiring access tokens, explicit reauthorization, offline/error states, and provider/API revocation.
- Drive file APIs are not a transactional database. The tested browser-origin Drive v3 `files.update` path accepted a deliberately stale `If-Match` value (owner-confirmed 2026-10-31), so do not rely on it for compare-and-swap or stale-writer exclusion. Use a single-active-device operating model, app-level session detection, serialized writes, immutable object creation, verified commit ordering, and deterministic interruption recovery. Session detection is best-effort coordination, not a server-enforced lock; the owner must not use multiple devices simultaneously.
- Provide user-controlled export and a documented backup/restore approach. Verify that backups can actually be restored.
- Never present stale or incompletely synchronized data as fully current.
- The public GitHub repository remains code and synthetic test data only.

### Verification gates before production use
1. Verify the current Google OAuth consent configuration, production publishing requirements, scope policy, token lifetime/renewal behavior, and revocation handling.
2. Verify Drive API terms, quotas, any billing changes, and how the Google Cloud project is configured; do not assume a quota number alone proves $0 lifetime cost.
3. Demonstrate authorized create/read/update/export operations on synthetic records with sequential iPhone-to-iPad handoff; simultaneous use is unsupported.
4. Test session detection and write refusal, serialized operations, interrupted writes, ambiguous outcomes, duplicate imports, restore from backup, and revoked access. Do not treat multi-device concurrent editing as a supported scenario.
5. Review data flow, browser storage, logs, and permissions for privacy leakage.
6. Confirm the complete production path has no recurring cost and does not depend on an expiring trial.

## ADR-009 — Database identity, immutable storage, and recovery architecture

**Status: Design baseline merged in PR #19; production implementation not authorized.** The owner accepted 108 numbered decisions in [Database Identity and Lifecycle](archive/RETIRED_STORAGE_DESIGNS.md). The record defines the manifest, schema versions, physical copy lifecycle, immutable snapshot model, commit and transaction histories, initialization, migration, backup/restore, and recovery behavior.

The selected target model uses immutable content-addressed data objects and complete commit snapshot descriptors. The manifest publishes the current committed snapshot only after all referenced objects and metadata are staged and verified. The transaction journal is append-only, and interrupted operations are resolved by inspection rather than guesswork.

**Rejected mechanism:** the live raw REST probe returned HTTP 200 and read-back confirmed Drive applied a description update despite a deliberately stale `If-Match` value. The Drive file version is output-only and is not an atomic lock. The tested `If-Match` route is not a concurrency control and will not be used. **Accepted operating constraint:** Finance Tracker is single-user and single-active-device. Simultaneous use on two devices is unsupported; the app must detect an already-active session where possible and refuse writes in the second session. Session markers are best-effort detection only, not a server-enforced mutex. The owner agrees to use one device at a time. This operating model narrows the concurrency requirement but does not remove the need for serialized writes, idempotency, immutable objects, and crash recovery.

Merging PR #19 records this design baseline only. It does not approve production persistence. The synthetic feasibility and storage implementation have since merged; production acceptance remains separate.

## Open decisions and follow-up work

The identity/lifecycle baseline is settled. Do not reopen it because an old task list called its implementation future work. Current gaps are:

1. Dated financial-position evidence, balance/holdings/liability schema and reconciled completeness.
2. Distinct monthly-history records, one-time conversion and non-double-counting overlap rules.
3. Production account/database binding and supported owner-file ingestion.
4. Production release/sign-out clearing and actual browser/network/artifact privacy inspection.
5. Current OAuth/configuration, quota/billing and $0-cost evidence; routine backup policy after OAuth verification.
6. Live synthetic acceptance of changed paths, recovery/restore, sequential device handoff and explicit residual-risk/production approval.

Historical synthetic rehearsal evidence does not establish current production readiness. Verify the active route against [ADR-010](#adr-010-local-only-original-csv-files) and the [next steps](NEXT_STEPS.md).

## ADR-010 Local-only original CSV files

**Current decision, owner-confirmed 2026-11-23:** Parse selected CSVs locally in the browser. The app must never upload or persist original CSV files, including in backups or restores. Preserve normalized records and necessary import provenance only, after explicit save to approved private storage. The owner may keep the original files locally.

**Superseded decision:** The October 31 policy required 540 days of private Drive retention followed by confirmed deletion, with expiry preserved through backups. That decision superseded the earlier October 21 preference, but is no longer a release requirement. Older experiments and rehearsal evidence remain historical; this change does not authorize accessing or deleting legacy objects.

## Delivery sequence and schedule

The early MVP1 vertical slice and month-by-month schedule have been superseded by the [Alpha/Beta/v1.0.0 roadmap](ROADMAP.md) and [four-step Alpha plan](NEXT_STEPS.md). January 1, 2027 is the conditional v1.0.0 target, not an Alpha completion promise. Estimates and a dependency-based calendar remain open. Do not lower correctness, privacy or recovery requirements to meet the date.

## Decision discipline
Label claims **Verified**, **User-confirmed**, **Hypothesis**, or **Open**. Use primary-source URLs for provider claims and recheck time-sensitive terms. Change this record when decisions change.

## ADR-011 — Single-user, single-active-device operation

**Status: Accepted by project owner, 2026-10-31.** Finance Tracker is a personal, single-user application. Only one device may actively use the app at a time. Simultaneous use on two devices is unsupported, even if both sessions belong to the same owner. The app must refuse writes when it detects another active session and must provide a clear recovery/handoff path. The owner agrees not to edit Drive data outside the app and to switch devices only after ending the previous session.

The live Drive v3 raw REST experiment returned HTTP 200 and applied an update despite a deliberately stale `If-Match` value. Therefore the tested Drive update path does not provide server-enforced compare-and-swap and must not be used as a lock. Any app-level session marker/lease is best-effort detection, not a server-enforced mutex; simultaneous starts or network partitions may defeat detection. The single-device operating rule is therefore an explicit product constraint, not a technical guarantee supplied by Drive.

Within that constraint, writes must still be serialized in the active app, data objects should be immutable and retry-safe, commit publication must follow verification of all referenced objects, offline writes are prohibited, and interrupted/ambiguous operations must be recovered deterministically before further writes are enabled. This decision does not authorize production storage; implementation and fault-injection validation remain release gates.

## ADR-012 Lean ledger v1 storage redesign

**Status: accepted by the owner, 2026-12-01. Implemented on branch `t3/storage-redesign-adr` ([PR 100](https://github.com/AeroVega/finance-tracker/pull/100)), not merged.**

### Names

Two storage formats are in scope. Always use these names, qualified as the [version naming rule](STORAGE_TERMINOLOGY.md#version-naming-rule) requires:

- **Full-snapshot v1** (identifier `full-snapshot-v1`) is the storage format of existing folders. See [full-snapshot storage](FULL_SNAPSHOT_STORAGE.md).
- **Lean ledger v1** (identifier `lean-ledger-v1`) is its successor. See [lean ledger v1 storage](LEAN_LEDGER_STORAGE.md). The name does not fix a design detail. "Compact" is not used, because the retired canonical v4 used `compact-json-v1`.

### Context

Measured 2026-12-01 with invented data on branch `t3/retire-correction-rules`, commit `8214740` (`node --expose-gc tests/benchmark-snapshot-capacity.mjs`):

- A full-snapshot v1 snapshot costs about 2.6 KB per transaction in the dense fixture and 3.7 KB in the synthetic year. A bank CSV row is about 100 bytes.
- Each bank row is stored about three times: the observation keeps its `sourceFields` and a parsed `candidate`, and the activity keeps `sourceFields` again with about 40 parsed fields, most of them empty for a bank transaction. Observations are 44% of the bytes, activities 31% and events 24%.
- The dense fixture is 5.8 MiB at one year, 72% of the 8 MiB snapshot limit. At three years it is 17.4 MiB, and the real save refuses it with `byte-limit`.
- The same JSON gzips about 24 times smaller. Invented descriptions repeat, so real data will compress less.
- Every save uploads the whole ledger, every snapshot is kept, and Open audits all of them. History cost grows with ledger size times the number of saves.

User-confirmed: the owner recorded 634 transactions from January to most of November 2025, about 725 a year. Five years is about 3,600 transactions, or 9 to 13 MB in full-snapshot v1, which is over the limit.

Neither limit was derived from a measurement. The 8 MiB snapshot limit arrived with the PR 46 test build on 2026-11-16, and no document records its derivation. The 100 MB history trigger is an owner review trigger from PR 57 on 2026-11-24, not a limit.

### Decision

1. Design and build lean ledger v1 as a new storage format.
2. Keep full-snapshot v1 fully supported: open, save, encrypted backup and restore. The PR that delivers lean ledger v1 does not change that.
3. A later PR shows a deprecation warning when a full-snapshot v1 folder opens, and offers a migration from a full-snapshot v1 folder to a lean ledger v1 folder.
4. The migration follows the existing restore rule: it writes to a new empty folder, verifies the result independently, and never modifies or deletes the full-snapshot v1 source folder.

### What stays

Google Drive with the `drive.file` scope and a $0 recurring cost. The canonical ledger model, with append-only events and import provenance. Verified saves and fail-closed recovery. [ADR-010](#adr-010-local-only-original-csv-files) and [ADR-011](#adr-011--single-user-single-active-device-operation).

### Prototype measurements (2026-12-01)

`js/lean-ledger-codec.mjs` is a lossless record encoding. An activity is stored as the position of the observation that created it plus only the fields that differ, and an observation's `candidate` drops the fields it repeats from the observation. Decoding restores the exact canonical bytes, and `encodeLeanLedger` checks that before returning. `tests/lean-ledger-codec.test.mjs` covers invented fixtures and records that differ from their source.

`node tests/benchmark-lean-ledger.mjs` replaces every fixture ID with a random UUID first, because sequential fixture IDs compress unrealistically well. Bytes per transaction:

| Ledger | Full-snapshot v1 | Lean records | Full-snapshot v1, gzip | Lean records, gzip |
| --- | --- | --- | --- | --- |
| Synthetic year, 253 transactions | 3,691 | 2,232 | 312 | 208 |
| Dense, 1 year, 2,340 transactions | 2,593 | 1,728 | 237 | 171 |
| Dense, 5 years, 11,700 transactions | 2,596 | 1,728 | 235 | 169 |

Compression is the main lever: about 11 times. The record encoding saves a further 28% after compression. In the lean shape, events are the largest remaining part, mostly the `commandSignature` string, which repeats each command. At the owner's volume, five years at about 210 bytes per transaction is about 0.75 MB. Real descriptions vary more than invented ones, so real data will compress somewhat less.

### Design decisions

The owner answered the three owner decisions on 2026-12-01. The engineering choices followed on 2026-12-02. The [lean ledger v1 contract](LEAN_LEDGER_STORAGE.md) is the reference for each.

- **Retention (owner).** Option A: keep every save, with a lighter audit on Open. No saved file is deleted. Option B, checkpoints that delete older saved copies, was declined.
- **Minimum Safari (owner).** The owner's devices run iOS 27.2.1. Lean ledger v1 uses `CompressionStream` gzip and needs Safari 16.4 or later. Older Safari is refused with `compression-unavailable`.
- **Timing (owner).** Lean ledger v1 ships before v1.0.0.
- **Audit on Open.** Open, recovery and backup audit the head and its parent, the newest transition. Each save already reads back and checks its own transition, so every transition is checked at least once and none of these costs grows with the number of saves. A first version ran a full audit on every backup. The owner asked on 2026-12-02 to remove that growth before merge, so backups audit like Open. Full-snapshot v1 keeps its full audit.
- **History limit.** 1,000,000 revisions for lean ledger v1, since no operation walks the history. Full-snapshot v1 keeps 10,000.
- **Drive space** still grows with saves times ledger size: roughly 0.3 to 0.6 GB after five years at three saves a week, estimated. Keeping every save accepts that. The 100 MB review trigger still applies. The owner raised it to 1 GB on 2026-12-24.
- **Record shape.** The lossless record encoding from the prototype, plus gzip. Storing each source row once and deriving parsed fields on load was declined: a later parser change would then change how stored history decodes, and gzip already removes most of the repetition. Events, mostly `commandSignature`, remain the largest part and are left as they are.
- **Limits.** 5,000,000 stored bytes, from Google's multipart upload guidance, and 32 MiB of records, from the measured cost per transaction and Node decode memory. The derivations are in [Limits](LEAN_LEDGER_STORAGE.md#limits).
- **Upload method.** Multipart stays. Google describes it for files of 5 MB or less, which the stored limit keeps. Resumable upload is not needed.
- **New folders.** Create and Restore write lean ledger v1. Existing full-snapshot v1 folders keep their format. Restoring a full-snapshot v1 backup moves its ledger to a new lean ledger v1 folder. The in-app migration and deprecation warning of decisions 3 and 4 remain a later PR.
- **Backups.** A lean ledger v1 folder exports a new backup format that holds the compressed snapshot, so a backup admits any ledger its folder can store. Restore reads both formats.
