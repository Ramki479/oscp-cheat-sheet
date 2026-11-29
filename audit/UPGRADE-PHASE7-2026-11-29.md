# Architecture Upgrade — Phase 7: UX Refinements

**Date:** 2026-11-29 (verification completed 2026-11-30)
**Predecessor:** `audit/UPGRADE-PHASE6-2026-11-29.md`
**Pre-change snapshot:** `backups/2026-11-29-architecture-upgrade/phase7-pre/`
**Evidence:** `audit/evidence/upgrade-phase7-verification.txt`

## Scope

Implemented P7 UX refinements only. No command, step, page, status or stable ID
changed. Dataset remains 25 pages / 398 steps / 420 commands / 58 variables with the
same 3 pre-existing extraction warnings and the same status distribution
(257 / 130 / 11).

## Regressions in the existing interaction path

Inspection found four concrete gaps:

1. Search recents and frequent commands were rendered as buttons but could only be
   reached with a mouse; Enter in the search box always ran the typed text.
2. Quick access and the Inputs drawer focused their close button on open but did not
   return focus to the opener, and Tab could move into the page behind a modal.
3. The service shortcut row scrolled away on long pages, forcing a trip back to the top
   to switch services.
4. Keyboard affordances existed (`/`, Escape, guide arrows) but were undiscoverable.

## Changes made

### `assets/app.js`

- Search suggestions now support ArrowDown/ArrowUp selection and Enter activation;
  `state.suggestIndex` tracks the highlighted item and is cleared when suggestions hide.
- Quick access and Inputs now remember their opener, restore focus on close and trap
  Tab inside the active panel. If the opener was re-rendered away, focus falls back to
  the panel's topbar button.
- Added a global shortcut layer, active only when focus is not in a field and no
  modifier is held:
  - `/` focus search
  - `?` open the new keyboard-shortcuts dialog
  - `Escape` close shortcuts, panel or guide, or clear search
  - `←` / `→` move through guided steps
  - `M` machines, `Q` quick access, `I` input variables
- Escape handling now closes the shortcuts dialog first and does not fall through to
  other actions.
- No new storage key, hash route, persisted setting or data mutation.

### `index.html`

Added a native `<dialog>` for keyboard shortcuts with a labelled heading, close button
and a compact definition list of the available keys. It is marked up with no external
dependency.

### `assets/app.css`

- Service bar is sticky below the dynamic topbar with a translucent blur; section and
  step scroll margins now account for both bars so navigation chips still land correctly.
- Styled the shortcuts dialog, `kbd` keys and the active search suggestion.
- Expanded reduced-motion coverage and added coarse-pointer minimum touch targets.
- Added a print stylesheet that hides interactive chrome and keeps steps/code readable.

### Bundling and offline

- `sw.js` version `oscp-cheat-v17 → oscp-cheat-v18`; no new asset was added, so the
  existing precache list remains complete.
- Built bundle and shortcuts markup inspected successfully.

## Tests added

`tests/browser.test.mjs` gained four acceptance tests:

- `?` opens the shortcuts dialog, Escape closes it, and `M` / `I` open the expected panels.
- Closing Quick access with Escape returns focus to the step button that opened it.
- A remembered search suggestion can be selected with ArrowDown and activated with Enter.
- The service bar reports `position: sticky` and stays within the header boundary after
  scrolling to the bottom of a long page.

## Regressions found and fixed during this phase

1. The pre-existing layout test asserted `position: static` for the service bar, which
   conflicted with the intentional sticky refinement. The fixture now asserts `sticky`.
2. During the first full run, that failed assertion exited before `layoutPage.close()`,
   leaving an extra Chromium page open; the following shared-page test then hit a CDP
   protocol timeout. After updating the fixture, the full browser suite passed 40/40.
   No production defect remained.

## Verification actually executed

From `audit/evidence/upgrade-phase7-verification.txt`:

- `npm run build` — 25 pages, 398 steps, 420 commands, 58 variables, 3 warnings;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with **17 files**, 1091.3 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed precached files detected; `VERSION v11 → v18`.
- `npm test` — **151 tests, 151 pass, 0 fail, 0 skipped** in 123.51 s. Browser tests ran
  in real headless Chromium, including all four new UX acceptance tests.
- Built `build/sw.js` line 4: `const VERSION = "oscp-cheat-v18";`; the built index
  contains the `shortcutsDialog` markup.
- Built bundle contains the expected 17 files; no new source asset was introduced.

## Policy check

- No command duplicated, deleted or relabelled; no status or stable ID changed.
- No `Lab Tested` or `Simulated` status introduced.
- No new persistence key, secret handling path or hash route. Shortcut state, focus
  state and suggestion index are in-memory only.
- No backend, API, CDN or runtime dependency. The shortcuts dialog is native HTML.
- No offensive command is executed; keyboard shortcuts only open views or focus fields.

## Known limitations (intentional for this phase)

- Single-key shortcuts pause while typing but may still fire when a button has focus;
  this is deliberate for fast keyboard use and modifiers are ignored.
- Search suggestion navigation applies to remembered recents/frequent commands, not to
  live query results; live results remain mouse/keyboard-Tab navigable.
- The sticky service bar adds about 46px of fixed height; scroll margins were adjusted,
  but deeply nested older bookmarks may still need a small manual scroll.
- Print output hides service/grouping controls and step action buttons by design.
- Focus trapping uses Tab wrapping rather than a full inert-background implementation;
  the scrims still block pointer interaction.

## Review gate

Phase 7 is complete and verified. Await approval before Phase 8 (pivoting refinements).
