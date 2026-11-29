# Architecture Upgrade — Phase 3: Command Management

**Date:** 2026-11-29
**Predecessor:** `audit/UPGRADE-PHASE2-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase3-pre/`
**Evidence:** `audit/evidence/upgrade-phase3-verification.txt`

## Scope

Implemented P3 command management only: favorites, recent steps, custom commands,
personal notes and copy history behind a single **Quick access** panel. No command,
step, page, status or stable ID was changed. Dataset remains 25 pages / 398 steps /
420 commands / 58 variables with the same 3 pre-existing extraction warnings and the
same status distribution (257 / 130 / 11).

## Regressions in the existing management path

Before this phase the only persisted user state was pinned variable values, custom
variable definitions (`oscp.custom`) and the Phase 2 search metadata (`oscp.search`).
There was no way to favorite a step, keep a personal note, save a custom command or
review what had been copied. The variable drawer was already the opt-in gate for
non-secret persistence, so the new data reuses that gate rather than adding a second
permission surface.

## Changes made

### New `assets/manage.js` (pure, DOM-free)

- `sanitizeSensitiveText()` — removes any in-memory sensitive variable value and
  redacts common shapes (JWTs, 32+ char hex hashes, `password|token|cookie|hash=…`
  assignments). Bounded at 4,000 characters so a pasted blob cannot bloat storage.
- `normaliseCustomCommand()` — validates and bounds title (80), code (2,000) and
  shell (`bash|powershell|cmd|text`); rejects empty input; returns `null` rather than
  storing a half-written command.
- `normaliseManage()` — rebuilds persisted state on load: drops stale step/custom IDs,
  deduplicates and caps favorites (100), recent steps (10), custom commands (50),
  notes (2,000 chars each) and history (25), and re-sanitises every text field.
- `pushLimited()` / `makeCustomId()` — bounded, deduplicated helpers.

### `assets/app.js`

- New state: `favorites`, `recentSteps`, `customCommands`, `notes`, `history`, plus
  quick-panel UI state.
- `codeBlock()` now passes the owning step ID and shell into `copyText()`. Every copy
  records the template (never the rendered secret-bearing command) in a bounded history
  and marks the step as recently used.
- Each step header gained a ☆/★ favorite button and a ✎ note button. Both reflect
  current state and are synchronised after any state change without a full re-render.
- New **Quick access** panel with five tabs: Favorites, Recent, Custom, Notes, History.
  It supports opening a step directly, toggling favorites, adding/copying/deleting
  custom commands, editing/deleting notes, re-copying history entries and clearing
  recent steps or history.
- Persistence uses a new `oscp.manage` key and **only** when the existing
  “Remember non-secret values on this device” checkbox is on. Turning it off removes
  the key, clears in-memory state and resets step controls. A favorite toggled before
  opt-in is not written to storage.
- Escape closes the quick panel; the topbar **Quick** button toggles it and is mutually
  exclusive with the Inputs drawer.

### `index.html` / `assets/app.css`

Added the quick-panel dialog, scrim and topbar button. Added compact styling for tabs,
items, forms and step action buttons. No theme redesign and no change to existing
button styles.

### Bundling and offline

- `tools/bundle.mjs` requires `assets/manage.js`; `tools/check-cache-version.mjs`
  tracks it as precached.
- `sw.js` version `oscp-cheat-v13 → oscp-cheat-v14`, adds `./assets/manage.js`.
- Also fixed a Phase 2 gap found during this phase: `data/tools.json` was fetched at
  boot and tracked by `check:cache` but was missing from `SHELL`, so a first visit that
  started offline could not build the search index. It is now precached.

## Tests added

- `tests/manage.test.mjs` (9 tests): in-memory value redaction, JWT/hash/assignment
  shapes, bounded input, custom-command validation and shell fallback, deduplicated
  capped lists, stale-ID removal, note/history sanitisation, malformed roots and
  bounds, and custom-ID references.
- `tests/browser.test.mjs` (3 tests): favorites and notes persist only with opt-in and
  secrets are redacted in both UI and storage; custom commands are sanitised, added,
  copied and appear in history; turning opt-in off clears `oscp.manage` and resets the
  step favorite control.

## Regressions found and fixed during this phase

1. The redaction replacement appended a second `=` (`password==[redacted]`). Fixed.
2. A unit fixture used long runs of hex letters (`A…`, `b…`), which the hash-shape rule
   correctly redacted; the fixture now uses non-hex fillers. No production change.
3. Phase 2 omitted `data/tools.json` from the service worker `SHELL` despite fetching
   it at boot. Added, with the version bump above.

No production defect remained from these findings.

## Verification actually executed

From `audit/evidence/upgrade-phase3-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with **14 files**, 1047.1 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v14`.
- `npm test` — **115 tests, 115 pass, 0 fail, 0 skipped** in 45.60 s. Browser tests ran
  in real headless Chromium, including all three new quick-access acceptance tests.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v14";`; inspected the full
  `SHELL` array and confirmed both `assets/manage.js` and `data/tools.json` are listed.
- Built bundle contains the expected 14 files including `build/assets/manage.js`.

## Policy check

- No command duplicated, deleted or relabelled; no status or stable ID changed.
- No `Lab Tested` or `Simulated` status introduced.
- No rendered command, pinned value or secret is written to `oscp.manage`. History
  stores templates only; free text is redacted before saving.
- No backend, API, CDN or new runtime dependency. Still static and offline-first.
- All management actions are local UI actions; nothing executes an offensive command.

## Known limitations (intentional for this phase)

- Quick access is metadata-only; it does not store rendered command output or evidence.
- Recent steps are recorded on explicit interactions (copy, note open, direct
  navigation), not on every scroll or filter change.
- Custom commands are templates with `<TOKEN>` placeholders, not a replacement for
  pinned input validation.
- `sanitizeSensitiveText()` is shape-based; it cannot recognise an arbitrary secret
  that is neither a known in-memory value nor a common shape. Users should not paste
  live secrets into notes.
- Keyboard navigation across quick-panel tabs and full machine-workspace evidence
  tracking remain later phases.

## Review gate

Phase 3 is complete and verified. Await approval before Phase 4 (machine workspace).
