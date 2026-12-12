/**
 * In-memory transaction storage — the only module that holds state.
 * Records keep `amountMinor` (integer minor units); conversion happens in services.
 */
const transactions = [];
const byId = new Map();

export function insert(record) {
  transactions.push(record);
  byId.set(record.id, record);
  return record;
}

export function findById(id) {
  return byId.get(id) ?? null;
}

/** All records in insertion order (= timestamp ascending). Returns a copy. */
export function findAll() {
  return [...transactions];
}

/** Clears all data. For tests and seeding only. */
export function reset() {
  transactions.length = 0;
  byId.clear();
}
