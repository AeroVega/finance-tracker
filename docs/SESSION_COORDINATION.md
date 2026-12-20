# Single-active-session coordination

**Status:** Implemented and merged (originally introduced in PR #21). Current verification and authorization live in [Current state](CURRENT_STATE.md).

## Operating rule

Finance Tracker is single-user and single-active-device. A device must acquire and verify the active session before any storage mutation. An explicit **Open a folder** on another tab or device takes over the active session; see [Takeover on Open](#takeover-on-open). Nobody has to release a session before switching devices.

This is best-effort coordination, not a server-enforced mutex. The tested Drive v3 update path accepted a deliberately stale `If-Match` header, so it cannot be used for atomic compare-and-swap or fencing. Simultaneous starts, a network partition, and a client that continues after losing connectivity can still produce races. This limitation must remain visible in product and release documentation.

## Session record contract

The version-1 session record contains:
- `format` and `version` for strict recognition;
- a random per-page `sessionId`;
- `state`: `active` or `released`;
- `startedAt`, `heartbeatAt`, and `expiresAt` as UTC epoch milliseconds;
- `releasedAt`, null until orderly release.

The storage adapter must read the complete record and distinguish an absent record from an unavailable or malformed result. It must not map network errors, authorization failures, incomplete enumeration, or malformed JSON to "no session."

## Acquisition and write gating

1. Read and validate the current record.
2. If active and within the heartbeat window, refuse automatic acquisition. An explicit Open then takes over, as step 3 describes for a stale session.
3. On explicit **Open a folder**, recover a conclusively stale session in the already verified selected folder. Re-read the exact marker immediately before replacement and verify the replacement by read-back. Audit unresolved publication and verify the saved database before enabling writes. Do not recover on page load, a timer, or retry of an unrelated write.
4. If released or absent, write a new session record and read it back. Only an exact owner match establishes local ownership.
5. Before every mutation, re-read the record and require an exact active `sessionId` match. Serialize mutations within the page.
6. Offline status, read errors, malformed/ambiguous state, changed ownership, failed heartbeat, or failed read-back disables writes.

The re-read-before-write pattern narrows races but is not atomic. It must never be described as preventing every concurrent writer.

## Takeover on Open

**Owner direction, 2026-11-30.** Release had stayed necessary: a tab left open on one device kept its heartbeat fresh, so another device could not open the folder. An explicit Open now replaces a live marker of another tab or device. It uses the stale-recovery path in `SessionCoordinator.recoverStale` with `takeover: true`, passed through `full-snapshot-storage.mjs` and `full-snapshot-application.mjs` from `DashboardSyntheticStorage.connect`:

1. Open requires an existing folder. Start, then same-page resume, fails with `session-active`, `ownership-lost` or `stale-session`.
2. The coordinator re-reads the marker. It requires the exact record it inspected, still `active`, then writes its own record and verifies it by read-back. An ambiguous, malformed, future-dated or unreadable marker still refuses.
3. The storage engine audits history as it does for stale recovery, so a save the other page left half-published goes through recovery.
4. The displaced page fails its next ownership check. Each mutation re-reads the marker, and each heartbeat verifies it, so it stops writing. Its unsaved changes stay in its tab. Its own Open takes the folder back the same way.

**Residual race.** One mutation that the displaced page dispatched before the takeover can still land. It cannot fork history: every save compares the manifest with the one it opened and refuses with `base-conflict` when it changed, and a pending publication is audited at Open. The worst case is a refused save that needs a reopen. Tests: `tests/session-coordination.test.mjs`, `tests/full-snapshot-google-ui-scenarios.test.mjs` and `tests/production-app-flow.test.mjs`.

**Close this folder.** The former **Release session** control remains, renamed. It is optional. It closes the session and clears the tab's loaded records, unsaved edits and token.

## Heartbeats, crashes, and handoff

The active page uses `SessionCoordinator.startHeartbeat()` to refresh `heartbeatAt` and `expiresAt` on a regular cadence (default: one third of the expiry window). A heartbeat first verifies the current owner, then writes and reads back the refreshed record. Going offline or encountering a failed/unverifiable heartbeat immediately disables writes and stops the timer. Browser background suspension may delay timers; every write still performs a fresh ownership read, so an expired lease blocks writes on resume. After a transient interruption, the same page may call `SessionCoordinator.resume()`; it regains ownership only if the exact prior session ID is still active. If the lease has expired, use **Open a folder** to recover; a suspended page must not silently resume writes. If another ID owns the marker or the marker is ambiguous, writes remain disabled.

An orderly release, now the optional **Close this folder**, runs these steps:
1. Stop accepting new writes.
2. Wait for in-flight serialized writes to finish.
3. Write `state: released` and `releasedAt`.
4. Read the record back and verify the same `sessionId` is released.
5. After verified release, the next Open acquires a released marker without a takeover.

A browser crash cannot reliably execute release. Its record ages into the stale state after the heartbeat window. On the next device, wait until the heartbeat window has expired, then choose **Open a folder**. No release of the old device or separate recovery action is required after the marker is conclusively stale. A merely late heartbeat is not sufficient evidence; a live or unverifiable marker still blocks acquisition. A browser close/pagehide event is only a best-effort release opportunity, never proof of release.

## Failure behavior

| Condition | Required behavior |
| --- | --- |
| Another fresh active session | Refuse automatic acquisition. An explicit Open takes over; the displaced page loses writes |
| Stale heartbeat | Recover on explicit Open only, after fresh verification of conclusive staleness; otherwise refuse |
| Network interruption or Drive error | Ownership unknown; disable writes |
| Malformed/future-dated/contradictory record | Fail closed; require manual resolution |
| Ownership changes during a heartbeat/write check | Disable writes immediately |
| Release write/read-back fails | Do not claim handoff completed; keep writes disabled |
| Offline | No writes and no local queue |

## Test scope and limitations

`js/session-coordination.mjs` is a storage-adapter-independent state machine. `tests/session-coordination.test.mjs` uses a deterministic in-memory adapter and covers active-session refusal, stale recovery, malformed/future records, network interruptions, ownership loss, offline refusal, local write serialization, orderly release, release failure, and browser-crash staleness.

These tests verify client logic, including lost create/update responses resolved only by exact read-back, not Google Drive's live consistency, multi-device mutual exclusion, background timer behavior on iOS Safari, or production integration. The browser harness `prototype/session-coordination-test.html` exercises the real coordinator and Drive adapter with the existing Google OAuth and Picker configuration. It rejects the canonical `finance-tracker-database` folder by name and requires explicit confirmation that the selected folder is dedicated to synthetic testing. Use it only with a separate synthetic folder. The harness does not read or modify ledger files; its only Drive mutation is the session marker. It intentionally leaves a released marker in place for the next device to reuse. No production manifest, ledger, or CSV data may be accessed.

## Explicit limitations

- No server-enforced lock or fencing token exists.
- A read/check/write/read-back sequence can still race because Drive updates are not atomic compare-and-swap.
- Browser crashes cannot guarantee release.
- Network partitions can hide another session or prevent verification.
- Device clocks may differ; future-dated records are treated as ambiguous.
- Heartbeat timing must be conservative and tuned against iOS Safari background suspension.
- Do not enable production financial-data writes based solely on this prototype.

## Browser harness reporting behavior

The session test page clears the previously displayed marker classification while a fresh Drive inspection is pending. It renders the marker classification and inspection details only from the latest completed inspection; a late result cannot overwrite a newer inspection or a successful acquire, recovery, or release action. The page keeps the separate local-ownership indicator conservative: an active Drive marker does not imply this page owns it.

## Independent renewal and safe drain (PR #24)

**Verified (local deterministic tests):** transaction admission/drain and session-marker mutation use separate queues. Heartbeat, acquisition, same-session resume, stale recovery, and final release serialize their marker operations. Long transaction I/O no longer blocks heartbeat renewal.

Orderly release closes new admission while admitted writes retain their guards. Heartbeats continue during that drain. The optional `beforeRelease` callback runs after drain, before the final marker write; the application uses it to reject unresolved transaction state. This callback must inspect state only, not await another coordinator session operation on the same queue. A rejected callback retains the active marker and renewal. Final release verifies current ownership, stops renewal, writes the released marker, and verifies it by read-back. Late queued timer failures cannot replace the completed status or revive the session.

This is still best-effort ownership. Background suspension can prevent renewal; stale or unverifiable sessions do not renew themselves automatically. Explicit Open and all existing ownership guards remain required.

## Delayed marker visibility and cancelled acquisition

**Verified in synthetic tests, November 11, 2026:** a successful marker create
followed by one omitted folder-list result reproduced `ownership-unknown` with
one marker and no acquired session. **Hypothesis:** this could explain the
owner's failure on deployed `5317afdf`; no live request evidence establishes
that cause. The affected folder and marker must remain untouched.

The Drive adapter now enumerates every candidate matching the marker name **or**
its app property, following every page and requiring `incompleteSearch: false`.
Unrelated ledger objects are excluded from this ownership query. Name-only and
property-only malformed candidates and duplicates still refuse ownership.
Database emptiness, physical history and locator checks retain full enumeration.
Drive query syntax is documented in the [files search guide](https://developers.google.com/workspace/drive/api/guides/search-files).

After a single create or update, exact readback gets up to four attempts with
200, 400 and 800 ms waits. Absence, the exact pre-write record, or the narrowly
validated version-only disagreement described below permits another read.
Conflicting ownership, a replacement ID, malformed metadata,
authorization, network or incomplete-list errors stop immediately. A generated
marker ID remains pinned in the adapter after dispatch. Its later absence is
unknown ownership, never permission to create another marker. Submitted bytes
and create/update responses never establish ownership.

Each adapter read or write has a 60-second abort deadline covering listing,
media/body consumption and verification. This is an I/O budget per operation,
not a promised total connection time. Browser suspension can delay timers;
abort cannot retract a remote mutation already dispatched. Expiry or cancellation
leaves ownership unknown and preserves the marker. Offline/pagehide cancellation
also closes queued acquisition and prevents late success from initializing the
database. Existing guards for already-dispatched financial writes and recovery
remain separate and unchanged.

The coordinator's post-write read remains intentional. Adapter verification
resolves ambiguous transport outcomes; the coordinator independently confirms
ownership at its state transition. Heartbeat, normal mutation checks, explicit
stale recovery and orderly release retain their existing roles. Nothing here
creates a server lock, automatic takeover, automatic reconnect or cleanup.

The seeder's durable-write counter observes transaction-adapter mutations; it
excludes session-marker writes. Its zero is therefore not proof of an untouched
folder. The failure message now states that boundary explicitly.

## Safe claim diagnostics

The synthetic-year page displays a fixed `Session diagnostic` for an
`ownership-unknown` failure. Its allowlisted `check` distinguishes replacement
marker IDs, prewrite or readback record disagreements, individual closing
metadata checks, and the coordinator's independent readback. `unknown` means
this diagnostic cannot distinguish the cause. The diagnostic includes no IDs,
versions, timestamps, hashes, URLs, tokens, raw exceptions or provider bodies.
It is observational only: it does not retry a write, relax any ownership check,
recover a session, or initialize a ledger after an unconfirmed claim.

For the owner-reported claim failure on `b9e3950`, these are possible failing
checks, not an established live cause. Preserve the affected folder and tab.
Use a separate disposable synthetic folder for any subsequently authorized
live reproduction. Share the displayed diagnostic text, not a HAR export,
request headers, copied cURL, credentials or marker contents. Synthetic HTTP
and controller tests prove propagation and refusal behavior, not live Drive
consistency or physical Safari behavior.

## Version disagreement during write verification

**User-confirmed:** the diagnostic build reported `closing-version-changed`
while claiming a session in a fresh synthetic folder. This establishes a
list-versus-closing metadata version disagreement, not its server-side cause.
[Drive's version contract](https://developers.google.com/workspace/drive/api/reference/rest/v3/files)
includes every server change, including changes not visible to the user.
Metadata settling is a hypothesis; a media GET causing that change is unproven.
The same coordinator cannot heartbeat during initial acquisition: both use the
session queue, and heartbeat requires verified ownership.

After this adapter's own mutation only, a version-only disagreement can consume
one of the existing bounded readback attempts. The failed-bracket JSON must
exactly match the submitted record or the pre-write record; it is never accepted
as ownership evidence. Each attempt repeats complete candidate enumeration,
media reading and closing metadata verification. A conflicting record, other
metadata disagreement, duplicate, replacement, cancellation or exhausted budget
still fails closed. Normal reads do not retry version disagreements. No mutation
is repeated, no marker is deleted, and the coordinator's independent read remains.

**Verified in local invented HTTP fixtures:** a transient metadata-only version
change fails on the diagnostic baseline and passes with fresh stable evidence.
Persistent drift, competing record, duplicate appearing during the wait and
cancellation refuse ownership without a second mutation. This is not live Drive
acceptance or evidence that the owner's exact failure will settle within budget.
