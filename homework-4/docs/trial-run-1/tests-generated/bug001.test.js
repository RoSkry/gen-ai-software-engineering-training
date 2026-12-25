import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listProducts, quoteOrder, QuoteError } from '../../src/catalog.js';
import * as receipts from '../../src/receipts.js';
import { createServer } from '../../src/server.js';

async function withServer(fn) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// ---------- D1: pagination (C1) ----------

test('[D1] page 1 with limit 2 returns 2 items', () => {
  const r = listProducts(1, 2);
  assert.deepEqual(r.items.map((p) => p.sku), ['BK-101', 'PN-202']);
});

test('[D1] page 2 and page 3 with limit 2 return 2 items each, no gaps', () => {
  assert.deepEqual(listProducts(2, 2).items.map((p) => p.sku), ['BG-303', 'MG-404']);
  assert.deepEqual(listProducts(3, 2).items.map((p) => p.sku), ['LP-505', 'ST-606']);
});

test('[D1] limit 1 returns exactly one item', () => {
  const r = listProducts(2, 1);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].sku, 'PN-202');
});

test('[D1] page beyond the end returns empty items', () => {
  const r = listProducts(4, 2);
  assert.deepEqual(r.items, []);
  assert.equal(r.total, 6);
});

test('[D1] default arguments return all 6 products', () => {
  const r = listProducts();
  assert.equal(r.items.length, 6);
  assert.equal(r.limit, 10);
});

test('[D1] GET /products?page=1&limit=2 returns 2 items over HTTP', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/products?page=1&limit=2`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.items.length, 2);
    assert.equal(body.total, 6);
  });
});

// ---------- D2: money in cents (C2) ----------

test('[D2] 3 x ST-606 gives subtotal 6.3 without float noise', () => {
  assert.deepEqual(quoteOrder([{ sku: 'ST-606', qty: 3 }]), {
    subtotal: 6.3,
    discount: 0,
    total: 6.3,
    currency: 'USD',
  });
});

test('[D2] 3 x BG-303 with SAVE10 rounds the discount to cents', () => {
  assert.deepEqual(quoteOrder([{ sku: 'BG-303', qty: 3 }], 'SAVE10'), {
    subtotal: 59.97,
    discount: 6,
    total: 53.97,
    currency: 'USD',
  });
});

test('[D2] WELCOME5 discount is rounded to whole cents', () => {
  const q = quoteOrder([{ sku: 'BG-303', qty: 3 }], 'WELCOME5');
  assert.equal(q.discount, 3);
  assert.equal(q.total, 56.97);
});

test('[D2] discount that is an exact cent amount is kept', () => {
  const q = quoteOrder([{ sku: 'BK-101', qty: 1 }], 'SAVE10');
  assert.equal(q.subtotal, 4.5);
  assert.equal(q.discount, 0.45);
  assert.equal(q.total, 4.05);
});

test('[D2] multiple items are summed in cents', () => {
  const q = quoteOrder([
    { sku: 'PN-202', qty: 1 },
    { sku: 'ST-606', qty: 1 },
  ]);
  assert.equal(q.subtotal, 5.35);
  assert.equal(q.total, 5.35);
});

test('[D2] invalid input still throws QuoteError', () => {
  assert.throws(() => quoteOrder([{ sku: 'NOPE', qty: 1 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'BK-101', qty: 0 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'BK-101', qty: 101 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'BK-101', qty: 1.5 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'BK-101', qty: 1 }], 'BOGUS'), QuoteError);
});

test('[D2] POST /orders/quote returns cent-exact JSON', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/orders/quote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ sku: 'ST-606', qty: 3 }] }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      subtotal: 6.3,
      discount: 0,
      total: 6.3,
      currency: 'USD',
    });
  });
});

// ---------- D3: receipt path traversal (C3, C4, C5) ----------

test('[D3] isValidReceiptId accepts only r-<digits>.txt', () => {
  assert.equal(receipts.isValidReceiptId('r-1001.txt'), true);
  assert.equal(receipts.isValidReceiptId('r-1.txt'), true);
  assert.equal(receipts.isValidReceiptId('r-1234567890.txt'), true);
});

test('[D3] isValidReceiptId rejects traversal, odd names and non-strings', () => {
  const bad = [
    '',
    '../package.json',
    '..\\..\\package.json',
    '..%2F..%2Fpackage.json',
    'r-1001.txt/..',
    'r-1001.txt\n',
    'r-.txt',
    'r-12345678901.txt',
    'R-1001.txt',
    'r-1001.TXT',
    'r-1001.txt.bak',
  ];
  for (const id of bad) assert.equal(receipts.isValidReceiptId(id), false, JSON.stringify(id));
  for (const id of [undefined, null, 42, {}, ['r-1001.txt']]) {
    assert.equal(receipts.isValidReceiptId(id), false);
  }
});

test('[D3] readReceipt returns null for traversal ids instead of file contents', async () => {
  assert.equal(await receipts.readReceipt('../package.json'), null);
  assert.equal(await receipts.readReceipt('..%2F..%2Fpackage.json'), null);
  assert.equal(await receipts.readReceipt('..\\..\\package.json'), null);
  assert.equal(await receipts.readReceipt(undefined), null);
});

test('[D3] readReceipt returns text for an existing receipt and null for a missing one', async () => {
  const text = await receipts.readReceipt('r-1001.txt');
  assert.equal(typeof text, 'string');
  assert.ok(text.length > 0);
  assert.equal(await receipts.readReceipt('r-9999.txt'), null);
});

test('[D3] GET /receipts/..%2F..%2Fpackage.json returns 400, not file contents', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/receipts/..%2F..%2Fpackage.json`);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'invalid receipt id' });
  });
});

test('[D3] encoded and backslash traversal variants return 400', async () => {
  await withServer(async (base) => {
    for (const p of ['..%5C..%5Cpackage.json', '%2e%2e%2f%2e%2e%2fpackage.json']) {
      const res = await fetch(`${base}/receipts/${p}`);
      assert.equal(res.status, 400, p);
      assert.deepEqual(await res.json(), { error: 'invalid receipt id' });
    }
  });
});

test('[D3] malformed percent-encoding returns 400, not 500', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/receipts/%E0`);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'invalid receipt id' });
  });
});

test('[D3] empty receipt id returns 400', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/receipts/`);
    assert.equal(res.status, 400);
  });
});

test('[D3] valid receipt returns 200 text/plain; unknown valid id returns 404', async () => {
  await withServer(async (base) => {
    const ok = await fetch(`${base}/receipts/r-1001.txt`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type'), /^text\/plain/);
    assert.ok((await ok.text()).length > 0);

    const missing = await fetch(`${base}/receipts/r-9999.txt`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'receipt not found' });
  });
});
