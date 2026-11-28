import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import * as store from '../../src/store/transactionStore.js';

const app = createApp({ rateLimit: false });

/**
 * Fixture with fixed timestamps, inserted directly into the store
 * (the API always stamps the current server time).
 */
const FIXTURE = [
  { id: 't1', type: 'deposit',    fromAccount: null,        toAccount: 'ACC-12345', ts: '2023-12-31T23:59:59.999Z', status: 'completed' },
  { id: 't2', type: 'deposit',    fromAccount: null,        toAccount: 'ACC-12345', ts: '2024-01-01T00:00:00.000Z', status: 'completed' },
  { id: 't3', type: 'transfer',   fromAccount: 'ACC-12345', toAccount: 'ACC-67890', ts: '2024-01-15T12:00:00.000Z', status: 'completed' },
  { id: 't4', type: 'withdrawal', fromAccount: 'ACC-67890', toAccount: null,        ts: '2024-01-20T08:30:00.000Z', status: 'completed' },
  { id: 't5', type: 'transfer',   fromAccount: 'ACC-67890', toAccount: 'ACC-ABCDE', ts: '2024-01-31T23:59:59.999Z', status: 'failed' },
  { id: 't6', type: 'transfer',   fromAccount: 'ACC-ABCDE', toAccount: 'ACC-12345', ts: '2024-02-01T00:00:00.000Z', status: 'completed' },
];

beforeEach(() => {
  store.reset();
  for (const f of FIXTURE) {
    store.insert({
      id: f.id,
      fromAccount: f.fromAccount,
      toAccount: f.toAccount,
      amountMinor: 1000,
      currency: 'USD',
      type: f.type,
      timestamp: f.ts,
      status: f.status,
      failureReason: f.status === 'failed' ? 'INSUFFICIENT_FUNDS' : null,
    });
  }
});

async function idsFor(query) {
  const res = await request(app).get('/transactions').query(query);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.map((tx) => tx.id);
}

describe('GET /transactions: single filters', () => {
  it('no filters → everything, oldest first', async () => {
    assert.deepEqual(await idsFor({}), ['t1', 't2', 't3', 't4', 't5', 't6']);
  });

  it('accountId matches fromAccount OR toAccount', async () => {
    assert.deepEqual(await idsFor({ accountId: 'ACC-12345' }), ['t1', 't2', 't3', 't6']);
    assert.deepEqual(await idsFor({ accountId: 'ACC-67890' }), ['t3', 't4', 't5']);
  });

  it('type', async () => {
    assert.deepEqual(await idsFor({ type: 'transfer' }), ['t3', 't5', 't6']);
    assert.deepEqual(await idsFor({ type: 'withdrawal' }), ['t4']);
  });

  it('status', async () => {
    assert.deepEqual(await idsFor({ status: 'failed' }), ['t5']);
  });

  it('from is inclusive', async () => {
    assert.deepEqual(await idsFor({ from: '2024-01-01' }), ['t2', 't3', 't4', 't5', 't6']);
  });

  it('date-only to includes the whole day, up to 23:59:59.999', async () => {
    assert.deepEqual(await idsFor({ to: '2024-01-31' }), ['t1', 't2', 't3', 't4', 't5']);
  });

  it('TASKS.md range from=2024-01-01&to=2024-01-31 → all of January only', async () => {
    assert.deepEqual(await idsFor({ from: '2024-01-01', to: '2024-01-31' }), ['t2', 't3', 't4', 't5']);
  });

  it('datetime bounds are exact and inclusive', async () => {
    assert.deepEqual(
      await idsFor({ from: '2024-01-15T12:00:00Z', to: '2024-01-20T08:30:00Z' }),
      ['t3', 't4'],
    );
  });

  it('datetime with an offset is converted to UTC', async () => {
    // 2024-01-15T14:00:00+02:00 = 12:00Z → t3 included
    assert.deepEqual(await idsFor({ from: '2024-01-15T14:00:00+02:00', to: '2024-01-15T14:00:00+02:00' }), ['t3']);
  });
});

describe('GET /transactions: combined filters (AND)', () => {
  it('accountId + type', async () => {
    assert.deepEqual(await idsFor({ accountId: 'ACC-12345', type: 'transfer' }), ['t3', 't6']);
  });

  it('accountId + type + date range', async () => {
    assert.deepEqual(
      await idsFor({ accountId: 'ACC-12345', type: 'transfer', from: '2024-01-01', to: '2024-01-31' }),
      ['t3'],
    );
  });

  it('all five filters', async () => {
    assert.deepEqual(
      await idsFor({ accountId: 'ACC-67890', type: 'transfer', status: 'failed', from: '2024-01-31', to: '2024-01-31' }),
      ['t5'],
    );
  });

  it('no match → 200 []', async () => {
    assert.deepEqual(await idsFor({ accountId: 'ACC-ABCDE', type: 'deposit' }), []);
    assert.deepEqual(await idsFor({ accountId: 'ACC-ZZZZZ' }), []);
    assert.deepEqual(await idsFor({ from: '2030-01-01' }), []);
  });
});

describe('GET /transactions: invalid filters → 400', () => {
  const cases = [
    ['invalid type', '?type=refund', 'type'],
    ['malformed accountId', '?accountId=12345', 'accountId'],
    ['invalid date', '?from=2024-02-30', 'from'],
    ['date without timezone', '?to=2024-01-31T10:00:00', 'to'],
    ['from > to', '?from=2024-02-01&to=2024-01-31', 'from'],
    ['repeated parameter', '?type=deposit&type=transfer', 'type'],
  ];

  for (const [name, qs, field] of cases) {
    it(`${name} (${qs})`, async () => {
      const res = await request(app).get(`/transactions${qs}`);
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'Validation failed');
      assert.deepEqual(res.body.details.map((d) => d.field), [field]);
    });
  }

  it('unknown parameters are ignored', async () => {
    assert.deepEqual(await idsFor({ page: '2' }), ['t1', 't2', 't3', 't4', 't5', 't6']);
  });
});
