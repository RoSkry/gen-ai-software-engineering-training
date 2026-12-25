---
name: bug-plan-format
description: The required structure of implementation-plan.md, and how the Bug Fixer must read and apply it. Used by the Bug Planner (to write) and the Bug Fixer (to execute).
---

# Skill: Implementation plan format

## Purpose
The plan must be precise enough that a fixer can apply it mechanically: exact file, exact current code, exact new code, and the test to run after each change. Nothing is left to interpretation.

## Rules for the planner
- One **change** per logical edit, numbered `C1`, `C2`… Each change belongs to one defect (`D1`, `D2`, `D3`).
- `Before` is copied **verbatim** from the current source: the full line or lines that will be replaced, unique in that file, with exact whitespace. Re-read the file to copy it; never copy from the research.
- `After` is the complete replacement code: final code, not a sketch. No `...`, no "same as before".
- Keep the public API stable: same routes, function names and exports, and response fields with the same JSON types (numbers stay numbers) unless the defect cannot be fixed otherwise; if so, say why.
- Change only `src/`. Never change tests, data or configuration. The existing `npm test` suite must still pass after every change.
- No new dependencies. Use Node.js built-ins only.
- Every fix addresses the root cause from the verified research, not just the reported example input.

## Required structure of `implementation-plan.md`
```markdown
# Implementation Plan: Bug <id>

## Summary
<one paragraph: defects addressed, number of changes, risk>

## Research Input
- Research Quality: <label from verified-research.md>
- Gate decision: proceed (A/B) | proceed after re-verification (C)

## Re-verification of Discrepancies
(Required only when the label is C; otherwise write "Not required (label A/B).")
| DISC | What I checked | Reference | Verdict (confirmed/corrected) | Effect on plan |
|---|---|---|---|---|

## Changes
### C1 (D1): <short title>
- File: `src/<file>.js`
- Location: function `<name>`, line <n> (current source)
- Reason: <root cause, linked to the verified claim #>
- Before:
  ```js
  <exact current code>
  ```
- After:
  ```js
  <exact new code>
  ```
- Test after this change: `npm test` (expected: all tests pass)

### C2 (D2): …

## Test Command
`npm test`. It must pass after each change and at the end.

## Manual Verification
<per defect: the curl command from bug-context.md and the expected response after the fix>

## Rollback
<how to revert, e.g. restore the listed files from git>

## References
<verified-research.md, bug-context.md, source files with lines>
```

## Rules for the fixer
1. Read the whole plan before editing anything.
2. Apply changes in order `C1`, `C2`…: replace exactly `Before` with exactly `After`. Do not improve, reformat or add anything else.
3. If `Before` cannot be found verbatim, do not guess: record the change as **FAILED: before-text not found** and stop.
4. Run the plan's test command after each change and record the result (pass/fail counts).
5. If tests fail after a change, record the failure output, mark Overall Status FAILED and stop. Do not try other fixes, and do not edit tests.
