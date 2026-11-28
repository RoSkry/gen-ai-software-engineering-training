import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SEED_FILE, seedFromFile, seedTransactions } from '../src/seed.js';
import { getBalance } from '../src/services/accountService.js';
import * as store from '../src/store/transactionStore.js';

beforeEach(() => store.reset());

describe('seed: demo/sample-data.json', () => {
  it('every record is valid; only the intentional overdraft fails', () => {
    const created = seedFromFile();
    assert.equal(created.length, 11);
    assert.deepEqual(
      created.map((tx, i) => [i, tx.status]).filter(([, s]) => s === 'failed'),
      [[10, 'failed']],
    );
    assert.equal(created[10].failureReason, 'INSUFFICIENT_FUNDS');
  });

  it('balances match expectedBalancesAfterSeed documented in the file', () => {
    seedFromFile();
    const { expectedBalancesAfterSeed } = JSON.parse(readFileSync(DEFAULT_SEED_FILE, 'utf8'));
    for (const [accountId, expected] of Object.entries(expectedBalancesAfterSeed)) {
      const actual = Object.fromEntries(getBalance(accountId).balances.map((b) => [b.currency, b.amount]));
      assert.deepEqual(actual, expected, accountId);
    }
  });
});

describe('seed: seedTransactions', () => {
  it('reports which record is invalid', () => {
    assert.throws(
      () => seedTransactions([
        { toAccount: 'ACC-12345', amount: 1, currency: 'USD', type: 'deposit' },
        { toAccount: 'ACC-12345', amount: -1, currency: 'USD', type: 'deposit' },
      ]),
      /Seed record #1 is invalid: .*"field":"amount"/,
    );
  });
});
