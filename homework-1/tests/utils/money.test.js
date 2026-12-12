import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allowedDecimals, decimalPlaces, divideRoundHalfUp, formatMinor, fromMinor, toMinor } from '../../src/utils/money.js';

describe('money: decimalPlaces', () => {
  for (const [n, expected] of [
    [100, 0],
    [100.5, 1],
    [0.01, 2],
    [1.005, 3],
    [123456789.12, 2],
    [1e-7, Infinity],
  ]) {
    it(`${n} → ${expected}`, () => assert.equal(decimalPlaces(n), expected));
  }
});

describe('money: allowedDecimals', () => {
  it('USD/EUR → 2, JPY/KRW → 0', () => {
    assert.equal(allowedDecimals('USD'), 2);
    assert.equal(allowedDecimals('EUR'), 2);
    assert.equal(allowedDecimals('JPY'), 0);
    assert.equal(allowedDecimals('KRW'), 0);
  });
});

describe('money: toMinor / fromMinor', () => {
  it('converts without float multiplication errors', () => {
    // 1.15 * 100 === 114.99999999999999 and 4.35 * 100 === 434.99999999999994 in IEEE 754
    assert.equal(toMinor(1.15, 'USD'), 115);
    assert.equal(toMinor(4.35, 'USD'), 435);
    assert.equal(toMinor(100.5, 'USD'), 10050);
    assert.equal(toMinor(100, 'USD'), 10000);
    assert.equal(toMinor(0.01, 'USD'), 1);
    assert.equal(toMinor(1_000_000_000, 'USD'), 100_000_000_000);
    assert.equal(toMinor(5000, 'JPY'), 5000);
  });

  it('round-trips', () => {
    for (const n of [0.01, 0.1, 1.15, 4.35, 100.5, 999999999.99]) {
      assert.equal(fromMinor(toMinor(n, 'EUR'), 'EUR'), n);
    }
    assert.equal(fromMinor(5000, 'JPY'), 5000);
  });

  it('sums in minor units are exact where float sums are not', () => {
    assert.notEqual(0.1 + 0.2, 0.3);
    assert.equal(fromMinor(toMinor(0.1, 'USD') + toMinor(0.2, 'USD'), 'USD'), 0.3);
  });

  it('refuses amounts with too many decimals for the currency', () => {
    assert.throws(() => toMinor(1.005, 'USD'), RangeError);
    assert.throws(() => toMinor(100.5, 'JPY'), RangeError);
  });
});

describe('money: formatMinor', () => {
  it('fixed decimals per currency, exact', () => {
    assert.equal(formatMinor(10050, 'USD'), '100.50');
    assert.equal(formatMinor(1, 'USD'), '0.01');
    assert.equal(formatMinor(0, 'USD'), '0.00');
    assert.equal(formatMinor(100_000_000_000, 'EUR'), '1000000000.00');
    assert.equal(formatMinor(-5, 'USD'), '-0.05');
    assert.equal(formatMinor(5000, 'JPY'), '5000');
  });
});

describe('money: divideRoundHalfUp', () => {
  it('rounds to nearest, exact halves away from zero', () => {
    assert.equal(divideRoundHalfUp(10n, 4n), 3n);   // 2.5 → 3 (banker's rounding would give 2)
    assert.equal(divideRoundHalfUp(14n, 4n), 4n);   // 3.5 → 4
    assert.equal(divideRoundHalfUp(9n, 4n), 2n);    // 2.25 → 2
    assert.equal(divideRoundHalfUp(11n, 4n), 3n);   // 2.75 → 3
    assert.equal(divideRoundHalfUp(-10n, 4n), -3n); // -2.5 → -3
    assert.equal(divideRoundHalfUp(0n, 7n), 0n);
  });

  it('rejects a non-positive denominator', () => {
    assert.throws(() => divideRoundHalfUp(1n, 0n), RangeError);
  });
});
