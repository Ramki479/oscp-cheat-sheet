# Architecture Upgrade — Phase 8: Pivoting Refinements

**Date:** 2026-11-29 (verification completed 2026-11-30)
**Predecessor:** `audit/UPGRADE-PHASE7-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase8-pre/`
**Evidence:** `audit/evidence/upgrade-phase8-verification.txt`

## Scope

Implemented P8 pivoting refinements only. The canonical 75-step library remains
`content/raw/tunneling.html`; no `pivoting.html` was created. The raw source is byte-for-byte
unchanged:

```text
ecf2e3e81816fc375b086c1393863ae1b99674916826d5938588d905ce2b95a1  content/raw/tunneling.html
ecf2e3e81816fc375b086c1393863ae1b99674916826d5938588d905ce2b95a1  .../phase8-pre/content/raw/tunneling.html
```

Global dataset counts and status distribution are unchanged:
25 pages / 398 steps / 420 commands / 58 variables / 107 tools / 3 pre-existing extraction
warnings, with statuses 257 `Syntax Checked`, 130 `Documented`, 11 `Environment Dependent`.

The tunneling page remains 75 steps / 97 commands / 15 sections, with stable first ID
`tunneling-12`, stable last ID `tunneling-75`, and all 75 IDs unique.

## Regressions in the existing pivoting path

Inspection found three concrete gaps:

1. `Initiator:` guidance exists 34 times in the raw tunneling source but was not a recognised
   parser field. It was folded into `Prerequisites`, so it never appeared as a labelled step
   field, guided prompt or searchable field.
2. Three table-only sections — Quick Pivoting Decision Tree, Troubleshooting and Quick
   Reference Table — rendered on the page but were excluded from section chips because chips
   only included step sections.
3. Variables used inside those table cells were not collected by the input drawer, even though
   table cells are variable-interpolated. Browser coverage only asserted the page title, so
   none of the 75-step structure or stable IDs were protected.

## Changes made

### `tools/parse.mjs`

- Added `Initiator` to the bold-label normalisation and the recognised field list.
- Added `fields.initiator` to the parsed step shape and to the empty-field cleanup list.
- Existing `**Initiator:**` text is moved out of `prereqs` into the new field; no wording is
  rewritten and no command block is touched.

### `assets/app.js`

- Step field rendering now shows `Initiator` after `Prerequisites`.
- Section chips on `#/p/tunneling` now include table-only sections; their existing stable
  section IDs remain the jump targets.
- `usedTokens()` now takes all blocks on a page (including tables and prose) and delegates to
  the new pure helper, so variable inputs exposed by reference tables can be set.

### `assets/engine.js`

- Added pure `tokensFromBlocks()` helper that collects `<TOKEN>` placeholders from commands,
  fields, prose, list items, table headers and table cells. No DOM, storage or fetch.

### `assets/guide.js`

- Added `Initiator` to `GUIDE_FIELDS`, before `Look for`, so guided pivoting surfaces tunnel
  direction at the point it is needed.

### `assets/search.js`

- Added `fields.initiator` to the search haystack. This makes the existing pivot-direction
  notes searchable without adding a new document type.

### Bundling and offline

- `sw.js` version `oscp-cheat-v18 → oscp-cheat-v19`; no asset was added, so the existing
  precache list remains complete.
- Generated `data/commands.json` now contains 34 structured `initiator` fields. Other
  generated data files were rewritten by `npm run build` with unchanged item counts.

## Tests added

- `tests/data.test.mjs` — tunneling keeps 75 unique steps, 97 commands, 15 sections, stable
  first/last IDs and 34 structured Initiator fields; no `Prerequisites` field still contains
  `Initiator`.
- `tests/engine.test.mjs` — `tokensFromBlocks()` collects command, field, prose, list and table
  placeholders.
- `tests/guide.test.mjs` — guided prompts show `Initiator` before `Look for` when present.
- `tests/browser.test.mjs` — real Chromium check that the tunneling page renders 75 stable
  steps, exposes all three table-only section chips, shows a labelled Initiator field, and
  lists table variables in the input drawer.

## Regressions found and fixed during this phase

The new browser assertion initially expected mixed-case `Used on this view`, but the CSS
uppercases that heading in `innerText`. The fixture was made case-insensitive. No production
defect remained.

## Verification actually executed

From `audit/evidence/upgrade-phase8-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings; AD page
  37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB; `build/` ready with **17 files**,
  1092.3 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v19`.
- `npm test` — **155 tests, 155 pass, 0 fail, 0 skipped** in 125.98 s. Browser tests ran in real
  headless Chromium, including the new pivoting acceptance test.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v19";`.
- Generated object counts rechecked: 58 variables, 107 tools.
- Raw tunneling source SHA-256 identical to the Phase 8 pre-change snapshot.

## Policy check

- No command duplicated, deleted, relabelled or added; raw source unchanged.
- No step, page, status or stable ID changed; no `Lab Tested` or `Simulated` status introduced.
- No new hash route, storage key, persisted setting or runtime dependency.
- No backend, API or CDN. Tokens are collected for the existing local-only variable drawer.
- No offensive command is executed. All changes are parsing, rendering, navigation and helper
  logic over existing content.

## Known limitations (intentional for this phase)

- Two cleanup examples still contain the literal placeholder `kill 12345`. These are protected
  by the byte-for-byte tunneling regression test; changing command text would require a
  separate, explicitly approved source edit and regeneration. Treat the number as a placeholder,
  not a verified PID.
- Table-only pivoting sections are navigation anchors, not search documents or guide steps;
  minting new step IDs for them was outside scope.
- `Initiator` is now a global parser field, but currently only the tunneling source uses it;
  other pages are unaffected.
- `data/meta.json`, `data/tools.json` and `data/variables.json` were regenerated with unchanged
  item counts; their diffs are generated timestamps/metadata, not content changes.

## Review gate

Phase 8 is complete and verified. Await final review before any commit or push.
