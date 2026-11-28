import * as store from '../store/transactionStore.js';
import { divideRoundHalfUp, fromMinor } from '../utils/money.js';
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
  assertExists(accountId);

  const balances = [...balancesMinor(accountId)]
    .sort(byCurrency)
    .map(([currency, minor]) => ({ currency, amount: fromMinor(minor, currency) }));

  return { accountId, balances };
}

function byCurrency([a], [b]) {
  return a.localeCompare(b);
}

function assertExists(accountId) {
  if (!accountExists(accountId)) throw new NotFoundError(`Account ${accountId} not found`);
}

/**
 * GET /accounts/:accountId/summary (Task 4A).
 * Totals count completed transactions only, per currency. transactionCount and
 * mostRecentTransactionDate cover every transaction involving the account (any status).
 */
export function getSummary(accountId) {
  assertExists(accountId);

  const related = store.findAll().filter((tx) => involves(tx, accountId));
  const totals = new Map();

  for (const tx of related) {
    if (tx.status !== 'completed') continue;
    const t = totals.get(tx.currency) ?? { deposits: 0, withdrawals: 0, transfersIn: 0, transfersOut: 0 };
    if (tx.type === 'deposit') t.deposits += tx.amountMinor;
    else if (tx.type === 'withdrawal') t.withdrawals += tx.amountMinor;
    else if (tx.toAccount === accountId) t.transfersIn += tx.amountMinor;
    else t.transfersOut += tx.amountMinor;
    totals.set(tx.currency, t);
  }

  const mostRecent = related.reduce(
    (latest, tx) => (latest === null || tx.timestamp > latest ? tx.timestamp : latest),
    null,
  );

  return {
    accountId,
    transactionCount: related.length,
    mostRecentTransactionDate: mostRecent,
    totals: [...totals].sort(byCurrency).map(([currency, t]) => ({
      currency,
      totalDeposits: fromMinor(t.deposits, currency),
      totalWithdrawals: fromMinor(t.withdrawals, currency),
      totalTransfersIn: fromMinor(t.transfersIn, currency),
      totalTransfersOut: fromMinor(t.transfersOut, currency),
    })),
  };
}

const DAYS_IN_YEAR = 365n;

/**
 * GET /accounts/:accountId/interest (Task 4B). Simple interest, ACT/365:
 *   interest = balance × rate × days / 365, rounded half-up to minor units.
 * Computed in BigInt from the exact rate fraction, so no float rounding errors.
 *
 * @param {{ rate: number, rateNumerator: bigint, rateScale: bigint, days: number }} params
 */
export function calculateInterest(accountId, { rate, rateNumerator, rateScale, days }) {
  assertExists(accountId);

  const interest = [...balancesMinor(accountId)].sort(byCurrency).map(([currency, balance]) => {
    const minor = divideRoundHalfUp(
      BigInt(balance) * rateNumerator * BigInt(days),
      rateScale * DAYS_IN_YEAR,
    );
    return {
      currency,
      balance: fromMinor(balance, currency),
      interest: fromMinor(Number(minor), currency),
    };
  });

  return { accountId, rate, days, dayCountConvention: 'ACT/365', interest };
}
