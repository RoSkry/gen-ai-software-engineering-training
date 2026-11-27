import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allowedDecimals, decimalPlaces, fromMinor, toMinor } from '../../src/utils/money.js';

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
