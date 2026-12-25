# Codebase Research: Bug 001

## Summary
There are three independent defects. D1 is an off-by-one in the `slice` end index in `listProducts`, in `src/catalog.js`. D2 is floating-point money arithmetic with no rounding to cents in `quoteOrder`, also in `src/catalog.js`. D3 is a path traversal: `readReceipt` in `src/receipts.js` decodes the ID and joins it onto the receipts directory without checking that the result stays inside it.

## Findings
### D1: Product list shows fewer products than requested, and some products never show up
- Symptom: `GET /products?page=1&limit=2` returns 1 item instead of 2, and pages 1–3 show only 3 of the 6 products.
- Entry point: `src/server.js:43`: `return sendJson(res, 200, listProducts(page, limit));`
- Root cause: `src/catalog.js:16`: `const items = products.slice(start, start + limit - 1);`
- Explanation:
  1. `src/server.js:41-42` parse `page` and `limit` with `toPositiveInt`, giving page=1, limit=2 for the first request. They are passed to `listProducts`.
  2. `src/catalog.js:15` computes `start = (page - 1) * limit`, which is 0 for page 1, 2 for page 2 and 4 for page 3. The start offsets are correct.
  3. `Array.prototype.slice` excludes its end index, so the correct end is `start + limit`. The code uses `start + limit - 1`, so each page holds `limit - 1` items.
  4. Page 1 is `slice(0, 1)`, which returns BK-101 only. Page 2 is `slice(2, 3)`, which returns BG-303 only. Page 3 is `slice(4, 5)`, which returns LP-505 only. These match the report. The items at indexes 1, 3 and 5 (PN-202, MG-404, ST-606) are never returned.
  5. With no parameters, limit=10 gives `slice(0, 9)`. That returns all 6 products only because there are fewer than 9, so the bug is hidden there.
  6. `total` comes from `products.length` on line 17, so it stays 6, which matches the report.
- Related locations: None. `src/server.js:14-19` (`toPositiveInt`) does not contribute, and the paging arithmetic on `src/catalog.js:15` is correct.
- Confidence: high. Slicing the 6-element array with the computed indexes reproduces the report's output exactly.

### D2: Order quote totals show long strings of digits and amounts that are not valid prices
- Symptom: Quotes return values such as `6.300000000000001`, `5.997000000000001` and `53.973`, which are not valid two-decimal money amounts.
- Entry point: `src/server.js:51`: `return sendJson(res, 200, quoteOrder(body.items, body.coupon));`
- Root cause: `src/catalog.js:28`: `subtotal += product.price * qty;`, together with `src/catalog.js:37-38`: `const discount = (subtotal * percent) / 100;` and `return { subtotal, discount, total: subtotal - discount, currency: 'USD' };`
- Explanation:
  1. The route at `src/server.js:46-51` validates `items` and calls `quoteOrder`. The result goes straight to `JSON.stringify` in `sendJson` (`src/server.js:11`), with no formatting.
  2. Prices are stored as binary floating-point numbers (`src/catalog.js:2-7`, for example `price: 2.1`). Line 28 multiplies and sums them as floats and never rounds.
  3. Request 1 is ST-606 with qty 3. `2.1 * 3` evaluates to `6.300000000000001` in IEEE-754 doubles, so `subtotal` has that value. With no coupon, `percent` is 0 and `discount` is 0. `total` is then `subtotal - 0`, which is also `6.300000000000001`.
  4. Request 2 is BG-303 with qty 3 and SAVE10. The subtotal is `19.99 * 3`, which is `59.97`. `percent` is 10 (line 34). `discount = (59.97 * 10) / 100` gives `5.997000000000001` on line 37. It is not rounded to cents, and neither is `subtotal - discount`, which gives `53.973`.
  5. The report's values are consistent with this arithmetic. None of the returned fields (`subtotal`, `discount`, `total`) is rounded to 2 decimals. A percentage discount of a 2-decimal amount can also have 3 or more decimals (59.97 × 10% = 5.997). So rounding is missing even apart from float error.
- Related locations: `src/catalog.js:38` also computes `total: subtotal - discount` from unrounded values. The raw float `price` fields in `src/catalog.js:2-7` are the source of the float error. No other money calculation exists in `src/`.
- Confidence: high for the missing rounding, which is visible in the code. Medium-high for the exact digits, because I could not run the app. They follow from standard IEEE-754 behaviour and match the pasted output.

### D3: Receipt download returned a file that is not a receipt
- Symptom: `GET /receipts/..%2F..%2Fpackage.json` returns 200 with the contents of `package.json`.
- Entry point: `src/server.js:54-56`: `if (req.method === 'GET' && pathname.startsWith('/receipts/')) {`, then `const id = pathname.slice('/receipts/'.length);` and `const text = id ? await readReceipt(id) : null;`
- Root cause: `src/receipts.js:8`: `const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));`
- Explanation:
  1. `new URL(req.url, ...)` at `src/server.js:33` keeps `%2F` encoded in `pathname`. So `pathname` is `/receipts/..%2F..%2Fpackage.json`, and `id` becomes `..%2F..%2Fpackage.json` (line 55). The route performs no validation on `id` other than checking that it is non-empty.
  2. `readReceipt` (`src/receipts.js:7-8`) calls `decodeURIComponent(id)`, which turns `%2F` into `/` and gives `../../package.json`.
  3. `path.join` normalizes `..` segments. `RECEIPTS_DIR` is `<project>/data/receipts/` (`src/receipts.js:5`), so joining `../../package.json` resolves to `<project>/package.json`. There is no check that the resolved path is still inside `RECEIPTS_DIR`, and no check that the ID matches a receipt format such as `r-1001.txt`.
  4. `readFile(file, 'utf8')` (`src/receipts.js:10`) reads the file. The `catch` at lines 11-14 only maps `ENOENT` and `EISDIR` to `null`, so a successful read is returned as text. `src/server.js:58-59` sends it as `200 text/plain`. This matches the report.
  5. The same path reads any file the Node process can access, not just `package.json`. Examples are `..%2F..%2Fsrc%2Fserver.js` and, with more `..` segments, files outside the project. Absolute paths are not an issue because `path.join` does not treat an absolute second argument specially. Extra `..` segments are the vector.
  6. Another effect is that `decodeURIComponent` throws `URIError` on a malformed escape such as `%E0%A4%A`. That is not a `SyntaxError` or `QuoteError`, so the handler returns 500 (`src/server.js:72`). This is a minor related issue and is not part of the reported symptom.
- Related locations: `src/server.js:55-56` (no validation of `id` before use). `src/server.js:70-72` (the error handler would turn the `URIError` into a 500). No other file-reading code exists in `src/`.
- Confidence: high. The call path is fully visible, and the behaviour matches the pasted response. The `%2F` handling by `URL` is standard WHATWG behaviour and was not run.

## Files Examined
| File | Lines read | Why |
|---|---|---|
| `context/bugs/001/bug-context.md` | 1-143 | QA report with the three defects |
| `src/server.js` | 1-85 | Routing, param parsing, response writing, error handler |
| `src/catalog.js` | 1-39 | `listProducts` and `quoteOrder` logic |
| `src/receipts.js` | 1-15 | Receipt file reading |
| `data/receipts/` (listing only) | n/a | Confirmed that only `r-1001.txt` and `r-1002.txt` exist |

## Open Questions
- `package.json` was not opened, because the report already shows its contents. Nothing in the root causes depends on it.
- The exact float strings in D2 were derived by reasoning and not by running code. They match the pasted responses.

## References
- `context/bugs/001/bug-context.md`
- `src/server.js:11`, `src/server.js:14-19`, `src/server.js:33`, `src/server.js:41-43`, `src/server.js:46-51`, `src/server.js:54-59`, `src/server.js:70-72`
- `src/catalog.js:2-7`, `src/catalog.js:15-17`, `src/catalog.js:28`, `src/catalog.js:34`, `src/catalog.js:37-38`
- `src/receipts.js:5`, `src/receipts.js:7-14`
