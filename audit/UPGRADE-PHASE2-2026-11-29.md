# Architecture Upgrade — Phase 2: Advanced Search

**Date:** 2026-11-29
**Predecessor:** `audit/UPGRADE-PHASE1-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase2-pre/`
**Evidence:** `audit/evidence/upgrade-phase2-verification.txt`

## Scope

Implemented P2 advanced search only. No command, step, page, status or stable ID was changed.
The dataset remains 25 pages / 398 steps / 420 commands / 58 variables with 3 pre-existing
extraction warnings.

## Regressions in the existing search path

Before changes, `searchAll()` rebuilt a lowercase haystack on every keystroke, supported
only multi-word substring matching, had no facets or ranking, and ignored quoted phrases.
The old API is preserved as a compatibility wrapper; the app now builds one index at boot.

## Changes made

### New `assets/search.js`

Pure, DOM-free module providing:

- `parseSearchQuery()` — free terms, quoted exact phrases, `cmd:"…"` exact-command
  substrings, and repeatable/comma-separated facets:
  `tool:`, `proto:`, `os:`, `phase:`, `tech:`, `priority:`, `status:`.
- `canonicalizeFacetValue()` / `canonicalKey()` — aliases such as `kali`, `win`,
  `privesc`, `pivot`, `protocol`, `technique` map to index labels.
- `buildSearchIndex(pages, tools)` — one precomputed index for all 398 steps: lowercased
  command codes, extended decision fields, tool/protocol/OS/phase/technique sets, a
  vocabulary for safe history sanitisation, and a known-template set.
- `searchWithIndex(index, query, { limit })` — facets are AND, repeated values in one
  facet are OR; ranking prioritises exact command matches, then command/title phrases,
  then title/command term coverage, Core priority and explicit facets. Stable page order
  breaks ties. Default cap is 300 results while `total` stays accurate.

### `assets/engine.js`

`searchAll(pages, query)` now delegates to the new index/matcher and keeps its original
return shape. New helpers are re-exported so older callers can migrate gradually.

### `assets/app.js`

- Boots `data/tools.json` and builds the search index once.
- Search results view now shows ranked hits, reason chips, direct step navigation,
  count/total and an advanced filter bar (Tool, Protocol, OS, Phase, Technique,
  Priority, Status). Selecting a filter rewrites the single query string, so URLs,
  history and the input box stay consistent.
- Empty focused search shows **Recent searches** and **Frequent commands** suggestions.
  Frequent commands are keyed by dataset command templates, never rendered values.
- Recent/frequent metadata is stored under `oscp.search` only when the existing
  “Remember non-secret values” opt-in is enabled. Turning it off clears the in-memory
  history and removes the stored key.
- `sanitizeQueryForStorage()` keeps only dataset-known words, facet values and command
  templates. Anything else becomes `[redacted]` and is dropped; a pasted password or
  hash is therefore never written to `localStorage`.
- Fixed a direct-navigation double render that consumed the pending step highlight.

### `index.html` and `assets/app.css`

Search input gained `aria-controls`/`aria-expanded` and a suggestion panel. Added compact
styling for the filter grid, suggestions, reason chips and navigation affordance. No theme
redesign.

### Bundling and offline

- `tools/bundle.mjs` now requires `assets/search.js`.
- `tools/check-cache-version.mjs` tracks it as a precached file.
- `sw.js` caches `./assets/search.js` and bumps `VERSION`
  `oscp-cheat-v11 → oscp-cheat-v13`.

## Tests added

- `tests/search.test.mjs` (9 tests): query parsing, alias normalisation, exact-command
  ranking, quoted-phrase strictness, each facet, OR-within/AND-between facets, result
  cap with accurate total, 2,500-step index reused for 10 searches, and `searchAll`
  compatibility.
- `tests/browser.test.mjs` (3 tests): facet selects rewrite the query and preserve hits;
  exact command search navigates to `smb-01` with the highlight intact; recent/frequent
  suggestions work and a password-like quoted query is absent from both the UI and
  `oscp.search`.

## Regressions found and fixed during this phase

1. A test fixture had a bracket typo (`}]),` instead of `})),`). Corrected.
2. `canonicalKey()` did not map identity keys (`tool`, `proto`, …), so all facets returned
   no results. Fixed by accepting canonical keys directly.
3. The bare facet regex stopped at commas, so `tool:nmap,netexec` only parsed `nmap`.
   Fixed by capturing to whitespace and splitting values in `splitList()`.
4. Direct step navigation rendered twice (once from `go()`, once from the extra call),
   which rebuilt the DOM and removed the flash highlight. Removed the extra render.
5. A browser assertion compared CSS-uppercased headings to title case. Made it
   case-insensitive.

No production defect remained from these findings.

## Verification actually executed

From `audit/evidence/upgrade-phase2-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with **13 files**, 1026.6 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v13`.
- `npm test` — **103 tests, 103 pass, 0 fail, 0 skipped** in 37.30 s. Browser tests ran in
  real headless Chromium, including all three new search acceptance tests.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v13";`.
- Built bundle contains the expected 13 files including `build/assets/search.js`.

## Policy check

- No command duplicated, deleted or relabelled; no status or stable ID changed.
- No `Lab Tested` or `Simulated` status introduced.
- No secrets persisted: history keeps only dataset-known values; rendered commands are
  never stored; opt-out clears history.
- No offensive command executed by the application; tests only render/copy text.
- Verbatim command substitution and the Phase 1 preview remain unchanged.

## Known limitations (intentional for this phase)

- OS and phase labels are derived from `runOn`, tags, tool metadata and page slugs; they
  are search facets, not a new authority on execution context.
- Technique facets come from existing tags and tool categories.
- `cmd:` is a case-insensitive substring match, not a shell-aware parser.
- Results are capped at 300 for responsiveness; the full `total` is shown.
- Suggestion lists are capped at 8 recent queries and 5 frequent commands; keyboard
  navigation inside the suggestion panel is deferred to Phase 8 UX work.
- Command management (favorites, notes, custom commands) remains Phase 3.

## Review gate

Phase 2 is complete and verified. Await approval before Phase 3 (command management).
