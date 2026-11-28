import { randomUUID } from 'node:crypto';
import * as store from '../store/transactionStore.js';
import { balanceMinor } from './accountService.js';
import { validateTransactionInput } from '../validators/transactionValidator.js';
import { formatMinor, fromMinor, toMinor } from '../utils/money.js';
import { toCsv } from '../utils/csv.js';
import { parseDateParam } from '../utils/dates.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';

export const FAILURE_REASONS = Object.freeze({ INSUFFICIENT_FUNDS: 'INSUFFICIENT_FUNDS' });

/** Internal record → API shape (major-unit amount, stable field order). */
export function toPublic(record) {
  return {
    id: record.id,
    fromAccount: record.fromAccount,
    toAccount: record.toAccount,
    amount: fromMinor(record.amountMinor, record.currency),
    currency: record.currency,
    type: record.type,
    timestamp: record.timestamp,
    status: record.status,
    failureReason: record.failureReason,
  };
}

/**
 * Resolves the transaction timestamp. Without `requested` it is the server time.
 * A requested (historical) timestamp — trusted callers only, e.g. the seed loader —
 * must be a strict ISO datetime with timezone, not in the future, and not earlier
 * than the latest stored transaction. That keeps the store in chronological order,
 * so "oldest first" stays true and each balance check sees exactly the funds
 * available at that moment. Stored in toISOString() form like server timestamps.
 */
function resolveTimestamp(requested) {
  const now = Date.now();
  if (requested === undefined) return new Date(now).toISOString();

  const parsed = parseDateParam(requested);
  if (!parsed || parsed.dateOnly) {
    throw new RangeError(`timestamp "${requested}" must be an ISO 8601 datetime with timezone, e.g. 2024-01-31T10:00:00Z`);
  }
  if (parsed.ms > now) throw new RangeError(`timestamp "${requested}" is in the future`);

  const latest = store.findAll().at(-1);
  if (latest && parsed.ms < Date.parse(latest.timestamp)) {
    throw new RangeError(
      `timestamp "${requested}" is earlier than the latest stored transaction (${latest.timestamp}); historical records must be imported in chronological order`,
    );
  }
  return new Date(parsed.ms).toISOString();
}

/**
 * Validates and records a transaction. Withdrawals and transfers that exceed the
 * available balance in their currency are stored as `failed` (no overdraft).
 *
 * The balance check and the insert are synchronous with no `await` in between,
 * so two requests can never both spend the same funds.
 *
 * @param {object} body  client input; `id`, `timestamp` and `status` are rejected (400)
 * @param {{ timestamp?: string }} [options]  internal only, never filled from a request:
 *   lets the seed loader import historical transactions (see resolveTimestamp)
 */
export function createTransaction(body, { timestamp } = {}) {
  const { errors, value } = validateTransactionInput(body);
  if (errors.length > 0) throw new ValidationError(errors);
  const resolvedTimestamp = resolveTimestamp(timestamp);

  const amountMinor = toMinor(value.amount, value.currency);
  const debitsAccount = value.type === 'withdrawal' || value.type === 'transfer';
  const insufficientFunds =
    debitsAccount && balanceMinor(value.fromAccount, value.currency) < amountMinor;

  const record = store.insert({
    id: randomUUID(),
    fromAccount: value.fromAccount,
    toAccount: value.toAccount,
    amountMinor,
    currency: value.currency,
    type: value.type,
    timestamp: resolvedTimestamp,
    status: insufficientFunds ? 'failed' : 'completed',
    failureReason: insufficientFunds ? FAILURE_REASONS.INSUFFICIENT_FUNDS : null,
  });

  return toPublic(record);
}

export function getTransaction(id) {
  const record = store.findById(id);
  if (!record) throw new NotFoundError(`Transaction ${id} not found`);
  return toPublic(record);
}

/**
 * Transactions matching all given filters (AND), oldest first.
 * @param {{ accountId?: string, type?: string, status?: string, fromMs?: number, toMsExclusive?: number }} filters
 *   already validated by validateTransactionFilters
 */
export function listTransactions(filters = {}) {
  return filterRecords(filters).map(toPublic);
}

function filterRecords({ accountId, type, status, fromMs, toMsExclusive } = {}) {
  return store.findAll().filter((tx) => {
    if (accountId && tx.fromAccount !== accountId && tx.toAccount !== accountId) return false;
    if (type && tx.type !== type) return false;
    if (status && tx.status !== status) return false;
    const ts = Date.parse(tx.timestamp);
    if (fromMs !== undefined && ts < fromMs) return false;
    if (toMsExclusive !== undefined && ts >= toMsExclusive) return false;
    return true;
  });
}

export const CSV_COLUMNS = Object.freeze([
  'id', 'fromAccount', 'toAccount', 'amount', 'currency', 'type', 'timestamp', 'status', 'failureReason',
]);

/**
 * Task 4C: the same filtered list as GET /transactions, as CSV. Amounts are exact
 * decimal strings with the currency's fixed decimals ("100.50", JPY "5000").
 */
export function exportTransactionsCsv(filters = {}) {
  const rows = filterRecords(filters).map((record) => ({
    ...toPublic(record),
    amount: formatMinor(record.amountMinor, record.currency),
  }));
  return toCsv(CSV_COLUMNS, rows);
}
