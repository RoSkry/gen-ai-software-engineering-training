---
name: unit-tests-FIRST
description: The FIRST principles for unit tests (Fast, Independent, Repeatable, Self-validating, Timely), with concrete checks for node:test, plus the regression-tag and report rules of this project. Used by the Unit Test Generator.
---

# Skill: Unit tests that follow FIRST

## Project conventions
- Framework: `node:test` + `node:assert/strict`, ESM imports.
- Run the generated tests with `node --test "tests/generated/**/*.test.js"` (quoted glob; a bare directory such as `node --test tests/generated/` fails on Node 24), and the whole suite with `npm test`. Run each command alone from the project root, with no `cd` or `&&`.
- Tests must actually be run. A report without real results from a run is a failed report.
- Generated tests go **only** in `tests/generated/`, in files named `<area>.test.js`. Never edit `tests/*.test.js` (the baseline suite) or anything in `src/`.
- Import the code under test with relative paths from the test file, e.g. `../../src/<module>.js`.
- HTTP behaviour: start the exported server in-process on port `0` (an ephemeral port), call it with `fetch`, and close it in `finally`.

## F – Fast
**Definition:** a unit test finishes in milliseconds, so the whole suite can run after every change.
**Checks:**
- [ ] Each test takes < 100 ms (see `duration_ms` in the test output).
- [ ] No `setTimeout` or sleep, and no polling loops.
- [ ] No network beyond `127.0.0.1` on port 0, and no external services.

## I – Independent
**Definition:** each test sets up what it needs and leaves nothing behind; tests pass in any order and on their own.
**Checks:**
- [ ] No module-level mutable state shared between tests.
- [ ] Each HTTP test starts its own server and closes it in `finally`.
- [ ] No test depends on another test's result or side effects; running one file or one test alone passes.

## R – Repeatable
**Definition:** the same result every time, on any machine.
**Checks:**
- [ ] No dependence on the current time, randomness, locale, time zone or environment variables.
- [ ] No files written; only committed fixtures are read.
- [ ] No hard-coded port; works on Windows and Linux (use `node:path` or URL-relative imports, not OS-specific paths).

## S – Self-validating
**Definition:** the test decides pass or fail by itself, without anyone reading output.
**Checks:**
- [ ] Every test has at least one `assert.*` call on the observable result (return value, status code, body).
- [ ] No `console.log` used as verification. No snapshot that is never compared.
- [ ] Assertions are exact where it matters (`assert.equal`, `assert.deepEqual`); negative cases assert the specific status code or error type.

## T – Timely
**Definition:** tests are written together with the change they protect, and they target exactly that change.
**Checks:**
- [ ] Tests cover only code that changed in this fix (the functions and branches listed in `fix-summary.md`), not unrelated code.
- [ ] **Regression tag:** every fixed defect has at least one test whose name starts with its defect tag, e.g. `test('[D1] …')`. That test reproduces the reported symptom: it would **fail on the code before the fix** and passes after it.
- [ ] Edge cases of the changed code (boundaries, invalid input, the guard paths) are covered, also tagged with their defect.

## How the orchestrator uses the tags
After you finish, the orchestrator runs `tests/generated/` against the code **before** the fix (a separate git worktree) and against the fixed code. For each defect it requires at least one `[Dn]` test that fails before the fix, and every `[Dn]` test passing after it. A defect without a tagged test fails the pipeline. Tag only tests that are about that defect.

## Required sections of `test-report.md`
```markdown
# Test Report: Bug <id>

## Summary
<how many test files and tests, pass/fail, command used>

## Tests Generated
| File | Test name | Defect | What it checks |
|---|---|---|---|

## Test Results
Copy the summary lines from your **last** runs, exactly as the runner printed them:

Command: `node --test "tests/generated/**/*.test.js"`
```
ℹ tests <n>
ℹ pass <n>
ℹ fail <n>
ℹ duration_ms <n>
```
Command: `npm test`
```
ℹ tests <n>
ℹ pass <n>
ℹ fail <n>
```
Overall: PASSED | FAILED

(The orchestrator compares these counts with its own run: `tests` must equal the number of generated tests, or the full-suite total, and `fail` must be 0.)

## FIRST Compliance
| Principle | Status (✅/❌) | Evidence |
|---|---|---|
| Fast | | measured: slowest test <n> ms (from the run output) |
| Independent | | |
| Repeatable | | |
| Self-validating | | |
| Timely | | |

## Coverage of Changed Code
| Changed location (from fix-summary) | Covered by |
|---|---|

## References
- fix-summary.md, the changed source files, the generated test files
```
