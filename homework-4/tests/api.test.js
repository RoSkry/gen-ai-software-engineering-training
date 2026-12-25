import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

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

test('GET /health reports ok', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  }));

test('GET /products lists the catalog', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/products`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total, 6);
    assert.equal(body.items.length, 6);
  }));

test('POST /orders/quote returns a quote', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/orders/quote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ sku: 'MG-404', qty: 2 }] }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total, 24);
  }));

test('POST /orders/quote rejects invalid JSON', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/orders/quote`, { method: 'POST', body: '{not json' });
    assert.equal(res.status, 400);
  }));

test('POST /orders/quote rejects an empty item list', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/orders/quote`, { method: 'POST', body: '{"items":[]}' });
    assert.equal(res.status, 400);
  }));

test('GET /receipts/:id returns a stored receipt', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/receipts/r-1001.txt`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Receipt r-1001/);
  }));

test('GET /receipts/:id returns 404 for an unknown receipt', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/receipts/r-9999.txt`);
    assert.equal(res.status, 404);
  }));

test('unknown routes return 404', () =>
  withServer(async (base) => {
    const res = await fetch(`${base}/nope`);
    assert.equal(res.status, 404);
  }));
