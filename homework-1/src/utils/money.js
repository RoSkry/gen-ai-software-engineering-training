/**
 * Money helpers. Amounts arrive as JSON numbers in major units (e.g. 100.50 USD)
 * and are stored and summed as integer minor units (e.g. 10050 cents) so that
 * float arithmetic never touches balances.
 */

/** The spec caps every currency at 2 decimal places. */
export const MAX_DECIMALS = 2;

/** Upper bound per transaction (major units); keeps minor units far below Number.MAX_SAFE_INTEGER. */
export const MAX_AMOUNT = 1_000_000_000;

/** ISO 4217 currencies whose minor unit exponent is 0 (no fractional amounts). */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG',
  'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

/** Decimal places allowed for a currency: min(2, ISO exponent). */
export function allowedDecimals(currency) {
  return ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : MAX_DECIMALS;
}

/**
 * Number of decimal places in the number's shortest literal form.
 * Exponent forms (1e-7) only appear for magnitudes below 1e-6 or at/above 1e21,
 * both far outside the valid range, so they report Infinity.
 */
export function decimalPlaces(n) {
  const text = String(n);
  if (/e/i.test(text)) return Infinity;
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

/**
 * Converts a validated major-unit amount to integer minor units using its decimal
 * string, never `amount * 100` (1.005 * 100 === 100.49999999999999).
 */
export function toMinor(amount, currency) {
  const decimals = allowedDecimals(currency);
  const [whole, fraction = ''] = String(amount).split('.');
  if (fraction.length > decimals) {
    throw new RangeError(`${amount} has more than ${decimals} decimal places for ${currency}`);
  }
  return Number(whole + fraction.padEnd(decimals, '0'));
}

/** Converts integer minor units back to a major-unit number for responses. */
export function fromMinor(minor, currency) {
  return minor / 10 ** allowedDecimals(currency);
}
