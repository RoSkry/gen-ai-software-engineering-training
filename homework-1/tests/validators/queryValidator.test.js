import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateTransactionFilters } from '../../src/validators/queryValidator.js';

const fieldsOf = (query) => validateTransactionFilters(query).errors.map((e) => e.field);

describe('queryValidator: validateTransactionFilters', () => {
  it('no query → no filters', () => {
    assert.deepEqual(validateTransactionFilters({}), { errors: [], filters: {} });
    assert.deepEqual(validateTransactionFilters(), { errors: [], filters: {} });
  });

  it('all valid filters are converted', () => {
    const { errors, filters } = validateTransactionFilters({
      accountId: 'ACC-12345', type: 'transfer', status: 'failed', from: '2024-01-01', to: '2024-01-31',
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(filters, {
      accountId: 'ACC-12345',
      type: 'transfer',
      status: 'failed',
      fromMs: Date.UTC(2024, 0, 1),
      toMsExclusive: Date.UTC(2024, 1, 1),
    });
  });

  it('pending is an accepted status filter value', () => {
    assert.deepEqual(fieldsOf({ status: 'pending' }), []);
  });

  it('unknown parameters are ignored', () => {
    assert.deepEqual(validateTransactionFilters({ page: '2', sort: 'desc' }), { errors: [], filters: {} });
  });

  it('invalid values → one error per field, all collected', () => {
    const { errors, filters } = validateTransactionFilters({
      accountId: 'ACC-1', type: 'refund', status: 'done', from: '2024-02-30', to: 'tomorrow',
    });
    assert.equal(filters, null);
    assert.deepEqual(errors, [
      { field: 'accountId', message: 'accountId must match the format ACC-XXXXX (X = letter or digit)' },
      { field: 'type', message: 'type must be one of: deposit, withdrawal, transfer' },
      { field: 'status', message: 'status must be one of: pending, completed, failed' },
      { field: 'from', message: 'from must be a valid date: YYYY-MM-DD or an ISO 8601 datetime with timezone, e.g. 2024-01-31T23:59:59Z' },
      { field: 'to', message: 'to must be a valid date: YYYY-MM-DD or an ISO 8601 datetime with timezone, e.g. 2024-01-31T23:59:59Z' },
    ]);
  });

  it('empty values are invalid, not ignored', () => {
    assert.deepEqual(fieldsOf({ accountId: '', type: '', from: '' }), ['accountId', 'type', 'from']);
  });

  it('repeated parameter (?type=a&type=b) → "specified only once"', () => {
    assert.deepEqual(validateTransactionFilters({ type: ['deposit', 'transfer'] }).errors, [
      { field: 'type', message: 'type must be specified only once' },
    ]);
  });

  it('from > to → 400 error on from', () => {
    assert.deepEqual(validateTransactionFilters({ from: '2024-02-01', to: '2024-01-31' }).errors, [
      { field: 'from', message: 'from must not be later than to' },
    ]);
  });

  it('from == to (same day, date-only) is a valid one-day range', () => {
    assert.deepEqual(fieldsOf({ from: '2024-01-31', to: '2024-01-31' }), []);
  });

  it('from == to (same instant) is valid', () => {
    assert.deepEqual(fieldsOf({ from: '2024-01-31T10:00:00Z', to: '2024-01-31T10:00:00Z' }), []);
  });

  it('only from or only to is fine', () => {
    assert.deepEqual(fieldsOf({ from: '2024-01-01' }), []);
    assert.deepEqual(fieldsOf({ to: '2024-01-31' }), []);
  });
});
