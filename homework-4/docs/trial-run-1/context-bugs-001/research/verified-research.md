# Verified Research: Bug 001

## Verification Summary
- Overall: PASS
- Research Quality: A – Verified
- Claims checked: 24; verified: 24; minor: 0; discrepancies: 0
- Defects covered: D1 ✅, D2 ✅, D3 ✅

## Verified Claims
| # | Defect | Claim (short) | Reference | Result | Note |
|---|---|---|---|---|---|
| 1 | D1 | Entry point `return sendJson(res, 200, listProducts(page, limit));` | `src/server.js:43` | ✅ | Matches the source exactly. |
| 2 | D1 | Root cause `const items = products.slice(start, start + limit - 1);`. The slice end is exclusive, so one item per page is dropped. | `src/catalog.js:16` | ✅ | Matches the source exactly. I read the whole `listProducts` function (lines 14-18) and the explanation holds. |
| 3 | D1 | `page` and `limit` are parsed with `toPositiveInt` | `src/server.js:41-42` | ✅ | Defaults are 1 and 10. Caps are 1000 and 50 (`toPositiveInt` at `src/server.js:14-19`). |
| 4 | D1 | `start = (page - 1) * limit` is correct, so pages do not overlap | `src/catalog.js:15` | ✅ | Matches the source exactly. |
| 5 | D1 | Pages 1, 2 and 3 return `slice(0,1)`, `slice(2,3)` and `slice(4,5)`, which are BK-101, BG-303 and LP-505. Indexes 1, 3 and 5 (PN-202, MG-404, ST-606) are never shown. | `src/catalog.js:1-8,16` | ✅ | The array order in lines 2-7 confirms the indexes. The result matches all three responses in the report. |
| 6 | D1 | Without parameters the limit is 10, so `slice(0, 9)` returns all 6 products | `src/server.js:42`, `src/catalog.js:16` | ✅ | The default 10 is at `src/server.js:42`. |
| 7 | D1 | `total` is computed from the full array and is correct | `src/catalog.js:17` | ✅ | `total: products.length` |
| 8 | D2 | Entry point `return sendJson(res, 200, quoteOrder(body.items, body.coupon));` | `src/server.js:51` | ✅ | Matches the source exactly. |
| 9 | D2 | Root cause `subtotal += product.price * qty;` (float arithmetic, no rounding) | `src/catalog.js:28` | ✅ | Matches the source exactly. I read the whole `quoteOrder` function (lines 20-39). |
| 10 | D2 | Root cause `return { subtotal, discount, total: subtotal - discount, currency: 'USD' };` | `src/catalog.js:38` | ✅ | Matches the source exactly. |
| 11 | D2 | Discount `const discount = (subtotal * percent) / 100;` is not rounded | `src/catalog.js:37` | ✅ | Matches the source exactly. |
| 12 | D2 | ST-606 is stored as a float price `{ sku: 'ST-606', name: 'Sticker Set', price: 2.1 },` | `src/catalog.js:7` | ✅ | Matches the source exactly. |
| 13 | D2 | Without a coupon, `percent` stays 0, so the discount is 0 | `src/catalog.js:31-35` | ✅ | `percent` changes only when `couponCode !== undefined`. |
| 14 | D2 | Neither `quoteOrder` nor `sendJson` rounds. Values are serialized with `JSON.stringify` | `src/server.js:9-12` | ✅ | `res.end(JSON.stringify(body));` |
| 15 | D2 | Prices are stored as float dollars, not integer cents | `src/catalog.js:2-7` | ✅ | |
| 16 | D3 | Entry point `if (req.method === 'GET' && pathname.startsWith('/receipts/')) {` followed by `const id = pathname.slice('/receipts/'.length);` | `src/server.js:54-56` | ✅ | Both snippets are verbatim, on lines 54 and 55. |
| 17 | D3 | Root cause `const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));` joins a decoded, unvalidated ID onto the receipts directory | `src/receipts.js:8` | ✅ | Matches the source exactly. I read the whole `readReceipt` function (lines 7-15). It has no containment check. |
| 18 | D3 | `new URL(req.url, ...)` does not decode `%2F` or collapse it, so `pathname` keeps `..%2F..%2Fpackage.json` | `src/server.js:33` | ✅ | `const url = new URL(req.url, 'http://localhost');`. Under WHATWG URL parsing, a segment is a dot segment only if the whole segment is a dot segment. This one is not, so it is kept as is. |
| 19 | D3 | `id` becomes `..%2F..%2Fpackage.json` | `src/server.js:55` | ✅ | |
| 20 | D3 | The only check is that the ID is non-empty: `const text = id ? await readReceipt(id) : null;` | `src/server.js:56` | ✅ | Matches the source exactly. |
| 21 | D3 | `RECEIPTS_DIR` is `<project>/data/receipts/`, so `../../package.json` resolves to `<project>/package.json` | `src/receipts.js:5` | ✅ | `fileURLToPath(new URL('../data/receipts/', import.meta.url))`. `data/receipts/` and `package.json` both exist at the project root. |
| 22 | D3 | `readFile(file, 'utf8')` reads the resolved file | `src/receipts.js:10` | ✅ | |
| 23 | D3 | The route returns the file as `text/plain` with status 200 | `src/server.js:58-59` | ✅ | |
| 24 | D3 | `if (err.code === 'ENOENT' \|\| err.code === 'EISDIR') return null;` maps failed reads to 404. It is not the cause. | `src/receipts.js:12` | ✅ | Matches the source exactly. The route turns `null` into a 404 (`src/server.js:57`). |

## Discrepancies Found
None.

## Research Quality Assessment
- Level: A – Verified
- Reasoning:
  - All 24 claims are ✅ (100%). There are no drifts, wrong locations, wrong snippets or incorrect conclusions.
  - Every quoted snippet matches the current source verbatim, at the exact line cited.
  - Coverage is complete, with a root cause confirmed in the source for each report:
    - D1: the off-by-one slice end at `src/catalog.js:16`.
    - D2: unrounded float money arithmetic at `src/catalog.js:28`, `src/catalog.js:37` and `src/catalog.js:38`.
    - D3: an unvalidated, decoded ID is joined onto the receipts directory with no containment check, at `src/receipts.js:8`. The route at `src/server.js:55-56` adds no validation.
  - The pagination arithmetic reproduces every response in the report.
  - The researcher's open question on D3 is now settled: `data/receipts/r-1001.txt` and `package.json` both exist, which fits the reported behavior.
- Guidance for the Bug Planner:
  - You can rely on all cited locations as written.
  - D1: the fault is only in the slice end index. `start` and `total` are correct.
  - D2: money is computed in two places (subtotal accumulation at line 28, discount at line 37), and `total` is derived at line 38. All three values reach the client unrounded through `sendJson` (`src/server.js:9-12`). The researcher did not run the code, so the exact float digits were not reproduced by execution. The digits do match the report.
  - D3:
    - Decoding happens inside `readReceipt` (`src/receipts.js:8`), after the route has extracted the ID. The route (`src/server.js:54-56`) checks only that the ID is non-empty.
    - The server runs on Windows. Separators other than `%2F` can also form traversal paths after decoding, for example a backslash (`%5C`).
    - The reported traversal was confirmed only by reading the code; the request was not reproduced.

## References
- `context/bugs/001/bug-context.md` (lines 1-144)
- `context/bugs/001/research/codebase-research.md` (lines 1-69)
- `src/server.js` (lines 1-86)
- `src/catalog.js` (lines 1-40)
- `src/receipts.js` (lines 1-16)
- `data/receipts/` and `package.json` (existence checked only, contents not read)
