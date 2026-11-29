# Architecture Upgrade — Phase 4: Machine Workspace

**Date:** 2026-11-29
**Predecessor:** `audit/UPGRADE-PHASE3-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase4-pre/`
**Evidence:** `audit/evidence/upgrade-phase4-verification.txt`

## Scope

Implemented P4 machine workspace only. No command, step, page, status or stable ID
changed. Dataset remains 25 pages / 398 steps / 420 commands / 58 variables with the
same 3 pre-existing extraction warnings and the same status distribution
(257 / 130 / 11).

## Regressions in the existing workspace path

Before this phase, “machine notes” existed only as a static reference page in the
dataset. There was no place to track a target machine, its host, personal notes or
per-machine step progress. The app had two panels (Inputs and Quick access) and two
hash route families (`#/p/…`, `#/s/…`); this phase extends the existing panel system
rather than introducing a third panel or route.

## Changes made

### New `assets/machines.js` (pure, DOM-free)

- `normaliseMachine()` — bounded name (60), host (120), role (60) and notes (2,000),
  hostname/IPv4 shape check for the host field, and the same secret redaction used by
  Quick access. Rejects unnamed machines.
- `normaliseMachines()` — rebuilds persisted workspace state: caps 20 machines,
  deduplicates IDs, validates the active ID against existing machines, drops stale
  done-step IDs, caps 400 done steps per machine and re-sanitises all text.
- `toggleStepDone()` — immutable toggle of a stable step ID in a machine’s done set.
- `makeMachineId()` / `MACHINE_LIMITS` — URL-safe IDs and shared bounds.

### `assets/app.js`

- New state: `machines`, `activeMachineId`.
- A compact machine chip in the service bar shows the active machine and its done-step
  count; clicking it opens the workspace. A **Machines** topbar button does the same.
- Quick access gained a **Machines** tab: pick the active machine, add a machine
  (name / host / role), edit those fields and notes, delete a machine, copy its host
  into `TARGET_IP` with an explicit button, and review or undo marked steps.
- Every step header gained a ○/✓ control that marks the step done **for the active
  machine only**. With no machine selected it opens the workspace instead of silently
  doing nothing. Progress state is synchronised across re-renders.
- Persisted under a new `oscp.machine` key, only with the existing “Remember non-secret
  values” opt-in. Turning opt-in off removes the key, clears the in-memory workspace,
  resets step controls and the service bar.
- `Use host as TARGET_IP` runs the value through the existing `validateValue("host")`
  before setting it, updates pinned inputs and re-renders commands. Nothing is
  substituted automatically.

### `index.html` / `assets/app.css`

Added the topbar **Machines** button and updated the Quick access description. Added
compact styling for the machine chip, picker, forms, actions and progress list. No
theme redesign.

### Bundling and offline

- `tools/bundle.mjs` requires `assets/machines.js`; `tools/check-cache-version.mjs`
  tracks it as precached.
- `sw.js` version `oscp-cheat-v14 → oscp-cheat-v15`; new module added to `SHELL`.

## Tests added

- `tests/machines.test.mjs` (8 tests): field bounding, host shape rules (including
  rejecting a URL with credentials), secret redaction in notes, stale-ID removal and
  done-step filtering, workspace cap and valid active fallback, malformed roots,
  immutable done toggling, and URL-safe ID generation.
- `tests/browser.test.mjs` (3 tests): machine creation plus per-step progress survives
  a reload only after opt-in; machine notes are redacted before storage and the host
  primes `TARGET_IP` in rendered commands; turning opt-in off clears `oscp.machine`
  and resets the UI.

## Regressions found and fixed during this phase

1. A unit fixture expected a 300-character host to be rejected, but the helper
   correctly truncates it to the 120-character limit before shape validation. The
   fixture now asserts the bound. No production change.
2. A unit fixture expected an active ID outside the 20-machine cap to survive, but the
   helper correctly falls back to an existing machine. The fixture now uses an ID
   inside the cap. No production change.

No production defect remained from these findings.

## Verification actually executed

From `audit/evidence/upgrade-phase4-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with **15 files**, 1061.2 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v15`.
- `npm test` — **126 tests, 126 pass, 0 fail, 0 skipped** in 56.70 s. Browser tests ran
  in real headless Chromium, including all three new machine-workspace acceptance tests.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v15";`; inspected the full
  `SHELL` array and confirmed `assets/machines.js` is listed.
- Built bundle contains the expected 15 files including `build/assets/machines.js`.

## Policy check

- No command duplicated, deleted or relabelled; no status or stable ID changed.
- No `Lab Tested` or `Simulated` status introduced.
- Machine host/name/role are non-secret metadata; notes are shape-redacted before
  storage. No rendered command or pinned secret is written to `oscp.machine`.
- No new hash route, backend, API, CDN or runtime dependency. Hash URLs remain
  `#/p/<slug>` and `#/s/<service>` with IDs only.
- Host-to-variable priming is an explicit user action; the app executes no command.

## Known limitations (intentional for this phase)

- Progress is a simple done/not-done marker, not evidence of a result; evidence records
  are Phase 6.
- There is no import/export or cross-device sync; workspace state is local and
  opt-in only.
- Done state is per machine but not per command within a step.
- Redaction is shape-based; a live secret that is neither an in-memory value nor a
  recognised shape can still be typed into a note. Do not paste live credentials.
- Machine notes are separate from step notes in Quick access; unifying them would
  change existing IDs and is deferred.

## Review gate

Phase 4 is complete and verified. Await approval before Phase 5 (guided enumeration).
