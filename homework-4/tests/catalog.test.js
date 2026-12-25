import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listProducts, quoteOrder, QuoteError } from '../src/catalog.js';

test('listProducts returns the whole catalog with default paging', () => {
  const result = listProducts();
  assert.equal(result.page, 1);
  assert.equal(result.limit, 10);
  assert.equal(result.total, 6);
  assert.equal(result.items.length, 6);
  assert.equal(result.items[0].sku, 'BK-101');
});

test('quoteOrder totals items without a coupon', () => {
  const quote = quoteOrder([{ sku: 'MG-404', qty: 2 }]);
  assert.deepEqual(quote, { subtotal: 24, discount: 0, total: 24, currency: 'USD' });
});

test('quoteOrder applies a percentage coupon', () => {
  const quote = quoteOrder([{ sku: 'MG-404', qty: 5 }], 'SAVE10');
  assert.equal(quote.subtotal, 60);
  assert.equal(quote.discount, 6);
  assert.equal(quote.total, 54);
});

test('quoteOrder rejects an unknown sku', () => {
  assert.throws(() => quoteOrder([{ sku: 'XX-000', qty: 1 }]), QuoteError);
});

test('quoteOrder rejects a non-positive or fractional quantity', () => {
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 0 }]), QuoteError);
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 1.5 }]), QuoteError);
});

test('quoteOrder rejects an unknown coupon', () => {
  assert.throws(() => quoteOrder([{ sku: 'MG-404', qty: 1 }], 'FREE100'), QuoteError);
});
