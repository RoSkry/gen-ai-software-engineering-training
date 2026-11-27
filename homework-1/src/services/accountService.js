import * as store from '../store/transactionStore.js';
import { fromMinor } from '../utils/money.js';
import { NotFoundError } from '../utils/errors.js';

const involves = (tx, accountId) => tx.fromAccount === accountId || tx.toAccount === accountId;

/** Accounts exist implicitly once they appear in any transaction (any status). */
export function accountExists(accountId) {
  return store.findAll().some((tx) => involves(tx, accountId));
}

/**
 * Net effect of completed transactions on the account, per currency, in minor units.
 * Incoming (toAccount) adds, outgoing (fromAccount) subtracts. Failed/pending are ignored.
 * @returns {Map<string, number>}
 */
export function balancesMinor(accountId) {
  const balances = new Map();
  for (const tx of store.findAll()) {
    if (tx.status !== 'completed' || !involves(tx, accountId)) continue;
    let delta = 0;
    if (tx.toAccount === accountId) delta += tx.amountMinor;
    if (tx.fromAccount === accountId) delta -= tx.amountMinor;
    balances.set(tx.currency, (balances.get(tx.currency) ?? 0) + delta);
  }
  return balances;
}

/** Available balance in one currency, in minor units (0 if the account never held it). */
export function balanceMinor(accountId, currency) {
  return balancesMinor(accountId).get(currency) ?? 0;
}

/** GET /accounts/:accountId/balance response body. Throws NotFoundError for unknown accounts. */
export function getBalance(accountId) {
  if (!accountExists(accountId)) throw new NotFoundError(`Account ${accountId} not found`);

  const balances = [...balancesMinor(accountId)]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, minor]) => ({ currency, amount: fromMinor(minor, currency) }));

  return { accountId, balances };
}
