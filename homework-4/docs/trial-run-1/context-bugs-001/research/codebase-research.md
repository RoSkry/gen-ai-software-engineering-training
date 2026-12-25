# Codebase Research: Bug 001

## Summary
D1 (pagination) is caused by an off-by-one slice end in `listProducts`, `src/catalog.js:16`. D2 (money values) is caused by floating-point arithmetic with no rounding to cents in `quoteOrder`, `src/catalog.js:28` and `src/catalog.js:37-38`. D3 (receipt path traversal) is caused by `readReceipt` joining a decoded, unvalidated ID onto the receipts directory, `src/receipts.js:8`. The route in `src/server.js` does not check the ID either.

## Findings
### D1: Product list shows fewer products than requested, and some products never show up
- Symptom: `/products?page=1&limit=2` returns 1 item instead of 2, and products PN-202, MG-404 and ST-606 never appear when paging.
- Entry point: `src/server.js:43`: `return sendJson(res, 200, listProducts(page, limit));`
- Root cause: `src/catalog.js:16`: `const items = products.slice(start, start + limit - 1);`
- Explanation:
  1. The route parses `page` and `limit` with `toPositiveInt` (`src/server.js:41-42`) and calls `listProducts(page, limit)`.
  2. For `page=1&limit=2`, `start = (1 - 1) * 2 = 0` (`src/catalog.js:15`).
  3. `slice(0, 0 + 2 - 1)` is `slice(0, 1)`, which returns only index 0 (BK-101). The slice end is exclusive, so the `- 1` drops one item per page.
  4. Page 2 has `start = 2`, and `slice(2, 3)` returns BG-303 only. Page 3 has `start = 4`, and `slice(4, 5)` returns LP-505 only.
  5. Indexes 1, 3 and 5 (PN-202, MG-404, ST-606) fall in the dropped slot of each page, so they never appear.
  6. The request without parameters uses `limit=10`, so `slice(0, 9)` still returns all 6 products. This is why the bug does not show there.
  7. `start` is computed correctly, so pages do not overlap. Only the end index is wrong.
- Related locations: None. `total` at `src/catalog.js:17` is computed from the full array and is correct.
- Confidence: high. The arithmetic reproduces every response in the report exactly.

### D2: Order quote totals show long strings of digits and amounts that are not valid prices
- Symptom: quotes return `6.300000000000001`, `5.997000000000001` and `53.973` instead of valid two-decimal amounts.
- Entry point: `src/server.js:51`: `return sendJson(res, 200, quoteOrder(body.items, body.coupon));`
- Root cause: `src/catalog.js:28`: `subtotal += product.price * qty;` and `src/catalog.js:38`: `return { subtotal, discount, total: subtotal - discount, currency: 'USD' };`. The discount at `src/catalog.js:37` has the same fault: `const discount = (subtotal * percent) / 100;`.
- Explanation:
  1. Prices are stored as binary floats (`src/catalog.js:7`: `{ sku: 'ST-606', name: 'Sticker Set', price: 2.1 },`).
  2. For ST-606 with qty 3, the code computes `2.1 * 3`. In IEEE-754 doubles this is `6.300000000000001`, not `6.3`. That value goes out unrounded as both `subtotal` and `total`. The discount is `0`, because `percent` stays 0.
  3. For BG-303 with qty 3, `19.99 * 3` gives `59.97`, which prints cleanly. Then `discount = (59.97 * 10) / 100` gives `5.997000000000001`. The discount has three or more decimals even in exact math (`5.997`).
  4. `total = 59.97 - 5.997000000000001`, which gives `53.973`. A 10% discount on a two-decimal amount can have three decimals, so the code needs to round to cents. It never does.
  5. Nothing in `quoteOrder` or `sendJson` (`src/server.js:9-12`) rounds to 2 decimals. The raw floats are serialized with `JSON.stringify`.
- Related locations:
  - `src/catalog.js:37`: `const discount = (subtotal * percent) / 100;`. It is the second place where money is computed with no rounding.
  - `src/catalog.js:2-7`: prices are stored as float dollars rather than integer cents.
- Confidence: high for the cause (no rounding and float arithmetic). Medium on the exact digits of each float result. I reasoned about them from IEEE-754 behavior and the pasted responses, and did not run the code.

### D3: Receipt download returned a file that is not a receipt
- Symptom: `GET /receipts/..%2F..%2Fpackage.json` returns `200` with the contents of `package.json`.
- Entry point: `src/server.js:54-56`: `if (req.method === 'GET' && pathname.startsWith('/receipts/')) {` followed by `const id = pathname.slice('/receipts/'.length);`
- Root cause: `src/receipts.js:8`: `const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));`
- Explanation:
  1. `new URL(req.url, ...)` in `src/server.js:33` does not decode `%2F`, so `pathname` is `/receipts/..%2F..%2Fpackage.json`. The URL parser also does not collapse the encoded slashes.
  2. `id` becomes `..%2F..%2Fpackage.json` (`src/server.js:55`). The only check is that it is non-empty (`src/server.js:56`: `const text = id ? await readReceipt(id) : null;`).
  3. `readReceipt` runs `decodeURIComponent(id)`, which turns it into `../../package.json`.
  4. `path.join(RECEIPTS_DIR, '../../package.json')` normalizes `..` segments. `RECEIPTS_DIR` is `<project>/data/receipts/` (`src/receipts.js:5`), so the result is `<project>/package.json`. That path is outside the receipts directory.
  5. `readFile(file, 'utf8')` reads it (`src/receipts.js:10`), the route returns it as `text/plain` with status 200 (`src/server.js:58-59`), and no containment check exists. The bug is not limited to `package.json`. Any file readable by the server process can be requested with enough `..%2F` segments. `ENOENT` and `EISDIR` map to 404 (`src/receipts.js:12`), so only missing paths are rejected.
- Related locations:
  - `src/server.js:55-56`: the route passes the raw ID through with no validation (no allowed-character or format check).
  - `src/receipts.js:12`: `if (err.code === 'ENOENT' || err.code === 'EISDIR') return null;`. This is not the cause, but it is why failed reads give 404.
- Confidence: high. The path is deterministic and matches the pasted response (`package.json` contents).

## Files Examined
| File | Lines read | Why |
|---|---|---|
| `context/bugs/001/bug-context.md` | 1-143 | The QA report |
| `src/server.js` | 1-85 | Routing, query parsing, receipt route |
| `src/catalog.js` | 1-39 | Pagination and quote logic |
| `src/receipts.js` | 1-15 | Receipt file reading |

## Open Questions
- I did not read `data/` or `package.json`. The D3 conclusion relies on the report's pasted output for `package.json`. I did not confirm that `data/receipts/r-1001.txt` exists.
- I did not run the code. The exact floating-point digits in D2 come from the report's responses, not from my own execution.

## References
- `context/bugs/001/bug-context.md`
- `src/server.js:33`, `src/server.js:41-43`, `src/server.js:51`, `src/server.js:54-59`
- `src/catalog.js:7`, `src/catalog.js:15-17`, `src/catalog.js:28`, `src/catalog.js:37-38`
- `src/receipts.js:5`, `src/receipts.js:8`, `src/receipts.js:10`, `src/receipts.js:12`
