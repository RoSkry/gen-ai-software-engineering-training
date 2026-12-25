import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listProducts, quoteOrder, QuoteError } from '../../src/catalog.js';
import { readReceipt } from '../../src/receipts.js';
import { createServer } from '../../src/server.js';

async function withServer(fn) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// ---- D1: pagination ----
test('[D1] page 1 with limit 2 returns exactly 2 items', () => {
  const r = listProducts(1, 2);
  assert.deepEqual(r.items.map((p) => p.sku), ['BK-101', 'PN-202']);
});

test('[D1] page 2 and 3 with limit 2 return 2 items each, no skipped products', () => {
  assert.deepEqual(listProducts(2, 2).items.map((p) => p.sku), ['BG-303', 'MG-404']);
  assert.deepEqual(listProducts(3, 2).items.map((p) => p.sku), ['LP-505', 'ST-606']);
});

test('[D1] limit 1 returns one item', () => {
  assert.equal(listProducts(1, 1).items.length, 1);
});

test('[D1] default arguments return all 6 products with limit 10', () => {
  const r = listProducts();
  assert.equal(r.items.length, 6);
  assert.equal(r.limit, 10);
  assert.equal(r.total, 6);
});

test('[D1] page beyond the end returns an empty list', () => {
  assert.deepEqual(listProducts(4, 2).items, []);
});

test('[D1] GET /products?page=1&limit=2 returns 2 items over HTTP', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/products?page=1&limit=2`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.items.length, 2);
  }));

// ---- D2: quote amounts ----
test('[D2] 3 x Sticker Set has an exact subtotal of 6.3', () => {
  const q = quoteOrder([{ sku: 'ST-606', qty: 3 }]);
  assert.deepEqual(q, { subtotal: 6.3, discount: 0, total: 6.3, currency: 'USD' });
});

test('[D2] SAVE10 discount is rounded to the cent', () => {
  const q = quoteOrder([{ sku: 'BG-303', qty: 3 }], 'SAVE10');
  assert.deepEqual(q, { subtotal: 59.97, discount: 6, total: 53.97, currency: 'USD' });
});

test('[D2] WELCOME5 discount is rounded to the cent', () => {
  // 1999 cents * 5% = 99.95 -> 100 cents
  const q = quoteOrder([{ sku: 'BG-303', qty: 1 }], 'WELCOME5');
  assert.deepEqual(q, { subtotal: 19.99, discount: 1, total: 18.99, currency: 'USD' });
});

test('[D2] unknown sku, bad quantity and unknown coupon throw QuoteError', () => {
  assert.throws(() => quoteOrder([{ sku: 'NOPE', qty: 1 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 0 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 101 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 1.5 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 1 }], 'BOGUS'), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 1 }], 'toString'), QuoteError);
});

test('[D2] quantity boundaries 1 and 100 are accepted', () => {
  assert.equal(quoteOrder([{ sku: 'MG-404', qty: 1 }]).total, 12);
  assert.equal(quoteOrder([{ sku: 'MG-404', qty: 100 }]).total, 1200);
});

test('[D2] POST /orders/quote returns exact amounts over HTTP', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/orders/quote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ sku: 'ST-606', qty: 3 }] }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.subtotal, 6.3);
    assert.equal(body.total, 6.3);
  }));

// ---- D3: receipt path traversal ----
test('[D3] readReceipt rejects ../ traversal to package.json', async () => {
  assert.equal(await readReceipt('../../package.json'), null);
});

test('[D3] readReceipt rejects traversal to source files and backslash variants', async () => {
  assert.equal(await readReceipt('../../src/server.js'), null);
  assert.equal(await readReceipt('..\\..\\package.json'), null);
  assert.equal(await readReceipt('%2E%2E%2F%2E%2E%2Fpackage.json'), null);
});

test('[D3] readReceipt rejects ids outside the allowlist pattern', async () => {
  assert.equal(await readReceipt('r-1001.txt\0'), null);
  assert.equal(await readReceipt('r-.txt'), null);
  assert.equal(await readReceipt('r-1234567890123.txt'), null);
  assert.equal(await readReceipt('R-1001.txt'), null);
  assert.equal(await readReceipt(''), null);
});

test('[D3] readReceipt rejects non-string ids', async () => {
  assert.equal(await readReceipt(undefined), null);
  assert.equal(await readReceipt(null), null);
  assert.equal(await readReceipt(1001), null);
});

test('[D3] readReceipt returns null for a valid but missing receipt', async () => {
  assert.equal(await readReceipt('r-9999.txt'), null);
});

test('[D3] readReceipt still returns a stored receipt', async () => {
  const text = await readReceipt('r-1001.txt');
  assert.match(text, /Receipt r-1001/);
});

test('[D3] GET /receipts/..%2F..%2Fpackage.json returns 404 JSON', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/receipts/..%2F..%2Fpackage.json`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'receipt not found' });
  }));

test('[D3] GET /receipts with malformed percent-encoding does not return 500', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/receipts/%E0%A4%A`);
    assert.equal(res.status, 404);
  }));
