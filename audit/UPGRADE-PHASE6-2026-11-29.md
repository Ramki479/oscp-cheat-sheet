# Architecture Upgrade — Phase 6: Evidence Tracking

**Date:** 2026-11-29
**Predecessor:** `audit/UPGRADE-PHASE5-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase6-pre/`
**Evidence:** `audit/evidence/upgrade-phase6-verification.txt`

## Scope

Implemented P6 evidence tracking only. No command, step, page, status or stable ID
changed. Dataset remains 25 pages / 398 steps / 420 commands / 58 variables with the
same 3 pre-existing extraction warnings and the same status distribution
(257 / 130 / 11).

## Regressions in the existing evidence path

Steps already had an `evidence` field in the handbook data, but it was read-only text.
There was no place to record what was actually observed on a machine, and the only
free-text store was the per-step note in Quick access. Reusing notes for evidence would
blur a personal note with an observation and had no machine scope. This phase adds a
separate, bounded evidence record type without touching note IDs or step statuses.

## Changes made

### New `assets/evidence.js` (pure, DOM-free)

- `normaliseEvidence()` — requires a known stable step ID and non-empty detail; bounds
  detail to 1,200 characters, validates type against four labels, validates machine ID,
  keeps a timestamp and returns immutable records.
- `normaliseEvidenceState()` — rebuilds persisted records with stale step/machine IDs
  removed, duplicate IDs regenerated, and all free text re-sanitised on load; caps
  300 records.
- `addEvidenceRecord()`, `evidenceForScope()`, `evidenceCounts()` — immutable insert,
  per-machine/session filtering and step badge counts.
- Redaction reuses `sanitizeSensitiveText()` from Phase 3, then adds evidence-specific
  shape checks for Authorization/Bearer/API-key/Cookie assignments, long base64-like
  blobs, private-key blocks and URL user-info credentials.

### `assets/app.js`

- New `state.evidence` and `state.quickEvidenceStep`.
- Every step header gained a ▣ evidence button showing the count for the active machine
  (or session). It opens the new Quick access tab with that step preselected. The guide
  view gained the same evidence entry point.
- New **Evidence** tab in Quick access: choose step and type (Observation / Result /
  Blocked / Reference), write a short observation, review records for the active scope,
  open the referenced step and delete records.
- With an active machine, records are scoped to it. Without one, records are explicitly
  session-only and are not persisted.
- Persisted under `oscp.evidence`, gated by the existing “Remember non-secret values”
  opt-in. Turning opt-in off removes the key, clears in-memory records and resets the UI.
- Evidence never changes a step status and is labelled as a personal observation, not
  proof of execution.
- `renderMain()` now synchronises step controls after every render.

### `index.html` / `assets/app.css`

Updated the Quick access description to include evidence. Added compact styling for the
evidence form, record list and step badge. No theme redesign.

### Bundling and offline

- `tools/bundle.mjs` requires `assets/evidence.js`; `tools/check-cache-version.mjs`
  tracks it as precached.
- `sw.js` version `oscp-cheat-v16 → oscp-cheat-v17`; new module added to `SHELL`.

## Tests added

- `tests/evidence.test.mjs` (8 tests): required step/detail, field bounds and invalid
  type/machine handling, redaction of live values and secret shapes, stale reference and
  record-cap cleanup, malformed roots and duplicate IDs, immutable insert, scope
  separation/counting and stable URL-safe IDs.
- `tests/browser.test.mjs` (3 tests): evidence attaches to a machine, appears on its step
  and survives reload only after opt-in; secrets are redacted before storage and the
  step status badge is unchanged; session-only evidence is not stored and opt-out clears
  stored records.

## Regressions found and fixed during this phase

1. `normaliseEvidenceState()` initially converted an array root to `{}` before reading
   it, so array-shaped input lost every record. Fixed by reading the raw array directly.
   This was a production defect and is now covered by a unit test.
2. A fixture using a 5,000-character run of `x` was collapsed by the intentional
   long-base64 redaction, so the bound assertion saw the replacement text. The fixture
   now uses ordinary words and asserts the upper bound. No production change.
3. The browser opt-out test clicked the topbar while the Quick access scrim was still
   open, so `#remember` never appeared. The test now closes Quick access first. No
   production change.

No production defect remained after these fixes.

## Verification actually executed

From `audit/evidence/upgrade-phase6-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with **17 files**, 1084.2 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v17`.
- `npm test` — **147 tests, 147 pass, 0 fail, 0 skipped** in 107.14 s. Browser tests ran
  in real headless Chromium, including all three new evidence acceptance tests.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v17";`; inspected the full
  `SHELL` array and confirmed `assets/evidence.js` is listed.
- Built bundle contains the expected 17 files including `build/assets/evidence.js`.

## Policy check

- No command duplicated, deleted or relabelled; no status or stable ID changed.
- No `Lab Tested` or `Simulated` status introduced. Evidence records are observations,
  never execution proof.
- Evidence text is bounded and shape-redacted before storage. No rendered command,
  pinned secret, cookie, token or hash is written to `oscp.evidence`.
- No new hash route, backend, API, CDN or runtime dependency. Evidence is reached from
  existing step views and the existing Quick access panel.
- No offensive command is executed; the app only stores and displays user-entered text.

## Known limitations (intentional for this phase)

- Evidence is text only: no screenshots, files, timestamps from external tools or
  automatic capture.
- Redaction is shape-based; a novel secret format typed into a note may still persist.
  Do not paste live credentials.
- Records are per step and per machine, not per individual command inside a step.
- Without an active machine, evidence is lost on reload by design.
- Evidence does not feed back into step status or guide branching; that would require
  real lab execution and a separate policy decision.

## Review gate

Phase 6 is complete and verified. Await approval before Phase 7 (UX refinements).
