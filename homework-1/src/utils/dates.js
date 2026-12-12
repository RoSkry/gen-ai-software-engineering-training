/**
 * Strict UTC date parsing for query filters. `Date.parse` alone is not safe:
 * it rolls 2024-02-30 over to March 1, accepts T24:00, and reads datetimes
 * without an offset (and non-padded dates like 2024-1-5) in server-local time.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when year/month/day form a real calendar date (no rollover). */
function isRealDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Parses `YYYY-MM-DD` or a full ISO 8601 datetime with `Z` or an offset.
 * @returns {{ ms: number, dateOnly: boolean } | null} null when invalid
 */
export function parseDateParam(value) {
  if (typeof value !== 'string') return null;

  const match = DATE_ONLY.exec(value) ?? DATE_TIME.exec(value);
  if (!match) return null;

  const [year, month, day] = match.slice(1, 4).map(Number);
  if (!isRealDate(year, month, day)) return null;

  const dateOnly = match.length === 4; // DATE_ONLY has 3 groups, DATE_TIME has more
  const ms = dateOnly ? Date.UTC(year, month - 1, day) : Date.parse(value);
  return Number.isFinite(ms) ? { ms, dateOnly } : null;
}

/**
 * Converts `to` into an exclusive upper bound in ms.
 * Date-only → start of the next UTC day (the whole day is included).
 * Datetime → the instant + 1 ms (that exact millisecond is included).
 */
export function toExclusiveUpperBound({ ms, dateOnly }) {
  return dateOnly ? ms + DAY_MS : ms + 1;
}
