# Implementation Plan: Bug 001

## Summary
This plan fixes three independent defects with three changes, all in `src/`.
- **D1 (pagination off-by-one):** fix the exclusive `slice` end index in `listProducts`.
- **D2 (float money arithmetic):** `quoteOrder` will compute every amount in whole cents. The discount is rounded half-up to the cent, and the total is computed as subtotal minus discount, so `discount + total = subtotal` always holds. The response still has the same fields, and they stay JSON numbers.
- **D3 (path traversal):** `readReceipt` will check the raw ID against an allowlist pattern (`r-<digits>.txt`) and will no longer decode it. As a second safeguard, it will refuse any resolved path whose parent folder is not the receipts folder. Traversal attempts and their variants (encoded `/`, encoded `.`, backslashes, NUL bytes, broken escapes) get the existing `404 {"error":"receipt not found"}` and never a 500. Because nothing is decoded any more, the side issue where `URIError` caused a 500 is also gone.

Risk is low. Routes, exports, function signatures and response shapes do not change. The current tests (`tests/catalog.test.js`, `tests/api.test.js`) only use whole-dollar amounts, default paging and `r-1001.txt`/`r-9999.txt`, and all of them still pass.

## Research Input
- Research Quality: A – Verified
- Gate decision: proceed (A/B)

## Re-verification of Discrepancies
Not required (label A/B).

## Changes
### C1 (D1): Fix the exclusive slice end in listProducts
- File: `src/catalog.js`
- Location: function `listProducts`, line 16 (current source)
- Reason: `Array.prototype.slice` does not include its end index, so `start + limit - 1` returns `limit - 1` items per page and skips one product on every page (verified claims #2, #5, #6). The correct end is `start + limit`.
- Before:
  ```js
    const items = products.slice(start, start + limit - 1);
  ```
- After:
  ```js
    const items = products.slice(start, start + limit);
  ```
- Test after this change: `npm test` (expected: all tests pass)

### C2 (D2): Compute quote amounts in whole cents and round the discount to the cent
- File: `src/catalog.js`
- Location: function `quoteOrder`, lines 20-39 (current source)
- Reason: The subtotal is built from float multiplication (`subtotal += product.price * qty`, line 28). The discount is a percentage of that float, and nothing is rounded (lines 37-38) (verified claims #11, #12, #16, #18). Also, a percentage of a 2-decimal amount can need rounding even without float error (59.97 × 10% = 5.997).
  - Fix: turn each price into whole cents with `Math.round(price * 100)` (for example, 19.99 × 100 = 1998.9999… becomes 1999).
  - Add up the cents as exact integers.
  - Round the discount half-up to a whole cent, and compute the total in cents as subtotal minus discount.
  - Divide by 100 only when building the response. For an integer `n`, `n / 100` gives the double closest to that 2-decimal value, so `JSON.stringify` prints at most two decimals. The fields stay numbers, so the API does not change.
- Before:
  ```js
  export function quoteOrder(items, couponCode) {
    let subtotal = 0;
    for (const { sku, qty } of items) {
      const product = products.find((p) => p.sku === sku);
      if (!product) throw new QuoteError(`unknown sku: ${sku}`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new QuoteError(`invalid quantity for ${sku}`);
      }
      subtotal += product.price * qty;
    }

    let percent = 0;
    if (couponCode !== undefined) {
      if (!Object.hasOwn(coupons, couponCode)) throw new QuoteError(`unknown coupon: ${couponCode}`);
      percent = coupons[couponCode];
    }

    const discount = (subtotal * percent) / 100;
    return { subtotal, discount, total: subtotal - discount, currency: 'USD' };
  }
  ```
- After:
  ```js
  export function quoteOrder(items, couponCode) {
    let subtotalCents = 0;
    for (const { sku, qty } of items) {
      const product = products.find((p) => p.sku === sku);
      if (!product) throw new QuoteError(`unknown sku: ${sku}`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new QuoteError(`invalid quantity for ${sku}`);
      }
      subtotalCents += Math.round(product.price * 100) * qty;
    }

    let percent = 0;
    if (couponCode !== undefined) {
      if (!Object.hasOwn(coupons, couponCode)) throw new QuoteError(`unknown coupon: ${couponCode}`);
      percent = coupons[couponCode];
    }

    const discountCents = Math.round((subtotalCents * percent) / 100);
    const totalCents = subtotalCents - discountCents;
    return {
      subtotal: subtotalCents / 100,
      discount: discountCents / 100,
      total: totalCents / 100,
      currency: 'USD',
    };
  }
  ```
- Test after this change: `npm test` (expected: all tests pass. MG-404 × 2 gives 2400 cents, so `{subtotal: 24, discount: 0, total: 24}`. MG-404 × 5 with SAVE10 gives 6000/600/5400, so `60 / 6 / 54`.)

### C3 (D3): Allowlist receipt IDs and keep the resolved path inside the receipts folder
- File: `src/receipts.js`
- Location: function `readReceipt`, lines 7-8 (current source)
- Reason: `readReceipt` decodes the client-supplied ID (`%2F` becomes `/`) and passes it to `path.join`, which resolves `..` segments. There is no ID format check and no check that the path stays inside `RECEIPTS_DIR`, so any readable file can be returned (verified claims #21, #24, #26, #30). The fix:
  - **Allowlist:** check the raw, undecoded ID against `^r-\d{1,12}\.txt$`. This pattern cannot contain `/`, `\`, `%`, `..` or NUL, so encoded and backslash variants are rejected before the file system is touched.
  - **No decoding:** valid IDs never contain escapes, so `decodeURIComponent` is removed. This also removes the `URIError` → 500 path (verified claim #31).
  - **Second safeguard:** resolve the path and require that its parent folder is exactly `RECEIPTS_DIR`.
  - **Response:** invalid IDs return `null`, which the existing route at `src/server.js:57` turns into `404 {"error":"receipt not found"}`, a client error. No change to `src/server.js` is needed. Valid IDs (`r-1001.txt`, `r-1002.txt`) and unknown valid-format IDs (`r-9999.txt` → 404) behave as before.
- Before:
  ```js
  export async function readReceipt(id) {
    const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));
  ```
- After:
  ```js
  const RECEIPT_ID_PATTERN = /^r-\d{1,12}\.txt$/;

  export async function readReceipt(id) {
    if (typeof id !== 'string' || !RECEIPT_ID_PATTERN.test(id)) return null;
    const file = path.resolve(RECEIPTS_DIR, id);
    if (path.dirname(file) !== path.resolve(RECEIPTS_DIR)) return null;
  ```
- Test after this change: `npm test` (expected: all tests pass. `r-1001.txt` → 200 with "Receipt r-1001". `r-9999.txt` → 404.)

## Test Command
`npm test`. It must pass after each change and at the end.

## Manual Verification
Start the server with `npm start` (it listens on `http://localhost:3000`).

**D1: pagination**
```bash
curl -i "http://localhost:3000/products?page=1&limit=2"
curl -i "http://localhost:3000/products?page=2&limit=2"
curl -i "http://localhost:3000/products?page=3&limit=2"
curl -i "http://localhost:3000/products"
```
Expected after the fix (all `200 OK`, `application/json`):
- Page 1: `{"page":1,"limit":2,"total":6,"items":[{"sku":"BK-101","name":"Field Notebook","price":4.5},{"sku":"PN-202","name":"Gel Pen (3-pack)","price":3.25}]}`
- Page 2: `{"page":2,"limit":2,"total":6,"items":[{"sku":"BG-303","name":"Canvas Tote","price":19.99},{"sku":"MG-404","name":"Desk Mug","price":12}]}`
- Page 3: `{"page":3,"limit":2,"total":6,"items":[{"sku":"LP-505","name":"Laptop Sleeve","price":29.95},{"sku":"ST-606","name":"Sticker Set","price":2.1}]}`
- No parameters: same as before, all 6 products with `"limit":10`.

**D2: quote amounts**
```bash
curl -i -X POST http://localhost:3000/orders/quote \
  -H "content-type: application/json" \
  -d '{"items":[{"sku":"ST-606","qty":3}]}'

curl -i -X POST http://localhost:3000/orders/quote \
  -H "content-type: application/json" \
  -d '{"items":[{"sku":"BG-303","qty":3}],"coupon":"SAVE10"}'
```
Expected after the fix (`200 OK`):
- `{"subtotal":6.3,"discount":0,"total":6.3,"currency":"USD"}`
- `{"subtotal":59.97,"discount":6,"total":53.97,"currency":"USD"}` (5.997 rounds half-up to 6.00, and 6.00 + 53.97 = 59.97)

The values are JSON numbers, so trailing zeros are not printed (6.3 means 6.30, and 6 means 6.00).

**D3: receipt traversal**
```bash
curl -i http://localhost:3000/receipts/r-1001.txt
curl -i "http://localhost:3000/receipts/..%2F..%2Fpackage.json"
curl -i "http://localhost:3000/receipts/..%2F..%2Fsrc%2Fserver.js"
curl -i "http://localhost:3000/receipts/%2E%2E%2F%2E%2E%2Fpackage.json"
curl -i "http://localhost:3000/receipts/..%5C..%5Cpackage.json"
curl -i "http://localhost:3000/receipts/r-1001.txt%00"
curl -i "http://localhost:3000/receipts/%E0%A4%A"
```
Expected after the fix:
- `r-1001.txt` → `200 OK`, `text/plain`, starting with `Order Desk - Receipt r-1001` (same as before).
- Every other request → `404`, `application/json`, body `{"error":"receipt not found"}`. No file contents are returned, and there is no `500`.

## Rollback
Restore the two changed files from git: `git checkout -- src/catalog.js src/receipts.js`. No tests, data, configuration or dependencies change, so nothing else needs to be reverted.

## References
- `context/bugs/001/research/verified-research.md` (claims #2, #5, #6 for D1; #11, #12, #16, #18 for D2; #21, #24, #26, #30, #31 for D3)
- `context/bugs/001/research/codebase-research.md`
- `context/bugs/001/bug-context.md` (Reports 1–3, with curl commands)
- `src/catalog.js:14-18` (`listProducts`), `src/catalog.js:20-39` (`quoteOrder`)
- `src/receipts.js:5` (`RECEIPTS_DIR`), `src/receipts.js:7-15` (`readReceipt`)
- `src/server.js:54-59` (receipt route, maps `null` to 404), `src/server.js:69-72` (error handler)
- `tests/catalog.test.js`, `tests/api.test.js` (baseline behaviour that must keep passing)
