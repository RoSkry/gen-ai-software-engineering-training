# Fix Summary: Bug 001

## Changes Made
### C1 (D1): Fix the exclusive slice end in listProducts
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

### C2 (D2): Compute quote amounts in whole cents and round the discount to the cent
- File: `src/catalog.js`
- Location: function `quoteOrder`, lines 20-45 (after the edit)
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
- Test result: `npm test`: 14 pass, 0 fail

### C3 (D3): Allowlist receipt IDs and keep the resolved path inside the receipts folder
- File: `src/receipts.js`
- Location: function `readReceipt`, line 9 (after the edit; the `RECEIPT_ID_PATTERN` constant is on line 7)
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
- Test result: `npm test`: 14 pass, 0 fail

## Overall Status
Overall Status: SUCCESS
- Baseline before changes: 14 pass, 0 fail
- Final: 14 pass, 0 fail
- Changed files: `src/catalog.js`, `src/receipts.js`
- Deviations from the plan: None

## Manual Verification
Not executed. The server cannot be started in this environment. Run `npm start` (listens on `http://localhost:3000`), then run these commands.

**D1: pagination**
```bash
curl -i "http://localhost:3000/products?page=1&limit=2"
curl -i "http://localhost:3000/products?page=2&limit=2"
curl -i "http://localhost:3000/products?page=3&limit=2"
curl -i "http://localhost:3000/products"
```
Expected (all `200 OK`, `application/json`):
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
Expected (`200 OK`):
- `{"subtotal":6.3,"discount":0,"total":6.3,"currency":"USD"}`
- `{"subtotal":59.97,"discount":6,"total":53.97,"currency":"USD"}`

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
Expected:
- `r-1001.txt` → `200 OK`, `text/plain`, starting with `Order Desk - Receipt r-1001`.
- Every other request → `404`, `application/json`, body `{"error":"receipt not found"}`. No file contents are returned and there is no `500`.

## References
- `context/bugs/001/implementation-plan.md`
- `src/catalog.js` (changed)
- `src/receipts.js` (changed)
