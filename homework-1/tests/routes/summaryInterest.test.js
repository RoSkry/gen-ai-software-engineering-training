import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import * as store from '../../src/store/transactionStore.js';

const app = createApp({ rateLimit: false });
const post = async (body) => (await request(app).post('/transactions').send(body).expect(201)).body;

beforeEach(() => store.reset());

describe('GET /accounts/:accountId/summary (Task 4A)', () => {
  it('matches hand-computed totals; failed transactions count but add no money', async () => {
    await post({ toAccount: 'ACC-12345', amount: 1000, currency: 'USD', type: 'deposit' });
    await post({ toAccount: 'ACC-12345', amount: 200.75, currency: 'EUR', type: 'deposit' });
    await post({ fromAccount: 'ACC-12345', amount: 99.99, currency: 'USD', type: 'withdrawal' });
    await post({ fromAccount: 'ACC-12345', toAccount: 'ACC-67890', amount: 100.5, currency: 'USD', type: 'transfer' });
    const failed = await post({ fromAccount: 'ACC-12345', toAccount: 'ACC-67890', amount: 5000, currency: 'USD', type: 'transfer' });
    assert.equal(failed.status, 'failed');
    const last = await post({ fromAccount: 'ACC-67890', toAccount: 'ACC-12345', amount: 25, currency: 'USD', type: 'transfer' });

    const res = await request(app).get('/accounts/ACC-12345/summary');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      accountId: 'ACC-12345',
      transactionCount: 6,
      mostRecentTransactionDate: last.timestamp,
      totals: [
        { currency: 'EUR', totalDeposits: 200.75, totalWithdrawals: 0, totalTransfersIn: 0, totalTransfersOut: 0 },
        { currency: 'USD', totalDeposits: 1000, totalWithdrawals: 99.99, totalTransfersIn: 25, totalTransfersOut: 100.5 },
      ],
    });
  });

  it('account with only a failed transaction → count 1, no totals', async () => {
    const tx = await post({ fromAccount: 'ACC-12345', amount: 1, currency: 'USD', type: 'withdrawal' });
    const res = await request(app).get('/accounts/ACC-12345/summary');
    assert.deepEqual(res.body, {
      accountId: 'ACC-12345', transactionCount: 1, mostRecentTransactionDate: tx.timestamp, totals: [],
    });
  });

  it('unknown account → 404, malformed → 400', async () => {
    assert.equal((await request(app).get('/accounts/ACC-99999/summary')).status, 404);
    assert.equal((await request(app).get('/accounts/bad/summary')).status, 400);
  });
});

describe('GET /accounts/:accountId/interest (Task 4B)', () => {
  const interest = (accountId, qs) => request(app).get(`/accounts/${accountId}/interest${qs}`);

  it('plan example: 1000.00 × 0.05 × 30/365 = 4.11', async () => {
    await post({ toAccount: 'ACC-12345', amount: 1000, currency: 'USD', type: 'deposit' });
    const res = await interest('ACC-12345', '?rate=0.05&days=30');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      accountId: 'ACC-12345',
      rate: 0.05,
      days: 30,
      dayCountConvention: 'ACT/365',
      interest: [{ currency: 'USD', balance: 1000, interest: 4.11 }], // 4.1095… → 4.11
    });
  });

  it('rounds an exact half cent up: 0.73 × 0.5 × 5/365 = 0.005 → 0.01', async () => {
    await post({ toAccount: 'ACC-12345', amount: 0.73, currency: 'USD', type: 'deposit' });
    const res = await interest('ACC-12345', '?rate=0.5&days=5');
    assert.deepEqual(res.body.interest, [{ currency: 'USD', balance: 0.73, interest: 0.01 }]);
  });

  it('per currency; JPY rounds to whole yen; zero balance → 0', async () => {
    await post({ toAccount: 'ACC-12345', amount: 10000, currency: 'JPY', type: 'deposit' });
    await post({ toAccount: 'ACC-12345', amount: 50, currency: 'EUR', type: 'deposit' });
    await post({ fromAccount: 'ACC-12345', amount: 50, currency: 'EUR', type: 'withdrawal' });
    const res = await interest('ACC-12345', '?rate=0.05&days=30');
    assert.deepEqual(res.body.interest, [
      { currency: 'EUR', balance: 0, interest: 0 },
      { currency: 'JPY', balance: 10000, interest: 41 }, // 41.0958… → 41
    ]);
  });

  it('rate 0 and rate 1 are allowed', async () => {
    await post({ toAccount: 'ACC-12345', amount: 365, currency: 'USD', type: 'deposit' });
    assert.equal((await interest('ACC-12345', '?rate=0&days=30')).body.interest[0].interest, 0);
    assert.equal((await interest('ACC-12345', '?rate=1&days=1')).body.interest[0].interest, 1);
  });

  it('does not change the balance', async () => {
    await post({ toAccount: 'ACC-12345', amount: 1000, currency: 'USD', type: 'deposit' });
    await interest('ACC-12345', '?rate=0.05&days=30');
    const balance = await request(app).get('/accounts/ACC-12345/balance');
    assert.deepEqual(balance.body.balances, [{ currency: 'USD', amount: 1000 }]);
  });

  const invalid = [
    ['missing both', '', ['rate', 'days']],
    ['rate as percent', '?rate=5%25&days=30', ['rate']],
    ['rate above 1', '?rate=1.5&days=30', ['rate']],
    ['negative rate', '?rate=-0.05&days=30', ['rate']],
    ['exponent rate', '?rate=5e-2&days=30', ['rate']],
    ['7 decimal rate', '?rate=0.0000001&days=30', ['rate']],
    ['days 0', '?rate=0.05&days=0', ['days']],
    ['days above 3650', '?rate=0.05&days=3651', ['days']],
    ['fractional days', '?rate=0.05&days=1.5', ['days']],
    ['repeated rate', '?rate=0.05&rate=0.1&days=30', ['rate']],
  ];

  for (const [name, qs, fields] of invalid) {
    it(`${name} → 400`, async () => {
      await post({ toAccount: 'ACC-12345', amount: 1, currency: 'USD', type: 'deposit' });
      const res = await interest('ACC-12345', qs);
      assert.equal(res.status, 400);
      assert.deepEqual(res.body.details.map((d) => d.field), fields);
    });
  }

  it('unknown account → 404 (after params are valid)', async () => {
    assert.equal((await interest('ACC-99999', '?rate=0.05&days=30')).status, 404);
  });
});
