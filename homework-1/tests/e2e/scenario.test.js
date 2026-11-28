/**
 * End-to-end scenario: one story through every endpoint, against the app as
 * shipped (default config, rate limiter ON), checking that the numbers agree
 * across balance, summary, list, export and interest.
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import * as store from '../../src/store/transactionStore.js';

const ALICE = 'ACC-ALICE';
const BOB = 'ACC-BOB01';
const CAROL = 'ACC-CAROL';

describe('E2E: a day at the bank', () => {
  const app = createApp(); // production defaults: 100 req/min/IP
  const created = {};

  const post = async (key, body) => {
    const res = await request(app).post('/transactions').send(body);
    assert.equal(res.status, 201, `${key}: ${JSON.stringify(res.body)}`);
    created[key] = res.body;
    return res.body;
  };
  const get = async (path, status = 200) => {
    const res = await request(app).get(path);
    assert.equal(res.status, status, `${path}: ${res.text}`);
    return res;
  };

  before(async () => {
    store.reset();
    await post('aliceUsd', { toAccount: ALICE, amount: 1000, currency: 'USD', type: 'deposit' });
    await post('aliceEur', { toAccount: ALICE, amount: 500, currency: 'EUR', type: 'deposit' });
    await post('bobUsd', { toAccount: BOB, amount: 200, currency: 'USD', type: 'deposit' });
    await post('carolJpy', { toAccount: CAROL, amount: 10000, currency: 'JPY', type: 'deposit' });
    await post('aliceToBob', { fromAccount: ALICE, toAccount: BOB, amount: 250.25, currency: 'USD', type: 'transfer' });
    await post('bobEmpties', { fromAccount: BOB, amount: 450.25, currency: 'USD', type: 'withdrawal' });
    await post('bobOverdraft', { fromAccount: BOB, amount: 0.01, currency: 'USD', type: 'withdrawal' });
    await post('aliceToCarol', { fromAccount: ALICE, toAccount: CAROL, amount: 100, currency: 'EUR', type: 'transfer' });
    await post('carolOverdraft', { fromAccount: CAROL, toAccount: ALICE, amount: 600, currency: 'EUR', type: 'transfer' });
  });

  it('statuses: overdrafts are stored as failed, everything else completed', () => {
    const failed = Object.entries(created).filter(([, tx]) => tx.status === 'failed').map(([k]) => k);
    assert.deepEqual(failed, ['bobOverdraft', 'carolOverdraft']);
    assert.ok(Object.values(created).every((tx) =>
      tx.status === 'completed' ? tx.failureReason === null : tx.failureReason === 'INSUFFICIENT_FUNDS'));
  });

  it('an invalid request is rejected and changes nothing', async () => {
    const before = (await get('/transactions')).body.length;
    const res = await request(app).post('/transactions').send({ id: 'x', toAccount: ALICE, amount: 1.001, currency: 'usd', type: 'deposit' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details.map((d) => d.field), ['id', 'amount', 'currency']);
    assert.equal((await get('/transactions')).body.length, before);
  });

  it('balances are exact per currency', async () => {
    assert.deepEqual((await get(`/accounts/${ALICE}/balance`)).body.balances, [
      { currency: 'EUR', amount: 400 },
      { currency: 'USD', amount: 749.75 },
    ]);
    assert.deepEqual((await get(`/accounts/${BOB}/balance`)).body.balances, [{ currency: 'USD', amount: 0 }]);
    assert.deepEqual((await get(`/accounts/${CAROL}/balance`)).body.balances, [
      { currency: 'EUR', amount: 100 },
      { currency: 'JPY', amount: 10000 },
    ]);
  });

  it('money is conserved: Σ balances = Σ completed deposits − Σ completed withdrawals, per currency', async () => {
    const all = (await get('/transactions?status=completed')).body;
    const expected = {};
    for (const tx of all) {
      const sign = tx.type === 'deposit' ? 1 : tx.type === 'withdrawal' ? -1 : 0;
      expected[tx.currency] = (expected[tx.currency] ?? 0) + sign * Math.round(tx.amount * 100);
    }
    const actual = {};
    for (const id of [ALICE, BOB, CAROL]) {
      for (const b of (await get(`/accounts/${id}/balance`)).body.balances) {
        actual[b.currency] = (actual[b.currency] ?? 0) + Math.round(b.amount * 100);
      }
    }
    assert.deepEqual(actual, expected);
  });

  it('summary agrees with balance: deposits − withdrawals + transfersIn − transfersOut', async () => {
    for (const id of [ALICE, BOB, CAROL]) {
      const { totals } = (await get(`/accounts/${id}/summary`)).body;
      const balances = (await get(`/accounts/${id}/balance`)).body.balances;
      for (const t of totals) {
        const net = Math.round((t.totalDeposits - t.totalWithdrawals + t.totalTransfersIn - t.totalTransfersOut) * 100);
        const balance = balances.find((b) => b.currency === t.currency);
        assert.equal(net, Math.round(balance.amount * 100), `${id} ${t.currency}`);
      }
    }
  });

  it("Bob's summary in detail", async () => {
    assert.deepEqual((await get(`/accounts/${BOB}/summary`)).body, {
      accountId: BOB,
      transactionCount: 4, // deposit, transfer in, withdrawal, failed withdrawal
      mostRecentTransactionDate: created.bobOverdraft.timestamp,
      totals: [{ currency: 'USD', totalDeposits: 200, totalWithdrawals: 450.25, totalTransfersIn: 250.25, totalTransfersOut: 0 }],
    });
  });

  it('filters: by account, status, and combined', async () => {
    const ids = async (qs) => (await get(`/transactions${qs}`)).body.map((tx) => tx.id);
    assert.deepEqual(await ids(`?accountId=${BOB}`),
      [created.bobUsd.id, created.aliceToBob.id, created.bobEmpties.id, created.bobOverdraft.id]);
    assert.deepEqual(await ids('?status=failed'), [created.bobOverdraft.id, created.carolOverdraft.id]);
    assert.deepEqual(await ids(`?accountId=${ALICE}&type=transfer&status=completed`),
      [created.aliceToBob.id, created.aliceToCarol.id]);
    const today = created.aliceUsd.timestamp.slice(0, 10);
    assert.equal((await ids(`?from=${today}&to=${today}`)).length, 9);
  });

  it('a failed transaction is retrievable by id', async () => {
    assert.deepEqual((await get(`/transactions/${created.carolOverdraft.id}`)).body, created.carolOverdraft);
  });

  it('export has the same rows as the filtered list', async () => {
    const list = (await get(`/transactions?accountId=${BOB}`)).body;
    const csv = (await get(`/transactions/export?format=csv&accountId=${BOB}`)).text.split('\r\n').filter(Boolean);
    assert.equal(csv.length, list.length + 1);
    assert.deepEqual(csv.slice(1).map((line) => line.split(',')[0]), list.map((tx) => tx.id));
    assert.match(csv[3], /,450\.25,USD,withdrawal,/);
  });

  it('interest on the final balances, one year at 5%', async () => {
    assert.deepEqual((await get(`/accounts/${ALICE}/interest?rate=0.05&days=365`)).body.interest, [
      { currency: 'EUR', balance: 400, interest: 20 },
      { currency: 'USD', balance: 749.75, interest: 37.49 }, // 37.4875 → 37.49
    ]);
  });

  it('errors: unknown ids and accounts → 404, malformed → 400', async () => {
    await get('/transactions/does-not-exist', 404);
    await get('/accounts/ACC-NOONE/balance', 404);
    await get('/accounts/ACC-NOONE/summary', 404);
    await get('/accounts/ACC-NOONE/interest?rate=0.05&days=1', 404);
    await get('/accounts/alice/balance', 400);
  });

  it('responses never leak internal fields; rate-limit headers are present', async () => {
    const res = await get('/transactions');
    assert.ok(res.body.every((tx) => !('amountMinor' in tx)));
    assert.equal(res.headers['ratelimit-limit'], '100');
    assert.ok(Number(res.headers['ratelimit-remaining']) < 100);
  });
});

describe('E2E: concurrent withdrawals cannot overdraw an account', () => {
  it('25 parallel 10 USD withdrawals from 100 USD → exactly 10 succeed, balance 0', async () => {
    store.reset();
    const app = createApp({ rateLimit: false });
    await request(app).post('/transactions').send({ toAccount: 'ACC-RACE1', amount: 100, currency: 'USD', type: 'deposit' }).expect(201);

    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        request(app).post('/transactions').send({ fromAccount: 'ACC-RACE1', amount: 10, currency: 'USD', type: 'withdrawal' })),
    );

    assert.ok(results.every((r) => r.status === 201));
    const statuses = results.map((r) => r.body.status);
    assert.equal(statuses.filter((s) => s === 'completed').length, 10);
    assert.equal(statuses.filter((s) => s === 'failed').length, 15);

    const balance = await request(app).get('/accounts/ACC-RACE1/balance');
    assert.deepEqual(balance.body.balances, [{ currency: 'USD', amount: 0 }]);
  });
});
