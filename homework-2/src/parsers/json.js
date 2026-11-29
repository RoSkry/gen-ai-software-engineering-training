import { malformedFile, noRecords } from './errors.js';

/**
 * Parse JSON: either an array of tickets or an object `{ "tickets": [...] }`.
 * Individual elements are NOT checked here; non-object elements fail per-record validation.
 * @returns {{data: unknown}[]}
 */
export function parseJson(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw malformedFile(`JSON is malformed: ${err.message}`, [{ field: 'file', message: err.message }]);
  }
  const tickets = Array.isArray(doc) ? doc : doc?.tickets;
  if (!Array.isArray(tickets)) {
    throw malformedFile('JSON must be an array of tickets or an object with a "tickets" array');
  }
  if (tickets.length === 0) throw noRecords('JSON');
  return tickets.map((data) => ({ data }));
}
