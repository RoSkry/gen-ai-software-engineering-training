import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTransaction } from './services/transactionService.js';
import { ValidationError } from './utils/errors.js';

export const DEFAULT_SEED_FILE = fileURLToPath(new URL('../demo/sample-data.json', import.meta.url));

/**
 * Creates each transaction through the normal service (validation, no overdraft,
 * server-assigned id/status). Stops at the first invalid record.
 *
 * A record may carry a historical `timestamp`. It is NOT part of the validated
 * body (the public API rejects client timestamps); it is passed to the service as
 * a trusted option instead. Records must be in chronological order.
 *
 * @param {object[]} records
 * @returns {object[]} the created transactions
 */
export function seedTransactions(records) {
  return records.map((record, index) => {
    const { timestamp, ...input } = record ?? {};
    try {
      return createTransaction(input, timestamp === undefined ? {} : { timestamp });
    } catch (err) {
      const reason = err instanceof ValidationError ? JSON.stringify(err.details) : err.message;
      throw new Error(`Seed record #${index} is invalid: ${reason}`);
    }
  });
}

/** Reads `{ transactions: [...] }` (or a bare array) from a JSON file and seeds it. */
export function seedFromFile(path = DEFAULT_SEED_FILE) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const records = Array.isArray(data) ? data : data.transactions;
  if (!Array.isArray(records)) throw new Error(`Seed file ${path} has no "transactions" array`);
  return seedTransactions(records);
}
