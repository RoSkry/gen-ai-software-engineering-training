import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express, { Router } from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { exportTransactionsHandler, getTransactionHandler } from '../../src/routes/transactions.js';
import * as store from '../../src/store/transactionStore.js';

const app = createApp({ rateLimit: false });
const HEADER = 'id,fromAccount,toAccount,amount,currency,type,timestamp,status,failureReason';

const post = async (body) => (await request(app).post('/transactions').send(body).expect(201)).body;
const lines = (text) => text.split('\r\n');

beforeEach(() => store.reset());

describe('GET /transactions/export (Task 4C)', () => {
  it('returns CSV with header, exact amounts, empty cells for null', async () => {
    const dep = await post({ toAccount: 'ACC-12345', amount: 100.5, currency: 'USD', type: 'deposit' });
    const jpy = await post({ toAccount: 'ACC-12345', amount: 5000, currency: 'JPY', type: 'deposit' });
    const fail = await post({ fromAccount: 'ACC-12345', amount: 999, currency: 'USD', type: 'withdrawal' });

    const res = await request(app).get('/transactions/export?format=csv');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/csv; charset=utf-8');
    assert.equal(res.headers['content-disposition'], 'attachment; filename=transactions.csv');
    assert.deepEqual(lines(res.text), [
      HEADER,
      `${dep.id},,ACC-12345,100.50,USD,deposit,${dep.timestamp},completed,`,
      `${jpy.id},,ACC-12345,5000,JPY,deposit,${jpy.timestamp},completed,`,
      `${fail.id},ACC-12345,,999.00,USD,withdrawal,${fail.timestamp},failed,INSUFFICIENT_FUNDS`,
      '', // trailing CRLF
    ]);
  });

  it('format is optional (defaults to csv)', async () => {
    const res = await request(app).get('/transactions/export');
    assert.equal(res.status, 200);
    assert.equal(res.text, `${HEADER}\r\n`);
  });

  it('applies the same filters as GET /transactions', async () => {
    await post({ toAccount: 'ACC-12345', amount: 10, currency: 'USD', type: 'deposit' });
    const other = await post({ toAccount: 'ACC-67890', amount: 20, currency: 'USD', type: 'deposit' });
    const res = await request(app).get('/transactions/export?format=csv&accountId=ACC-67890&type=deposit');
    assert.equal(res.status, 200);
    const rows = lines(res.text).slice(1, -1);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].startsWith(other.id));
  });

  it('unsupported format and invalid filters → one 400 with all errors', async () => {
    const res = await request(app).get('/transactions/export?format=xml&type=refund');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details.map((d) => d.field), ['type', 'format']);
  });

  it('CSV injection guard applies end to end', async () => {
    // Every API field is validated, so a formula cannot get in through POST today;
    // insert a hostile record directly to prove the export would still neutralise it.
    store.insert({
      id: '=HYPERLINK("http://evil.example","x")', fromAccount: null, toAccount: 'ACC-12345',
      amountMinor: 100, currency: 'USD', type: 'deposit', timestamp: '2024-01-01T00:00:00.000Z',
      status: 'completed', failureReason: null,
    });
    const res = await request(app).get('/transactions/export');
    assert.ok(
      lines(res.text)[1].startsWith(`"'=HYPERLINK(""http://evil.example"",""x"")",`),
      lines(res.text)[1],
    );
  });
});

describe('route order: /transactions/export must be registered before /transactions/:id', () => {
  it('with the real router, /export reaches the export handler', async () => {
    const res = await request(app).get('/transactions/export');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
  });

  it('PROOF: with /:id registered first, "export" is treated as an id → 404', async () => {
    const wrongOrder = Router();
    wrongOrder.get('/:id', getTransactionHandler);          // matches "export" first…
    wrongOrder.get('/export', exportTransactionsHandler);   // …so this is never reached
    const broken = express().use('/transactions', wrongOrder).use(errorHandler);

    const res = await request(broken).get('/transactions/export');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'Transaction export not found' });
  });
});
