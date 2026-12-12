/**
 * Active ISO 4217 codes known to the runtime's ICU data. Test codes (XTS, XXX),
 * precious metals (XAU) and withdrawn currencies (VEF) are not included.
 */
const SUPPORTED_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

const CURRENCY_FORMAT = /^[A-Z]{3}$/;

/** Strict check: uppercase three-letter code that is a real ISO 4217 currency. No normalisation. */
export function isValidCurrency(code) {
  return typeof code === 'string' && CURRENCY_FORMAT.test(code) && SUPPORTED_CURRENCIES.has(code);
}
