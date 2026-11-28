import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isValidAccountId, validateTransactionInput } from '../../src/validators/transactionValidator.js';

const validTransfer = Object.freeze({
  fromAccount: 'ACC-12345',
  toAccount: 'ACC-67890',
  amount: 100.5,
  currency: 'USD',
  type: 'transfer',
});

/** Validates `body` and returns { field: message } for easy assertions. */
function errorsOf(body) {
  const { errors } = validateTransactionInput(body);
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

const withChanges = (changes) => ({ ...validTransfer, ...changes });

describe('validator: valid input', () => {
  it('accepts the TASKS.md sample transfer and normalises it', () => {
    const { errors, value } = validateTransactionInput(validTransfer);
    assert.deepEqual(errors, []);
    assert.deepEqual(value, { ...validTransfer });
  });

  it('accepts a deposit with only toAccount (fromAccount → null)', () => {
    const { errors, value } = validateTransactionInput({
      toAccount: 'ACC-12345', amount: 50, currency: 'EUR', type: 'deposit',
    });
    assert.deepEqual(errors, []);
    assert.equal(value.fromAccount, null);
  });

  it('accepts a withdrawal with only fromAccount, explicit null toAccount allowed', () => {
    const { errors, value } = validateTransactionInput({
      fromAccount: 'ACC-12345', toAccount: null, amount: 20, currency: 'GBP', type: 'withdrawal',
    });
    assert.deepEqual(errors, []);
    assert.equal(value.toAccount, null);
  });

  it('accepts a whole JPY amount', () => {
    assert.deepEqual(errorsOf(withChanges({ amount: 5000, currency: 'JPY' })), {});
  });

  it('ignores unknown fields and drops them from the value', () => {
    const { errors, value } = validateTransactionInput(withChanges({ note: 'rent', foo: 1 }));
    assert.deepEqual(errors, []);
    assert.equal('note' in value, false);
  });
});

describe('validator: amount', () => {
  const cases = [
    ['zero', 0, 'Amount must be a positive number'],
    ['negative', -10, 'Amount must be a positive number'],
    ['negative zero', -0, 'Amount must be a positive number'],
    ['string', '100.50', 'Amount must be a positive number'],
    ['boolean', true, 'Amount must be a positive number'],
    ['NaN', NaN, 'Amount must be a positive number'],
    ['Infinity', Infinity, 'Amount must be a positive number'],
    ['missing', undefined, 'Amount is required'],
    ['null', null, 'Amount is required'],
    ['3 decimals', 10.123, 'Amount must have at most 2 decimal places'],
    ['tiny exponent form', 1e-7, 'Amount must have at most 2 decimal places'],
    ['above the cap', 1_000_000_000.01, 'Amount must not exceed 1000000000'],
  ];

  for (const [name, amount, message] of cases) {
    it(`${name} → "${message}"`, () => {
      assert.deepEqual(errorsOf(withChanges({ amount })), { amount: message });
    });
  }

  it('accepts exactly the cap and 2 decimals', () => {
    assert.deepEqual(errorsOf(withChanges({ amount: 1_000_000_000 })), {});
    assert.deepEqual(errorsOf(withChanges({ amount: 0.01 })), {});
  });

  it('JPY amount with decimals → whole-number error', () => {
    assert.deepEqual(errorsOf(withChanges({ amount: 100.5, currency: 'JPY' })), {
      amount: 'Amount must be a whole number for JPY',
    });
  });

  it('invalid currency + amount valid under the default 2 decimals → only the currency error', () => {
    const errors = errorsOf(withChanges({ amount: 10.5, currency: 'XYZ' }));
    assert.equal(errors.amount, undefined);
    assert.ok(errors.currency);
  });

  it('invalid currency + amount with 3 decimals → both amount and currency errors', () => {
    assert.deepEqual(errorsOf(withChanges({ amount: 1.234, currency: 'XYZ' })), {
      amount: 'Amount must have at most 2 decimal places',
      currency: 'Invalid currency code: must be an uppercase ISO 4217 code such as USD, EUR or JPY',
    });
  });
});

describe('validator: currency', () => {
  const message = 'Invalid currency code: must be an uppercase ISO 4217 code such as USD, EUR or JPY';
  for (const currency of ['usd', 'XYZ', 'US', 123]) {
    it(`${JSON.stringify(currency)} → invalid`, () => {
      assert.deepEqual(errorsOf(withChanges({ currency })), { currency: message });
    });
  }
  it('missing → required', () => {
    assert.deepEqual(errorsOf(withChanges({ currency: undefined })), { currency: 'Currency is required' });
  });
});

describe('validator: account format', () => {
  it('isValidAccountId', () => {
    for (const ok of ['ACC-12345', 'ACC-ABCDE', 'ACC-a1B2c']) assert.equal(isValidAccountId(ok), true, ok);
    for (const bad of ['ACC-1234', 'ACC-123456', 'acc-12345', 'ACC_12345', 'ACC-12 45', ' ACC-12345', 'ACC-1234!', 12345, null]) {
      assert.equal(isValidAccountId(bad), false, String(bad));
    }
  });

  it('bad fromAccount and toAccount are both reported', () => {
    assert.deepEqual(errorsOf(withChanges({ fromAccount: 'ACC-1', toAccount: 'XYZ-12345' })), {
      fromAccount: 'fromAccount must match the format ACC-XXXXX (X = letter or digit)',
      toAccount: 'toAccount must match the format ACC-XXXXX (X = letter or digit)',
    });
  });
});

describe('validator: type and per-type account rules', () => {
  it('missing type → required', () => {
    assert.deepEqual(errorsOf(withChanges({ type: undefined })), { type: 'Type is required' });
  });

  it('unknown type → enum message, account format still checked', () => {
    assert.deepEqual(errorsOf(withChanges({ type: 'refund', fromAccount: 'bad' })), {
      type: 'Type must be one of: deposit, withdrawal, transfer',
      fromAccount: 'fromAccount must match the format ACC-XXXXX (X = letter or digit)',
    });
  });

  it('deposit: toAccount required, fromAccount forbidden', () => {
    assert.deepEqual(errorsOf({ fromAccount: 'ACC-12345', amount: 1, currency: 'USD', type: 'deposit' }), {
      fromAccount: 'fromAccount must not be set for a deposit',
      toAccount: 'toAccount is required for a deposit',
    });
  });

  it('withdrawal: fromAccount required, toAccount forbidden', () => {
    assert.deepEqual(errorsOf({ toAccount: 'ACC-12345', amount: 1, currency: 'USD', type: 'withdrawal' }), {
      fromAccount: 'fromAccount is required for a withdrawal',
      toAccount: 'toAccount must not be set for a withdrawal',
    });
  });

  it('transfer: both accounts required', () => {
    assert.deepEqual(errorsOf({ amount: 1, currency: 'USD', type: 'transfer' }), {
      fromAccount: 'fromAccount is required for a transfer',
      toAccount: 'toAccount is required for a transfer',
    });
  });

  it('transfer: fromAccount and toAccount must differ', () => {
    assert.deepEqual(errorsOf(withChanges({ toAccount: 'ACC-12345' })), {
      toAccount: 'toAccount must be different from fromAccount',
    });
  });
});

describe('validator: server-owned fields', () => {
  for (const field of ['id', 'timestamp', 'status']) {
    it(`${field} → 400 message`, () => {
      assert.deepEqual(errorsOf(withChanges({ [field]: 'x' })), {
        [field]: `${field} is generated by the server and cannot be set`,
      });
    });
  }

  it('is rejected even when the value is null', () => {
    assert.deepEqual(errorsOf(withChanges({ status: null })), {
      status: 'status is generated by the server and cannot be set',
    });
  });
});

describe('validator: collects all errors', () => {
  it('reports every failing field in one response, like the TASKS.md example', () => {
    const { errors, value } = validateTransactionInput({
      id: 'abc',
      fromAccount: 'ACC-1',
      toAccount: 'ACC-67890',
      amount: -5,
      currency: 'usd',
      type: 'transfer',
    });
    assert.equal(value, null);
    assert.deepEqual(errors.map((e) => e.field), ['id', 'fromAccount', 'amount', 'currency']);
  });

  it('empty object → all required fields reported', () => {
    assert.deepEqual(Object.keys(errorsOf({})), ['type', 'amount', 'currency']);
  });

  for (const body of [undefined, null, 'text', 42, [validTransfer]]) {
    it(`non-object body ${JSON.stringify(body)} → body error`, () => {
      assert.deepEqual(errorsOf(body), { body: 'Request body must be a JSON object' });
    });
  }
});
