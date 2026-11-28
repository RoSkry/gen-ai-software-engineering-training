import { TRANSACTION_STATUSES, TRANSACTION_TYPES, isValidAccountId } from './transactionValidator.js';
import { parseDateParam, toExclusiveUpperBound } from '../utils/dates.js';

const DATE_FORMAT_HINT = 'YYYY-MM-DD or an ISO 8601 datetime with timezone, e.g. 2024-01-31T23:59:59Z';

/**
 * Validates GET /transactions filters. Pure: returns every error at once.
 * Unknown query parameters are ignored.
 *
 * @returns {{ errors: { field: string, message: string }[], filters: {
 *   accountId?: string, type?: string, status?: string, fromMs?: number, toMsExclusive?: number
 * } | null }}
 */
export function validateTransactionFilters(query = {}) {
  const errors = [];
  const filters = {};
  const add = (field, message) => errors.push({ field, message });

  /** Returns the single string value, or undefined after recording an error. */
  const single = (field) => {
    const value = query[field];
    if (Array.isArray(value)) {
      add(field, `${field} must be specified only once`);
      return undefined;
    }
    return value;
  };

  const has = (field) => Object.hasOwn(query, field);

  if (has('accountId')) {
    const accountId = single('accountId');
    if (accountId !== undefined) {
      if (isValidAccountId(accountId)) filters.accountId = accountId;
      else add('accountId', 'accountId must match the format ACC-XXXXX (X = letter or digit)');
    }
  }

  if (has('type')) {
    const type = single('type');
    if (type !== undefined) {
      if (TRANSACTION_TYPES.includes(type)) filters.type = type;
      else add('type', `type must be one of: ${TRANSACTION_TYPES.join(', ')}`);
    }
  }

  if (has('status')) {
    const status = single('status');
    if (status !== undefined) {
      if (TRANSACTION_STATUSES.includes(status)) filters.status = status;
      else add('status', `status must be one of: ${TRANSACTION_STATUSES.join(', ')}`);
    }
  }

  let from = null;
  let to = null;
  for (const field of ['from', 'to']) {
    if (!has(field)) continue;
    const raw = single(field);
    if (raw === undefined) continue;
    const parsed = parseDateParam(raw);
    if (!parsed) add(field, `${field} must be a valid date: ${DATE_FORMAT_HINT}`);
    else if (field === 'from') from = parsed;
    else to = parsed;
  }

  if (from) filters.fromMs = from.ms;
  if (to) filters.toMsExclusive = toExclusiveUpperBound(to);
  if (from && to && filters.fromMs >= filters.toMsExclusive) {
    add('from', 'from must not be later than to');
  }

  return errors.length > 0 ? { errors, filters: null } : { errors, filters };
}

/** Returns the value when given once, or records an error for a repeated parameter. */
function singleValue(query, field, errors) {
  const value = query[field];
  if (Array.isArray(value)) {
    errors.push({ field, message: `${field} must be specified only once` });
    return undefined;
  }
  return value;
}

const RATE_PATTERN = /^\d+(?:\.(\d{1,6}))?$/;
const DAYS_PATTERN = /^\d+$/;
export const MAX_INTEREST_DAYS = 3650;

/**
 * Validates GET /accounts/:id/interest params. The rate is kept as an exact
 * fraction (numerator / scale) so the interest maths never uses floats.
 *
 * @returns {{ errors: object[], params: {
 *   rate: number, rateNumerator: bigint, rateScale: bigint, days: number
 * } | null }}
 */
export function validateInterestParams(query = {}) {
  const errors = [];
  const params = {};

  if (!Object.hasOwn(query, 'rate')) {
    errors.push({ field: 'rate', message: 'rate is required' });
  } else {
    const raw = singleValue(query, 'rate', errors);
    const match = raw === undefined ? null : RATE_PATTERN.exec(raw);
    const rate = match ? Number(raw) : NaN;
    if (raw !== undefined && (!match || rate > 1)) {
      errors.push({
        field: 'rate',
        message: 'rate must be a decimal fraction between 0 and 1 (e.g. 0.05 for 5%) with at most 6 decimal places',
      });
    } else if (match) {
      const decimals = match[1]?.length ?? 0;
      params.rate = rate;
      params.rateNumerator = BigInt(raw.replace('.', ''));
      params.rateScale = 10n ** BigInt(decimals);
    }
  }

  if (!Object.hasOwn(query, 'days')) {
    errors.push({ field: 'days', message: 'days is required' });
  } else {
    const raw = singleValue(query, 'days', errors);
    const days = raw !== undefined && DAYS_PATTERN.test(raw) ? Number(raw) : NaN;
    if (raw !== undefined && !(days >= 1 && days <= MAX_INTEREST_DAYS)) {
      errors.push({ field: 'days', message: `days must be a whole number between 1 and ${MAX_INTEREST_DAYS}` });
    } else if (raw !== undefined) {
      params.days = days;
    }
  }

  return errors.length > 0 ? { errors, params: null } : { errors, params };
}

export const EXPORT_FORMATS = Object.freeze(['csv']);

/** `format` is optional and defaults to csv, the only supported format. */
export function validateExportFormat(query = {}) {
  const errors = [];
  if (!Object.hasOwn(query, 'format')) return { errors, format: 'csv' };
  const format = singleValue(query, 'format', errors);
  if (format !== undefined && !EXPORT_FORMATS.includes(format)) {
    errors.push({ field: 'format', message: `format must be one of: ${EXPORT_FORMATS.join(', ')}` });
  }
  return errors.length > 0 ? { errors, format: null } : { errors, format };
}
