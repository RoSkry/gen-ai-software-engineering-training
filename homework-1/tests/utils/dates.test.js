import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseDateParam, toExclusiveUpperBound } from '../../src/utils/dates.js';

describe('dates: parseDateParam', () => {
  it('date-only → UTC midnight', () => {
    assert.deepEqual(parseDateParam('2024-01-31'), { ms: Date.UTC(2024, 0, 31), dateOnly: true });
  });

  it('leap day exists in 2024', () => {
    assert.ok(parseDateParam('2024-02-29'));
  });

  it('datetime with Z or offset → exact instant', () => {
    assert.equal(parseDateParam('2024-01-31T10:00:00Z').ms, Date.UTC(2024, 0, 31, 10));
    assert.equal(parseDateParam('2024-01-31T10:00Z').ms, Date.UTC(2024, 0, 31, 10));
    assert.equal(parseDateParam('2024-01-31T10:00:00.123Z').ms, Date.UTC(2024, 0, 31, 10, 0, 0, 123));
    assert.equal(parseDateParam('2024-01-31T12:00:00+02:00').ms, Date.UTC(2024, 0, 31, 10));
    assert.equal(parseDateParam('2024-01-31T10:00:00Z').dateOnly, false);
  });

  for (const bad of [
    '2024-02-30',            // Date.parse silently rolls over to March 1
    '2023-02-29',            // not a leap year
    '2024-13-01',
    '2024-1-5',              // Date.parse reads this in server-local time
    '2024-01-31T10:00:00',   // no timezone → would be server-local time
    '2024-01-31T24:00:00Z',  // Date.parse accepts T24
    '2024-01-31T10:60:00Z',
    '2024-02-30T00:00:00Z',
    '31.01.2024',
    'yesterday',
    '1706659200000',
    '',
    undefined,
  ]) {
    it(`rejects ${JSON.stringify(bad)}`, () => assert.equal(parseDateParam(bad), null));
  }
});

describe('dates: toExclusiveUpperBound', () => {
  it('date-only → start of the next day (whole day included)', () => {
    assert.equal(toExclusiveUpperBound(parseDateParam('2024-01-31')), Date.UTC(2024, 1, 1));
  });

  it('end of month and year roll over correctly', () => {
    assert.equal(toExclusiveUpperBound(parseDateParam('2024-12-31')), Date.UTC(2025, 0, 1));
  });

  it('datetime → instant + 1 ms (that instant included)', () => {
    assert.equal(toExclusiveUpperBound(parseDateParam('2024-01-31T10:00:00Z')), Date.UTC(2024, 0, 31, 10) + 1);
  });
});
