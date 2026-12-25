# Implementation Plan: Bug 001

## Summary
This plan fixes three defects in five changes, all in `src/`.
- **D1 (pagination):** the slice end at `src/catalog.js:16` is one too small, so each page drops an item. Fixed with a one-line change.
- **D2 (money values):** `quoteOrder` now adds up money in integer cents. It rounds the discount to the nearest cent and converts to dollars only when it returns. The response fields keep their names and stay JSON numbers.
- **D3 (path traversal):** the route checks receipt IDs against an allowlist (`r-<digits>.txt`) and returns `400` for anything else. `readReceipt` now enforces the same allowlist. It no longer URL-decodes the ID, and it checks that the resolved file is inside the receipts directory. This rejects the reported `..%2F` input and its variants: `%5C` backslashes, `%2e%2e`, NUL bytes and absolute paths. It also fixes malformed percent-encoding such as `%E0`, which used to make `decodeURIComponent` throw and return a 500.

Risk is low:
- Route names and export names stay the same. One new export, `isValidReceiptId`, is added.
- One behaviour changes beyond the defects: `GET /receipts/` with an empty ID now returns `400` instead of `404`. No test covers that case.
- All existing tests (`MG-404` totals 24, 60/6/54, receipt `r-1001.txt` → 200, `r-9999.txt` → 404) still pass after every change.

## Research Input
- Research Quality: A – Verified
- Gate decision: proceed (A/B)

## Re-verification of Discrepancies
Not required (label A/B).

## Changes
### C1 (D1): Fix the off-by-one slice end in listProducts
- File: `src/catalog.js`
- Location: function `listProducts`, line 16 (current source)
- Reason: `Array.prototype.slice` excludes the end index, so `start + limit - 1` returns `limit - 1` items and skips one product per page (verified claims #2, #5). `start` and `total` are correct (claims #4, #7).
- Before:
  ```js
    const items = products.slice(start, start + limit - 1);
  ```
- After:
  ```js
    const items = products.slice(start, start + limit);
  ```
- Test after this change: `npm test` (expected: all tests pass)

### C2 (D2): Compute quote money in integer cents and round the discount to cents
- File: `src/catalog.js`
- Location: function `quoteOrder`, lines 20-39 (current source)
- Reason: the subtotal adds up float dollars (`product.price * qty`). The discount is a percentage of that float and is never rounded, and `total` is a float subtraction (verified claims #9, #10, #11, #14, #15). Working in integer cents makes every sum exact. Rounding the discount once to whole cents means `discount + total = subtotal`. Dividing by 100 at the end gives the double closest to a two-decimal amount, so `JSON.stringify` prints it with at most two decimals. Prices like `19.99 * 100 = 1998.9999999999998` are converted with `Math.round`.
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
  function toCents(amount) {
    return Math.round(amount * 100);
  }

  function fromCents(cents) {
    return cents / 100;
  }

  export function quoteOrder(items, couponCode) {
    let subtotalCents = 0;
    for (const { sku, qty } of items) {
      const product = products.find((p) => p.sku === sku);
      if (!product) throw new QuoteError(`unknown sku: ${sku}`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new QuoteError(`invalid quantity for ${sku}`);
      }
      subtotalCents += toCents(product.price) * qty;
    }

    let percent = 0;
    if (couponCode !== undefined) {
      if (!Object.hasOwn(coupons, couponCode)) throw new QuoteError(`unknown coupon: ${couponCode}`);
      percent = coupons[couponCode];
    }

    const discountCents = Math.round((subtotalCents * percent) / 100);
    const totalCents = subtotalCents - discountCents;
    return {
      subtotal: fromCents(subtotalCents),
      discount: fromCents(discountCents),
      total: fromCents(totalCents),
      currency: 'USD',
    };
  }
  ```
- Test after this change: `npm test` (expected: all tests pass; MG-404 ×2 → `{subtotal:24, discount:0, total:24}`, MG-404 ×5 + SAVE10 → 60/6/54)

### C3 (D3): Allowlist receipt IDs and check containment in readReceipt
- File: `src/receipts.js`
- Location: constant `RECEIPTS_DIR` and function `readReceipt`, lines 5-8 (current source)
- Reason: `readReceipt` decodes the ID and joins it onto `RECEIPTS_DIR` without validating it, so `../` segments escape the directory (verified claims #17, #21, #22). The fix accepts only IDs that match `^r-\d{1,10}\.txt$`. That rules out separators, dots other than the extension dot, `%`, backslashes and NUL bytes. It drops the `decodeURIComponent` call, so a malformed encoding can no longer throw and cause a 500. It also confirms that the resolved file's parent is exactly the receipts directory, as defence in depth. An invalid ID returns `null`, which the existing route turns into a 404. The new `isValidReceiptId` export is used by the route in C5.
- Before:
  ```js
  const RECEIPTS_DIR = fileURLToPath(new URL('../data/receipts/', import.meta.url));

  export async function readReceipt(id) {
    const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));
  ```
- After:
  ```js
  const RECEIPTS_DIR = fileURLToPath(new URL('../data/receipts/', import.meta.url));
  const RECEIPT_ID_PATTERN = /^r-\d{1,10}\.txt$/;

  export function isValidReceiptId(id) {
    return typeof id === 'string' && RECEIPT_ID_PATTERN.test(id);
  }

  export async function readReceipt(id) {
    if (!isValidReceiptId(id)) return null;
    const file = path.resolve(RECEIPTS_DIR, id);
    if (path.dirname(file) !== path.resolve(RECEIPTS_DIR)) return null;
  ```
- Test after this change: `npm test` (expected: all tests pass; `r-1001.txt` → 200, `r-9999.txt` → 404)

### C4 (D3): Import the receipt ID validator in the server
- File: `src/server.js`
- Location: import block, line 5 (current source)
- Reason: the route needs `isValidReceiptId` (exported in C3) to reject malformed IDs with a client error.
- Before:
  ```js
  import { readReceipt } from './receipts.js';
  ```
- After:
  ```js
  import { readReceipt, isValidReceiptId } from './receipts.js';
  ```
- Test after this change: `npm test` (expected: all tests pass)

### C5 (D3): Reject invalid receipt IDs in the route with 400
- File: `src/server.js`
- Location: function `route`, receipts branch, lines 55-56 (current source)
- Reason: the route's only check is that the ID is non-empty (verified claim #20). Invalid IDs such as `..%2F..%2Fpackage.json`, `..%5C..%5Cpackage.json`, `%2e%2e%2f...` and `%E0` now get `400 {"error":"invalid receipt id"}` before any filesystem access. Well-formed IDs that don't exist, such as `r-9999.txt`, still return 404.
- Before:
  ```js
      const id = pathname.slice('/receipts/'.length);
      const text = id ? await readReceipt(id) : null;
  ```
- After:
  ```js
      const id = pathname.slice('/receipts/'.length);
      if (!isValidReceiptId(id)) return sendJson(res, 400, { error: 'invalid receipt id' });
      const text = await readReceipt(id);
  ```
- Test after this change: `npm test` (expected: all tests pass)

## Test Command
`npm test`. It must pass after each change and at the end.

## Manual Verification
Start the server with `npm start`, which listens on `http://localhost:3000`.

**D1: pagination**
```bash
curl -i "http://localhost:3000/products?page=1&limit=2"
curl -i "http://localhost:3000/products?page=2&limit=2"
curl -i "http://localhost:3000/products?page=3&limit=2"
curl -i "http://localhost:3000/products"
```
Expected (each `200`, `application/json`):
- Page 1: `{"page":1,"limit":2,"total":6,"items":[{"sku":"BK-101","name":"Field Notebook","price":4.5},{"sku":"PN-202","name":"Gel Pen (3-pack)","price":3.25}]}`
- Page 2: `{"page":2,"limit":2,"total":6,"items":[{"sku":"BG-303","name":"Canvas Tote","price":19.99},{"sku":"MG-404","name":"Desk Mug","price":12}]}`
- Page 3: `{"page":3,"limit":2,"total":6,"items":[{"sku":"LP-505","name":"Laptop Sleeve","price":29.95},{"sku":"ST-606","name":"Sticker Set","price":2.1}]}`
- No parameters: same as before, all 6 products with `limit: 10`.

**D2: quote money values**
```bash
curl -i -X POST http://localhost:3000/orders/quote \
  -H "content-type: application/json" \
  -d '{"items":[{"sku":"ST-606","qty":3}]}'

curl -i -X POST http://localhost:3000/orders/quote \
  -H "content-type: application/json" \
  -d '{"items":[{"sku":"BG-303","qty":3}],"coupon":"SAVE10"}'
```
Expected:
- `200 {"subtotal":6.3,"discount":0,"total":6.3,"currency":"USD"}`
- `200 {"subtotal":59.97,"discount":6,"total":53.97,"currency":"USD"}`. 5.997 rounds to 6.00, and 6.00 + 53.97 = 59.97.

**D3: receipt path traversal**
```bash
curl -i http://localhost:3000/receipts/r-1001.txt
curl -i "http://localhost:3000/receipts/..%2F..%2Fpackage.json"
curl -i "http://localhost:3000/receipts/..%5C..%5Cpackage.json"
curl -i "http://localhost:3000/receipts/%2e%2e%2f%2e%2e%2fpackage.json"
curl -i "http://localhost:3000/receipts/%E0"
curl -i http://localhost:3000/receipts/r-9999.txt
```
Expected:
- `r-1001.txt`: `200 text/plain`, the receipt r-1001 text, unchanged.
- The three traversal variants and `%E0`: `400 application/json` `{"error":"invalid receipt id"}`. No file contents are returned, and there is no 500.
- `r-9999.txt`: `404 {"error":"receipt not found"}`.

## Rollback
Restore the changed files from git: `git checkout -- src/catalog.js src/receipts.js src/server.js`. No tests, data, configuration or dependencies change.

## References
- `context/bugs/001/research/verified-research.md`: claims #1–#24, Research Quality A
- `context/bugs/001/research/codebase-research.md`
- `context/bugs/001/bug-context.md`: Reports 1–3
- `src/catalog.js:14-18` (`listProducts`), `src/catalog.js:20-39` (`quoteOrder`)
- `src/receipts.js:5-15` (`RECEIPTS_DIR`, `readReceipt`)
- `src/server.js:5` (import), `src/server.js:54-60` (receipts route)
- `tests/catalog.test.js`, `tests/api.test.js`: the baseline behaviour these changes keep
- `data/receipts/`: contains `r-1001.txt` and `r-1002.txt`, both of which match the allowlist pattern
