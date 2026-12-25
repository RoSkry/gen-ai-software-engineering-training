# Bug 001: Order Desk API, three issues found in exploratory testing

**Reported by:** QA, exploratory session
**Date:** 2026-12-25
**Status:** New, not triaged

## Environment
- Order Desk API, latest commit on the working branch
- Node.js v24.19.0 on Windows 11
- Started with `npm start`, listening on `http://localhost:3000`
- Client: curl 8.23 (Git Bash). Response headers below are trimmed to status line and content type.

---

## Report 1: Product list shows fewer products than requested, and some products never show up

**Steps to reproduce**
```bash
curl -i "http://localhost:3000/products?page=1&limit=2"
curl -i "http://localhost:3000/products?page=2&limit=2"
curl -i "http://localhost:3000/products?page=3&limit=2"
curl -i "http://localhost:3000/products"
```

**Expected**
- Each page with `limit=2` returns 2 products.
- The response reports `total: 6`, so pages 1 to 3 together show all 6 products, each exactly once.

**Actual**
Each page returns only 1 product:
```
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{"page":1,"limit":2,"total":6,"items":[{"sku":"BK-101","name":"Field Notebook","price":4.5}]}
```
```
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{"page":2,"limit":2,"total":6,"items":[{"sku":"BG-303","name":"Canvas Tote","price":19.99}]}
```
```
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{"page":3,"limit":2,"total":6,"items":[{"sku":"LP-505","name":"Laptop Sleeve","price":29.95}]}
```
Across the three pages, only 3 of the 6 products appear. Gel Pen (PN-202), Desk Mug (MG-404) and Sticker Set (ST-606) are never shown, although the request without parameters lists them:
```
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{"page":1,"limit":10,"total":6,"items":[{"sku":"BK-101","name":"Field Notebook","price":4.5},{"sku":"PN-202","name":"Gel Pen (3-pack)","price":3.25},{"sku":"BG-303","name":"Canvas Tote","price":19.99},{"sku":"MG-404","name":"Desk Mug","price":12},{"sku":"LP-505","name":"Laptop Sleeve","price":29.95},{"sku":"ST-606","name":"Sticker Set","price":2.1}]}
```

**QA severity guess:** Medium. Customers browsing page by page cannot find half of the products.

---

## Report 2: Order quote totals show long strings of digits and amounts that are not valid prices

**Steps to reproduce**
```bash
curl -i -X POST http://localhost:3000/orders/quote \
  -H "content-type: application/json" \
  -d '{"items":[{"sku":"ST-606","qty":3}]}'

curl -i -X POST http://localhost:3000/orders/quote \
  -H "content-type: application/json" \
  -d '{"items":[{"sku":"BG-303","qty":3}],"coupon":"SAVE10"}'
```

**Expected**
- 3 × Sticker Set at 2.10 gives subtotal `6.30` and total `6.30`.
- 3 × Canvas Tote at 19.99 gives subtotal `59.97`. With coupon SAVE10 (10% off), the discount and total are valid money amounts with no more than two decimals, and discount + total = subtotal.

**Actual**
```
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{"subtotal":6.300000000000001,"discount":0,"total":6.300000000000001,"currency":"USD"}
```
```
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8

{"subtotal":59.97,"discount":5.997000000000001,"total":53.973,"currency":"USD"}
```
A client showing these values as received would display "Total: 6.300000000000001 USD". A total of 53.973 USD cannot be charged to a card.

**QA severity guess:** High. Customers see wrong-looking prices, and the amount to charge is not a valid money amount.

---

## Report 3: Receipt download returned a file that is not a receipt

**Steps to reproduce**
1. Download a receipt normally; this works:
   ```bash
   curl -i http://localhost:3000/receipts/r-1001.txt
   ```
2. While testing unusual receipt IDs, try this ID:
   ```bash
   curl -i "http://localhost:3000/receipts/..%2F..%2Fpackage.json"
   ```

**Expected**
- Step 1 returns receipt r-1001.
- Step 2 returns an error (`400` or `404` with `{"error": ...}`): `..%2F..%2Fpackage.json` is not a receipt ID.

**Actual**
Step 1 works:
```
HTTP/1.1 200 OK
content-type: text/plain; charset=utf-8

Order Desk - Receipt r-1001
Date: 2026-12-01
---------------------------------
2 x Desk Mug (MG-404)        24.00
1 x Field Notebook (BK-101)   4.50
---------------------------------
Total                        28.50 USD
Thank you for your order.
```
Step 2 returns `200 OK` with the contents of the application's own project file (first lines pasted, the response is 16 lines long):
```
HTTP/1.1 200 OK
content-type: text/plain; charset=utf-8

{
  "name": "hw4-order-desk",
  "version": "1.0.0",
  "description": "Order Desk mini REST API used as the target of the homework-4 agent pipeline",
  "private": true,
  "type": "module",
  ...
```
It looks like the receipt download can return files from the server that are not receipts. We did not try other IDs.

**QA severity guess:** High, possibly Critical. If other files on the server can be read this way, data could be exposed to anyone who can reach the API.
