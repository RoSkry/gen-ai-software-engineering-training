import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isValidCurrency } from '../../src/utils/currencies.js';

describe('currencies: isValidCurrency', () => {
  for (const code of ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'UAH', 'KRW']) {
    it(`accepts ${code}`, () => assert.equal(isValidCurrency(code), true));
  }

  for (const code of ['usd', 'Usd', 'XYZ', 'US', 'USDD', ' USD', 'XXX', 'XTS', 'XAU', '', 840, null, undefined]) {
    it(`rejects ${JSON.stringify(code)}`, () => assert.equal(isValidCurrency(code), false));
  }
});
