# Architecture Upgrade — Phase 1: Variable Engine

**Date:** 2026-11-29
**Baseline:** commit `7b8d169` (`main` at the start of work)
**Backup:** `backups/2026-11-29-architecture-upgrade/`
**Evidence:** `audit/evidence/upgrade-baseline.txt`, `audit/evidence/upgrade-phase1-verification.txt`

## Scope

Implemented the P1 variable engine only. No reference pages, command blocks, stable IDs,
statuses or generated guidance were changed. The 25-page / 398-step / 420-command dataset
is unchanged in content.

## Changes made

### `assets/engine.js`

Added pure, testable helpers:

- `valueKind(token, variables)` — reads generated `kind` metadata with safe token-name
  fallbacks (`*_IP`, `*_PORT`, `DOMAIN`, subnet/CIDR, host).
- `validateValue(kind, raw)` — IPv4, CIDR, port (1–65535), hostname/host and domain
  validation. Empty remains valid and means “not filled”. Sanitized values are returned
  to the caller instead of being applied invisibly.
- `detectRisks(text, values, aliasIndex)` — reports risky substituted values only
  (whitespace, quotes, backslash, backtick, `$`, `%VAR%`, shell metacharacters, newlines,
  leading dash). Literal template text is never flagged.
- `quoteForShell(value, lang)` — context-aware quoting for `bash`, `powershell` and `cmd`.
- `renderCommand(template, values, { lang, aliasIndex, escape })` — verbatim by default,
  opt-in quoted preview, unresolved-token reporting, warnings for every applied change.

### `tools/parse.mjs`

Added an additive `VAR_KINDS` map emitted as `kind` in `data/variables.json`. No command or
step text was altered.

### `assets/app.js`

- Replaced the old IP/domain-only validator with the shared engine validator; pinned and
  drawer fields now validate IP, CIDR, port, hostname, host and domain inputs.
- Any character cleanup is announced on screen as `Normalized to "…"` (amber warning).
  Invalid values are kept visible in the field but are not substituted.
- Added a **Preview** button beside **Copy** on every command block. The panel shows:
  verbatim rendered text by default, an opt-in **Safe quoting** checkbox, per-token risk
  notices, per-change warnings, unresolved-token notices, and a **Copy this preview**
  action. The existing **Copy** path remains byte-for-byte verbatim.
- Open previews re-render when variable values change.

### `assets/app.css`

Added compact styling for the preview panel, risk/warning/missing messages and the
normalization warning. No theme redesign.

### `sw.js`

Bumped `VERSION` from `oscp-cheat-v11` to `oscp-cheat-v12` because `assets/app.css`,
`assets/app.js`, `assets/engine.js` and `data/variables.json` changed.

### Tests

- `tests/engine.test.mjs`: 10 new unit tests cover metadata/fallback kinds, valid and
  malformed IPv4/CIDR/port/hostname/domain values, quote/space/special-character detection,
  Bash/PowerShell/CMD quoting, verbatim default rendering, opt-in escape rendering, and
  empty/malformed values.
- `tests/browser.test.mjs`: 2 new Chromium tests cover the preview panel end to end
  (risk detection, opt-in quoting, clipboard) and visible input normalization.

## Regressions found and fixed during this phase

1. Two new unit tests referenced an undefined `aliasIndex` fixture — corrected to the
   existing `aliases` index.
2. One Bash expectation omitted the closing quote for a value that itself ends in a quote —
   corrected to the engine's byte-accurate output.
3. The clear step in the normalization browser test used triple-click, which selected only
   one IP octet — changed to Ctrl+A.
4. Sanitization was visible in the input but not announced — added an explicit amber
   `Normalized to "…"` message so no value is changed silently.

No production defect remained from these findings.

## Verification actually executed

From `audit/evidence/upgrade-phase1-verification.txt`:

- `npm run build` — pages 25, steps 398, commands 420, variables 58, warnings 3;
  AD page 37 steps / 43 commands / 17 tools / 9 categories / 71.7 KiB;
  `build/` ready with 12 files, 1002.4 KiB.
- `npm run validate` — same counts; statuses
  `{"Syntax Checked":257,"Documented":130,"Environment Dependent":11}`; `OK`.
- `npm run check:cache` — changed `data/variables.json`, `assets/app.css`, `assets/app.js`,
  `assets/engine.js`; `VERSION oscp-cheat-v11 → oscp-cheat-v12`.
- `npm test` — **91 tests, 91 pass, 0 fail, 0 skipped** in 32.26 s. Browser tests ran in
  real headless Chromium, including `command preview shows rendered text, risks and
  opt-in safe quoting` and `validated inputs announce normalization instead of changing
  values silently`.
- Built `build/sw.js` confirmed at line 4: `const VERSION = "oscp-cheat-v12";`.
- Built bundle contains exactly the expected 12 shell/data/icon files.

## Policy check

- No command duplicated, deleted or relabelled.
- No step ID, page ID or page count changed.
- No `Lab Tested` or `Simulated` status introduced.
- No sensitive value persisted or logged; preview and risks read in-memory values only.
- No offensive command executed by the application; tests only render/copy text.
- Verbatim substitution remains the default; safe quoting is preview-only and opt-in.

## Known limitations (intentional for this phase)

- CMD quoting is best-effort: the preview warns that `& | < > ^` cannot be universally
  escaped in CMD and must be checked manually.
- Safe quoting applies to substituted values only; literal template quoting is preserved
  exactly as authored.
- Validation sanitizes IP/CIDR/port/domain inputs. The change is announced in the UI; it is
  not applied silently.
- An invalid validated value is displayed but not substituted, so it behaves as missing.
- Machine workspace, advanced search facets, command management, guided flows, evidence
  records and UX shortcuts remain for later phases.

## Review gate

Phase 1 is complete and verified. Await approval before Phase 2 (advanced search).
