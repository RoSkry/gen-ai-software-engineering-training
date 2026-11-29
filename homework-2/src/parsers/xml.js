import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { malformedFile, noRecords } from './errors.js';
import { AppError } from '../utils/errors.js';

// SECURITY: a DTD is the only way to define entities, so rejecting DOCTYPE/ENTITY up front
// rules out XXE (external entities) and entity-expansion bombs ("billion laughs").
// fast-xml-parser's validator ACCEPTS a DOCTYPE, so this check must run first.
const DTD_RE = /<!DOCTYPE|<!ENTITY/i;

const parser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false, // keep "00123" a string; the schema validates types
  trimValues: true,
  // Safe only because DTDs are rejected above: just the fixed built-in set is decoded
  // (&lt; &amp; ... and numeric refs like &#60;), so "&lt;b&gt;" imports as "<b>".
  processEntities: true,
  htmlEntities: true,
  // A single <ticket> or <tag> must still become an array.
  isArray: (_name, jpath) => jpath === 'tickets.ticket' || jpath === 'tickets.ticket.tags.tag',
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Map one <ticket> element to ticket input. Empty elements are omitted (then defaults apply). */
function toTicketInput(node) {
  if (!isObject(node)) return {}; // <ticket/>: every required field is then reported missing
  const input = {};
  for (const [key, value] of Object.entries(node)) {
    if (value === '') continue;
    if (key === 'tags') {
      input.tags = isObject(value) ? (value.tag ?? []) : value;
    } else if (key === 'metadata' && isObject(value)) {
      input.metadata = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== ''));
    } else {
      input[key] = value; // unknown elements / nested objects are reported by the validator
    }
  }
  return input;
}

/**
 * Parse XML: <tickets><ticket>...<tags><tag>a</tag></tags><metadata><source>..</source></metadata></ticket></tickets>
 * @returns {{data: object}[]}
 */
export function parseXml(text) {
  if (DTD_RE.test(text)) {
    throw new AppError(400, 'XML_DTD_FORBIDDEN', 'XML must not contain a DOCTYPE or ENTITY declaration');
  }
  const result = XMLValidator.validate(text);
  if (result !== true) {
    const { msg, line, col } = result.err;
    throw malformedFile(`XML is malformed (line ${line}, column ${col}): ${msg}`, [{ field: 'file', line, message: msg }]);
  }
  const doc = parser.parse(text);
  if (!('tickets' in doc)) {
    throw malformedFile('XML root element must be <tickets>');
  }
  const tickets = isObject(doc.tickets) ? (doc.tickets.ticket ?? []) : [];
  if (tickets.length === 0) throw noRecords('XML');
  return tickets.map((node) => ({ data: toTicketInput(node) }));
}
