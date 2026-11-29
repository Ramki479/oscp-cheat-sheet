# Architecture Upgrade — Phase 5: Guided Enumeration

**Date:** 2026-11-29
**Predecessor:** `audit/UPGRADE-PHASE4-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase5-pre/`
**Evidence:** `audit/evidence/upgrade-phase5-verification.txt`

## Scope

Implemented P5 guided enumeration only. No command, step, page, status or stable ID
changed. Dataset remains 25 pages / 398 steps / 420 commands / 58 variables with the
same 3 pre-existing extraction warnings and the same status distribution
(257 / 130 / 11).

## Regressions in the existing enumeration path

Steps already carried rich decision fields (`lookFor`, `decision`, `success`,
`failure`, `next`, `mistake`, `evidence`) and the service view rendered them all at
once. There was no way to walk one step at a time, skip completed work, or follow the
handbook’s own “next” cue without scrolling a long page. This phase adds a view over
that existing data; it does not author new guidance or commands.

## Changes made

### New `assets/guide.js` (pure, DOM-free)

- `buildGuideSteps(groups)` — flattens filtered service/page groups into a stable
  sequence, keeping references to the original step, page, section and command objects.
- Prompt extraction in handbook order, omitting empty fields.
- `guideProgress()`, `firstGuideIndex()`, `nextGuideIndex()`, `prevGuideIndex()` —
  progress counting, start-at-first-undone selection, done-skipping with wrap-around,
  and an explicit skip mode.

### `assets/app.js`

- New `state.guide` (`active`, route key, sequence, index, session-only done list).
- A **Guide** toggle in the service bar turns the current service or page into a
  one-step-at-a-time view. It exits automatically on route change, filter change or
  search, so two views never mix.
- Guided view shows step X of N, a progress bar, Previous / Mark done / Skip / Next /
  Exit controls, the original commands, and the handbook’s look-for, decision,
  success, failure, next, mistake and evidence cues with live variable substitution.
- `Mark done` uses the Phase 4 machine workspace when a machine is active and
  advances to the next undone step. With no machine, progress is session-only and the
  UI points to Machines. `Previous` always steps back so the last action can be
  reviewed.
- ArrowLeft / ArrowRight navigate when focus is not in a field; Escape exits the guide.
- “Open full step →” jumps to the normal page view with the existing step highlight.

### `index.html` / `assets/app.css`

No new markup. Added compact styling for the guide toggle, progress bar, controls,
hint and prompt list. No theme redesign.

### Bundling and offline

- `tools/bundle.mjs` requires `assets/guide.js`; `tools/check-cache-version.mjs`
  tracks it as precached.
- `sw.js` version `oscp-cheat-v15 → oscp-cheat-v16`; new module added to `SHELL`.

## Tests added

- `tests/guide.test.mjs` (7 tests): stable flattening and source references,
  handbook prompt order and empty-field omission, progress counting, start-index
  selection, done-skipping and wrap-around for both directions, and skip mode.
- `tests/browser.test.mjs` (3 tests): guided walk with prompts, commands, buttons and
  arrow keys; done state from a machine auto-advances and can be undone; starting a
  search exits guided mode.

## Regressions found and fixed during this phase

1. The first implementation made **Previous** skip done steps, so marking a step done
   and pressing Previous jumped past the step just completed instead of back to it.
   Changed Previous to always move one position; Next still skips completed steps.
   No test fixture was weakened.

No other defect remained from this phase’s work.

## Verification actually executed

From `audit/evidence/upgrade-phase5-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with **16 files**, 1072.5 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v16`.
- `npm test` — **136 tests, 136 pass, 0 fail, 0 skipped** in 94.18 s. Browser tests ran
  in real headless Chromium, including all three new guided-enumeration acceptance tests.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v16";`; inspected the full
  `SHELL` array and confirmed `assets/guide.js` is listed.
- Built bundle contains the expected 16 files including `build/assets/guide.js`.

## Policy check

- No command duplicated, deleted or relabelled; no status or stable ID changed.
- No `Lab Tested` or `Simulated` status introduced.
- Guided prompts are read from existing step fields; no new command text was authored.
- Session-only guide progress holds IDs only. Persisted progress still requires the
  existing machine-workspace opt-in.
- No new hash route, backend, API, CDN or runtime dependency. The guide is a view over
  `#/p/<slug>` and `#/s/<service>`.
- No offensive command is executed; the guide only renders and copies text.

## Known limitations (intentional for this phase)

- The guide follows dataset order and existing `next` text; it is not a rule engine
  that infers branches from scan output.
- Guided prompts are the original handbook text, including markdown; they are not
  rewritten per phase.
- Without an active machine, done markers are lost on reload by design.
- The guide does not yet attach evidence artefacts to a step; that is Phase 6.
- There is no per-service resume point in the URL; the guide always starts at the
  first undone step or an explicitly pending step.

## Review gate

Phase 5 is complete and verified. Await approval before Phase 6 (evidence tracking).
