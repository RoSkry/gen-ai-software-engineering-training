# Verified Research: Bug 001

## Verification Summary
- Overall: PASS
- Research Quality: A – Verified
- Claims checked: 34; verified: 34; minor: 0; discrepancies: 0
- Defects covered: D1 ✅, D2 ✅, D3 ✅

## Verified Claims
| # | Defect | Claim (short) | Reference | Result | Note |
|---|---|---|---|---|---|
| 1 | D1 | Entry point is `return sendJson(res, 200, listProducts(page, limit));` | `src/server.js:43` | ✅ | Verbatim match. |
| 2 | D1 | Root cause is `const items = products.slice(start, start + limit - 1);` | `src/catalog.js:16` | ✅ | Verbatim match. |
| 3 | D1 | `page` and `limit` are parsed with `toPositiveInt` (defaults 1 and 10) | `src/server.js:41-42` | ✅ | The maximums are 1000 and 50. They do not affect this bug. |
| 4 | D1 | `start = (page - 1) * limit` is correct | `src/catalog.js:15` | ✅ | Gives 0, 2, 4 for pages 1–3 with limit=2. |
| 5 | D1 | `slice`'s end index is exclusive, so each page returns `limit - 1` items | `src/catalog.js:16` | ✅ | Confirmed by reading the function at `src/catalog.js:14-18`. |
| 6 | D1 | Pages 1–3 return BK-101, BG-303 and LP-505. Indexes 1, 3 and 5 (PN-202, MG-404, ST-606) are never returned | `src/catalog.js:1-8`, `src/catalog.js:16` | ✅ | The array order matches. `slice(0,1)`, `slice(2,3)` and `slice(4,5)` give exactly the items in the report. |
| 7 | D1 | With no params, `slice(0, 9)` returns all 6 products, which hides the bug | `src/catalog.js:16`, `src/server.js:42` | ✅ | The array has 6 elements, fewer than 9. |
| 8 | D1 | `total` comes from `products.length` | `src/catalog.js:17` | ✅ | Verbatim. |
| 9 | D1 | `toPositiveInt` does not contribute to the bug | `src/server.js:14-19` | ✅ | It returns 1 and 2 unchanged. |
| 10 | D2 | Entry point is `return sendJson(res, 200, quoteOrder(body.items, body.coupon));` | `src/server.js:51` | ✅ | Verbatim. |
| 11 | D2 | Root cause is `subtotal += product.price * qty;` | `src/catalog.js:28` | ✅ | Verbatim. |
| 12 | D2 | `const discount = (subtotal * percent) / 100;` and the return line with `total: subtotal - discount` | `src/catalog.js:37-38` | ✅ | Both verbatim. |
| 13 | D2 | The route validates `items` and then calls `quoteOrder` | `src/server.js:46-51` | ✅ | |
| 14 | D2 | `sendJson` uses `JSON.stringify` with no formatting | `src/server.js:11` | ✅ | `res.end(JSON.stringify(body));` |
| 15 | D2 | Prices are stored as floats, e.g. `price: 2.1` | `src/catalog.js:2-7` | ✅ | `price: 2.1` is at line 7. |
| 16 | D2 | `2.1 * 3` gives `6.300000000000001`. With no coupon, discount is 0 and total equals subtotal | `src/catalog.js:28`, `src/catalog.js:31-38` | ✅ | Standard IEEE-754 result. It matches the report. |
| 17 | D2 | `percent` is set from the coupon (10 for SAVE10) | `src/catalog.js:34` | ✅ | `coupons` is defined at line 10. |
| 18 | D2 | The discount `5.997000000000001` and total `53.973` are never rounded | `src/catalog.js:37-38` | ✅ | No rounding exists anywhere in the function. |
| 19 | D2 | No other money calculation exists in `src/` | `src/` | ✅ | `src/` holds only `catalog.js`, `receipts.js` and `server.js`. |
| 20 | D3 | Entry point: `pathname.startsWith('/receipts/')`, the `id` slice and the `readReceipt` call | `src/server.js:54-56` | ✅ | All three snippets are verbatim. |
| 21 | D3 | Root cause is `const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));` | `src/receipts.js:8` | ✅ | Verbatim. |
| 22 | D3 | `new URL(...)` keeps `%2F` encoded in `pathname` | `src/server.js:33` | ✅ | WHATWG behaviour. The segment is not the literal `..`, so it is not normalized. |
| 23 | D3 | `id` is checked only for being non-empty | `src/server.js:55-56` | ✅ | |
| 24 | D3 | `readReceipt` decodes `%2F` to `/` | `src/receipts.js:7-8` | ✅ | |
| 25 | D3 | `RECEIPTS_DIR` is `<project>/data/receipts/` | `src/receipts.js:5` | ✅ | It resolves from `src/../data/receipts/`. |
| 26 | D3 | `path.join` normalizes `../../package.json` to `<project>/package.json`. There is no containment check and no ID format check | `src/receipts.js:7-15` | ✅ | `package.json` exists at the project root. |
| 27 | D3 | `readFile(file, 'utf8')` reads the file | `src/receipts.js:10` | ✅ | |
| 28 | D3 | The `catch` maps only `ENOENT` and `EISDIR` to `null` | `src/receipts.js:11-14` | ✅ | |
| 29 | D3 | The text is sent as `200 text/plain` | `src/server.js:58-59` | ✅ | |
| 30 | D3 | Any readable file can be reached through extra `..` segments, and absolute paths are not the vector | `src/receipts.js:8` | ✅ | The conclusion holds. |
| 31 | D3 | A malformed escape makes `decodeURIComponent` throw `URIError`, which the handler turns into a 500 | `src/receipts.js:8`, `src/server.js:72` | ✅ | A related side issue, not part of the reported symptom. |
| 32 | D3 | The error handler only special-cases `SyntaxError` and `QuoteError` | `src/server.js:70-72` | ✅ | |
| 33 | D3 | Only `r-1001.txt` and `r-1002.txt` exist in `data/receipts/` | `data/receipts/` | ✅ | Confirmed by a directory listing. |
| 34 | D3 | No other file-reading code exists in `src/` | `src/` | ✅ | |

## Discrepancies Found
None.

## Research Quality Assessment
- Level: A – Verified
- Reasoning: I checked all 34 claims against the current source. Every `file:line` reference points at the quoted code with no drift, and every snippet matches verbatim. Reading the whole function confirmed each explanation. Each report has a confirmed root cause:
  - D1 is caused by the off-by-one `slice` end at `src/catalog.js:16`.
  - D2 is caused by unrounded float money arithmetic at `src/catalog.js:28` and `src/catalog.js:37-38`.
  - D3 is caused by decoding the ID and joining it into a path with no containment check at `src/receipts.js:8`.

  This meets the "A" criteria: 100% ✅ and full coverage.
- Guidance for the Bug Planner:
  - You can use all root causes and locations as written.
  - D2: the research shows the problem is more than float error. A percentage of a 2-decimal amount can itself need rounding (5.997). The plan should define a rounding rule for `subtotal`, `discount` and `total` so that discount + total = subtotal.
  - D3: the main vector is the decoded `%2F` together with `path.join`. The research also found a secondary `URIError` → 500 path at `src/server.js:72`. It is outside the reported symptom, so treat it as optional scope.
  - The exact float strings in D2 were derived by reasoning, not by running the code. They match the report and standard IEEE-754 behaviour.

## References
- `context/bugs/001/bug-context.md` (lines 1-143)
- `context/bugs/001/research/codebase-research.md` (lines 1-65)
- `src/server.js` (lines 1-85)
- `src/catalog.js` (lines 1-39)
- `src/receipts.js` (lines 1-15)
- `src/` (directory listing)
- `data/receipts/` (directory listing)
- `package.json` (existence only)
