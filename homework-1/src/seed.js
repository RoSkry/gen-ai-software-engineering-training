import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTransaction } from './services/transactionService.js';
import { ValidationError } from './utils/errors.js';

export const DEFAULT_SEED_FILE = fileURLToPath(new URL('../demo/sample-data.json', import.meta.url));

/**
 * Creates each transaction through the normal service (validation, no overdraft,
 * server-assigned id/timestamp/status). Stops at the first invalid record.
 * @param {object[]} inputs
 * @returns {object[]} the created transactions
 */
export function seedTransactions(inputs) {
  return inputs.map((input, index) => {
    try {
      return createTransaction(input);
    } catch (err) {
      if (err instanceof ValidationError) {
        throw new Error(`Seed record #${index} is invalid: ${JSON.stringify(err.details)}`);
      }
      throw err;
    }
  });
}

/** Reads `{ transactions: [...] }` (or a bare array) from a JSON file and seeds it. */
export function seedFromFile(path = DEFAULT_SEED_FILE) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const inputs = Array.isArray(data) ? data : data.transactions;
  if (!Array.isArray(inputs)) throw new Error(`Seed file ${path} has no "transactions" array`);
  return seedTransactions(inputs);
}
