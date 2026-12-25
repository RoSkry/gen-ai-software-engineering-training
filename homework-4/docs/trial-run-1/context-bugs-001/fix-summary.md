# Fix Summary: Bug 001

## Changes Made
### C1 (D1): Fix the off-by-one slice end in listProducts
- File: `src/catalog.js`
- Location: function `listProducts`, line 16 (after the edit)
- Before:
  ```js
    const items = products.slice(start, start + limit - 1);
  ```
- After:
  ```js
    const items = products.slice(start, start + limit);
  ```
- Test result: `npm test`: 14 pass, 0 fail

### C2 (D2): Compute quote money in integer cents and round the discount to cents
- File: `src/catalog.js`
- Location: function `quoteOrder`, line 28 (after the edit); helpers `toCents` at line 20 and `fromCents` at line 24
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
- Test result: `npm test`: 14 pass, 0 fail

### C3 (D3): Allowlist receipt IDs and check containment in readReceipt
- File: `src/receipts.js`
- Location: constant `RECEIPTS_DIR` (line 5), new `isValidReceiptId` (line 8), function `readReceipt` (line 12)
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
- Test result: `npm test`: 14 pass, 0 fail

### C4 (D3): Import the receipt ID validator in the server
- File: `src/server.js`
- Location: import block, line 5 (after the edit)
- Before:
  ```js
  import { readReceipt } from './receipts.js';
  ```
- After:
  ```js
  import { readReceipt, isValidReceiptId } from './receipts.js';
  ```
- Test result: `npm test`: 14 pass, 0 fail

### C5 (D3): Reject invalid receipt IDs in the route with 400
- File: `src/server.js`
- Location: function `route`, receipts branch, lines 55-57 (after the edit)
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
- Test result: `npm test`: 14 pass, 0 fail

## Overall Status
Overall Status: SUCCESS
- Baseline before changes: 14 pass, 0 fail
- Final: 14 pass, 0 fail
- Changed files: `src/catalog.js`, `src/receipts.js`, `src/server.js`
- Deviations from the plan: None. The plan's code blocks are indented by two extra spaces from markdown list nesting. I matched the file's actual indentation, so the text in `src/` is the plan's text with that indentation removed.

## Manual Verification
Not executed live. I tried to run an in-process check of these cases, but the permission system denied the Bash call, so I did not work around it. The expected values below are from the plan and were checked by reading the edited code.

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
- `200 {"subtotal":59.97,"discount":6,"total":53.97,"currency":"USD"}`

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
- `context/bugs/001/implementation-plan.md`
- `src/catalog.js`
- `src/receipts.js`
- `src/server.js`
