import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { malformedFile, noRecords } from './errors.js';
import { AppError } from '../utils/errors.js';

// SECURITY: a DTD is the only way to define entities, so rejecting DOCTYPE/ENTITY up front
// rules out XXE (external entities) and entity-expansion bombs ("billion laughs").
// fast-xml-parser's validator ACCEPTS a DOCTYPE, so this check must run first.
const DTD_RE = /<!DOCTYPE|<!ENTITY/i;

// ROBUSTNESS: the validator and parser recurse once per nesting level, so a few hundred KB of
// <a><a><a>... overflows the stack (it used to be a 500). A ticket file needs 4 levels
// (tickets > ticket > tags > tag); anything deeper than MAX_DEPTH is rejected before parsing.
const MAX_DEPTH = 32;

/** Deepest element nesting, counted with a linear scan (comments, CDATA and PIs ignored). */
function nestingDepth(text) {
  const stripped = text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g, '');
  let depth = 0;
  let max = 0;
  for (const [, closing, selfClosing] of stripped.matchAll(/<(\/?)[^\s/>!?][^>]*?(\/?)>/g)) {
    if (closing) {
      depth -= 1;
    } else if (!selfClosing) {
      depth += 1;
      if (depth > max) max = depth;
      if (max > MAX_DEPTH) return max;
    }
  }
  return max;
}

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
  if (nestingDepth(text) > MAX_DEPTH) {
    throw malformedFile(`XML is nested too deeply (more than ${MAX_DEPTH} levels)`);
  }
  let result;
  let doc;
  try {
    result = XMLValidator.validate(text);
    if (result === true) doc = parser.parse(text);
  } catch (err) {
    // belt and braces: any recursion limit the depth scan did not foresee is still a 400
    if (err instanceof RangeError) throw malformedFile('XML is nested too deeply');
    throw err;
  }
  if (result !== true) {
    const { msg, line, col } = result.err;
    throw malformedFile(`XML is malformed (line ${line}, column ${col}): ${msg}`, [{ field: 'file', line, message: msg }]);
  }
  if (!('tickets' in doc)) {
    throw malformedFile('XML root element must be <tickets>');
  }
  const tickets = isObject(doc.tickets) ? (doc.tickets.ticket ?? []) : [];
  if (tickets.length === 0) throw noRecords('XML');
  return tickets.map((node) => ({ data: toTicketInput(node) }));
}
