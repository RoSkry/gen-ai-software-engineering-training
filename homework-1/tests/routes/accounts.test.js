import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import * as store from '../../src/store/transactionStore.js';

const app = createApp({ rateLimit: false });
const post = (body) => request(app).post('/transactions').send(body).expect(201);
const balanceOf = (accountId) => request(app).get(`/accounts/${accountId}/balance`);

beforeEach(() => store.reset());

describe('GET /accounts/:accountId/balance', () => {
  it('reflects deposit, withdrawal and transfer per currency', async () => {
    await post({ toAccount: 'ACC-12345', amount: 1000, currency: 'USD', type: 'deposit' });
    await post({ toAccount: 'ACC-12345', amount: 200.75, currency: 'EUR', type: 'deposit' });
    await post({ toAccount: 'ACC-12345', amount: 5000, currency: 'JPY', type: 'deposit' });
    await post({ fromAccount: 'ACC-12345', amount: 99.99, currency: 'USD', type: 'withdrawal' });
    await post({ fromAccount: 'ACC-12345', toAccount: 'ACC-67890', amount: 100.5, currency: 'USD', type: 'transfer' });

    const sender = await balanceOf('ACC-12345');
    assert.equal(sender.status, 200);
    assert.deepEqual(sender.body, {
      accountId: 'ACC-12345',
      balances: [
        { currency: 'EUR', amount: 200.75 },
        { currency: 'JPY', amount: 5000 },
        { currency: 'USD', amount: 799.51 }, // 1000 - 99.99 - 100.50
      ],
    });

    const receiver = await balanceOf('ACC-67890');
    assert.deepEqual(receiver.body, { accountId: 'ACC-67890', balances: [{ currency: 'USD', amount: 100.5 }] });
  });

  it('sums cents exactly (0.10 + 0.20 = 0.30, not 0.30000000000000004)', async () => {
    await post({ toAccount: 'ACC-12345', amount: 0.1, currency: 'USD', type: 'deposit' });
    await post({ toAccount: 'ACC-12345', amount: 0.2, currency: 'USD', type: 'deposit' });
    const res = await balanceOf('ACC-12345');
    assert.deepEqual(res.body.balances, [{ currency: 'USD', amount: 0.3 }]);
  });

  it('account emptied to zero still lists the currency with 0', async () => {
    await post({ toAccount: 'ACC-12345', amount: 10, currency: 'USD', type: 'deposit' });
    await post({ fromAccount: 'ACC-12345', amount: 10, currency: 'USD', type: 'withdrawal' });
    const res = await balanceOf('ACC-12345');
    assert.deepEqual(res.body.balances, [{ currency: 'USD', amount: 0 }]);
  });

  it('well-formed but unknown account → 404', async () => {
    const res = await balanceOf('ACC-99999');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'Account ACC-99999 not found' });
  });

  it('malformed account id → 400 with details', async () => {
    const res = await balanceOf('12345');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, {
      error: 'Validation failed',
      details: [{ field: 'accountId', message: 'accountId must match the format ACC-XXXXX (X = letter or digit)' }],
    });
  });
});
