# Test Report: Bug 001

## Summary
There is 1 generated test file, `tests/generated/fix001.test.js`, with 20 tests. All 20 pass with `node --test "tests/generated/**/*.test.js"`. The full suite has 34 tests (14 baseline and 20 generated), and all pass with `npm test`. I made no edits to `src/` or the baseline tests. I have not seen these tests fail on the pre-fix code. The orchestrator's regression proof will check that.

## Tests Generated
| File | Test name | Defect | What it checks |
|---|---|---|---|
| tests/generated/fix001.test.js | [D1] page 1 with limit 2 returns exactly 2 items | D1 | Page 1 returns BK-101 and PN-202 (the old slice returned 1). |
| tests/generated/fix001.test.js | [D1] page 2 and 3 with limit 2 return 2 items each, no skipped products | D1 | Pages 2 and 3 return the expected SKUs. |
| tests/generated/fix001.test.js | [D1] limit 1 returns one item | D1 | Boundary: limit 1 returns 1 item (the old slice returned 0). |
| tests/generated/fix001.test.js | [D1] default arguments return all 6 products with limit 10 | D1 | Default paging is unchanged. |
| tests/generated/fix001.test.js | [D1] page beyond the end returns an empty list | D1 | A page past the end returns an empty list. |
| tests/generated/fix001.test.js | [D1] GET /products?page=1&limit=2 returns 2 items over HTTP | D1 | HTTP symptom from the report. |
| tests/generated/fix001.test.js | [D2] 3 x Sticker Set has an exact subtotal of 6.3 | D2 | Float error removed (the old code gave 6.300000000000001). |
| tests/generated/fix001.test.js | [D2] SAVE10 discount is rounded to the cent | D2 | 59.97 with SAVE10 gives discount 6 and total 53.97. |
| tests/generated/fix001.test.js | [D2] WELCOME5 discount is rounded to the cent | D2 | 19.99 with WELCOME5 gives discount 1 and total 18.99 (half-cent rounding). |
| tests/generated/fix001.test.js | [D2] unknown sku, bad quantity and unknown coupon throw QuoteError | D2 | Guard paths still throw `QuoteError`, including the `toString` coupon. |
| tests/generated/fix001.test.js | [D2] quantity boundaries 1 and 100 are accepted | D2 | Quantity boundaries 1 and 100 are accepted. |
| tests/generated/fix001.test.js | [D2] POST /orders/quote returns exact amounts over HTTP | D2 | HTTP symptom: subtotal and total are 6.3. |
| tests/generated/fix001.test.js | [D3] readReceipt rejects ../ traversal to package.json | D3 | `../../package.json` returns null. |
| tests/generated/fix001.test.js | [D3] readReceipt rejects traversal to source files and backslash variants | D3 | Source-file, backslash and percent-encoded traversal ids return null. |
| tests/generated/fix001.test.js | [D3] readReceipt rejects ids outside the allowlist pattern | D3 | NUL byte, empty digits, too many digits, wrong case and empty string return null. |
| tests/generated/fix001.test.js | [D3] readReceipt rejects non-string ids | D3 | `undefined`, `null` and a number return null. |
| tests/generated/fix001.test.js | [D3] readReceipt returns null for a valid but missing receipt | D3 | `ENOENT` path returns null. |
| tests/generated/fix001.test.js | [D3] readReceipt still returns a stored receipt | D3 | A valid id still reads `r-1001.txt`. |
| tests/generated/fix001.test.js | [D3] GET /receipts/..%2F..%2Fpackage.json returns 404 JSON | D3 | HTTP symptom: 404 with `{"error":"receipt not found"}` and no file content. |
| tests/generated/fix001.test.js | [D3] GET /receipts with malformed percent-encoding does not return 500 | D3 | Malformed `%E0%A4%A` returns 404, not 500. |

## Test Results
Command: `node --test "tests/generated/**/*.test.js"`
```
ℹ tests 20
ℹ pass 20
ℹ fail 0
ℹ duration_ms 138.4317
```
Command: `npm test`
```
ℹ tests 34
ℹ pass 34
ℹ fail 0
```
Overall: PASSED

## FIRST Compliance
| Principle | Status (✅/❌) | Evidence |
|---|---|---|
| Fast | ✅ | Measured: the slowest test took 28.25 ms (the HTTP `[D1]` test in the `npm test` run), under the 100 ms limit. The generated run took 138 ms in total. There are no sleeps. |
| Independent | ✅ | There is no shared mutable state. Each HTTP test starts its own server on port 0 and closes it in `finally`. Tests don't depend on each other. |
| Repeatable | ✅ | There is no dependence on time, randomness, environment variables or a fixed port. Tests write no files. They read only the committed `data/receipts/r-1001.txt`. |
| Self-validating | ✅ | Every test uses `assert.*` with exact checks (`deepEqual`, `equal`, `throws(..., QuoteError)`, and 404 status plus body). There is no `console.log` verification. |
| Timely | ✅ | Tests cover only `listProducts`, `quoteOrder` and `readReceipt`. Each of D1, D2 and D3 has `[Dn]`-tagged regression tests that reproduce the reported inputs, plus boundary and guard-path tests. |

## Coverage of Changed Code
| Changed location (from fix-summary) | Covered by |
|---|---|
| C1 (D1): `src/catalog.js:16`, `listProducts` slice end | The six `[D1]` tests. |
| C2 (D2): `src/catalog.js:20-45`, `quoteOrder` cents arithmetic and rounded discount | The six `[D2]` tests. |
| C3 (D3): `src/receipts.js:7`, the `RECEIPT_ID_PATTERN` allowlist | The `[D3]` allowlist, non-string and traversal tests, and the two HTTP tests. |
| C3 (D3): `src/receipts.js:9-12`, the type guard and the `path.dirname` containment check | The same `[D3]` tests. The pattern check rejects traversal ids first, so the containment check is defense in depth that these tests can't reach on their own. |
| C3 (D3): `src/receipts.js:16`, the `ENOENT`/`EISDIR` catch | `[D3] readReceipt returns null for a valid but missing receipt` covers `ENOENT`. `EISDIR` is not covered, because the allowlist makes it unreachable. |

## References
- `context/bugs/001/fix-summary.md`
- `src/catalog.js`, `src/receipts.js`
- `tests/generated/fix001.test.js`

## Regression Proof (orchestrator)

_Auto-generated by scripts/pipeline.mjs after this report was written._

Generated tests were run against `before-pipeline` (a temporary git worktree) and against the fixed working tree.

| Defect | Tagged tests | Failed before fix | Passed after fix | Verdict |
|---|---|---|---|---|
| D1 | 6 | 4 | 6 | PASS |
| D2 | 6 | 4 | 6 | PASS |
| D3 | 8 | 5 | 8 | PASS |

**Regression proof: PASSED**
