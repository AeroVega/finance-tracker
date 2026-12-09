# Agent verification and benchmarking

Use these scripts while developing features and performance fixes. Every tool runs with Node and a local Chromium, Chrome, or Edge binary, with zero npm dependencies and zero Google login. All records are invented.

These checks verify local code, layout, simulated Drive flows, and scaling trends. They do not replace live Google sign-in, physical iPhone or iPad Safari checks, or the full CI Node suite.

## Fast preflight while working

Run the default preflight after edits:

```sh
node scripts/agent-check.mjs --fast
```

This command checks JS/MJS/CJS syntax across `js/`, `components/`, `prototype/`, and `scripts/`, validates error codes and documentation links, reports whether your branch touches [guarded code](GUARDED_CODE.md), and runs all six browser journeys against the local simulated Drive.

Pass `--full` to include the nine-viewport UI check and the quick 1-year and 3-year scale benchmark. Pass `--tests=name1,name2` to run targeted files in `tests/` alongside the preflight checks.

## Local sandbox server without Google login

Start a local server with an in-memory simulated Google Drive:

```sh
node scripts/serve-sandbox.mjs --drive-sim --seed=synthetic --auto-confirm
```

Open the printed `/finance-tracker/` URL in any browser. Click **Open a folder** to load the pre-seeded folder without a Google account or network traffic.

Available `--seed` options:

- `none`: empty folder, ready for **Create a new folder** or backup restore.
- `synthetic`: the invented 2025 year.
- `position`: the invented financial-position and holdings fixture.
- `dense-1y`, `dense-3y`, `dense-5y`: multi-year dense ledgers with 2,340 to 11,700 activities.

Pass `--format=full-snapshot-v1` to test the older snapshot format instead of `lean-ledger-v1`. Pass `--latency=phone` or `--latency=slow` to inject modeled Drive delays. Shipped files in `index.html` and `js/` are never modified on disk; the server injects the Google and Drive shim only in memory.

## Real-browser end-to-end journeys

Run all simulated-Drive browser journeys:

```sh
node scripts/verify-journeys.mjs
```

Pass `--journey=<name>` to run a single journey while iterating. Available journeys: `create-save-reopen`, `csv-import-and-review`, `activity-grouping-and-filters`, `accounts-and-planning`, `backup-and-restore`, `fault-recovery`, and `empty-and-partial-states`. Pass `--mobile` to run at a `390x844` touch viewport, or `--headed` to watch the browser window.

## Nine-viewport UI and diagnostic check

Run the layout, overflow, touch-target, draft-continuity, and diagnostic check:

```sh
node scripts/check-apple-ui.cjs
```

The script starts its own local static server when `FINANCE_UI_URL` is unset. Set `CHROMIUM_PATH` to select a specific browser binary, or `FINANCE_UI_SCREENSHOTS` to save viewport PNGs to an existing directory.

## Multi-year scale and browser benchmark

Measure storage limits, Node CPU time, simulated Drive latency, and real-browser UI and memory behavior as ledger history grows:

```sh
node scripts/bench-app.mjs --years=1,3,5
```

Pass `--quick` for `1,3` years, `--no-browser` for Node and Drive metrics only, or `--mobile` for a `390x844` touch viewport. Save a baseline and compare changes with `--save` and `--compare`:

```sh
node scripts/bench-app.mjs --years=1,3,5 --save=before.json
node scripts/bench-app.mjs --years=1,3,5 --compare=before.json
```

Keep temporary benchmark output files outside the repository or delete them before committing.
