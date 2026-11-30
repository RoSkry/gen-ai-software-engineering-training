import { parse } from 'csv-parse/sync';
import { SERVER_FIELDS } from '../shared/ticketSchema.js';
import { malformedFile, noRecords } from './errors.js';

const TICKET_COLUMNS = [
  'customer_id', 'customer_email', 'customer_name', 'subject', 'description',
  'category', 'priority', 'status', 'assigned_to', 'tags',
];
const METADATA_COLUMNS = { metadata_source: 'source', metadata_browser: 'browser', metadata_device_type: 'device_type' };
const REQUIRED_COLUMNS = ['customer_id', 'customer_email', 'customer_name', 'subject', 'description'];
const KNOWN_COLUMNS = new Set([...TICKET_COLUMNS, ...Object.keys(METADATA_COLUMNS), ...SERVER_FIELDS]);

/** Header problems are file-level (400), not per-record: otherwise every row would fail identically. */
function checkHeader(columns) {
  const unknown = columns.filter((c) => !KNOWN_COLUMNS.has(c));
  const missing = REQUIRED_COLUMNS.filter((c) => !columns.includes(c));
  const duplicated = columns.filter((c, i) => columns.indexOf(c) !== i);
  const details = [
    ...unknown.map((c) => ({ field: c, message: 'unknown column' })),
    ...missing.map((c) => ({ field: c, message: 'required column is missing' })),
    ...[...new Set(duplicated)].map((c) => ({ field: c, message: 'duplicated column' })),
  ];
  if (details.length > 0) {
    // European Excel saves "CSV" with ';' between columns: say so instead of listing one huge column.
    if (columns.length === 1 && /[;\t]/.test(columns[0])) {
      throw malformedFile('CSV header is invalid (line 1): columns must be separated by commas, '
        + 'but this file uses semicolons or tabs', details);
    }
    throw malformedFile(`CSV header is invalid (line 1)`, details);
  }
}

/** Turn one CSV row into ticket input. Empty cells are omitted (then defaults apply). */
function toTicketInput(row) {
  const input = {};
  for (const column of TICKET_COLUMNS) {
    const value = row[column];
    if (value === undefined || value === '') continue;
    input[column] = column === 'tags'
      ? value.split(';').map((t) => t.trim()).filter((t) => t !== '')
      : value;
  }
  const metadata = {};
  for (const [column, key] of Object.entries(METADATA_COLUMNS)) {
    if (row[column] !== undefined && row[column] !== '') metadata[key] = row[column];
  }
  if (Object.keys(metadata).length > 0) input.metadata = metadata;
  return input;
}

const countNewlines = (record) => Object.values(record).reduce((n, v) => n + (v.match(/\n/g)?.length ?? 0), 0);

/**
 * Parse CSV text (header row required, column order free).
 * @returns {{data: object, line: number}[]} `line` is the file line where the record starts.
 */
export function parseCsv(text) {
  // csv-parse reports wrong line numbers for CRLF input, so normalize every newline to LF first.
  const normalized = text.replace(/\r\n?/g, '\n');
  let rows;
  try {
    rows = parse(normalized, {
      columns: (header) => {
        const columns = header.map((h) => String(h).trim().toLowerCase());
        checkHeader(columns);
        return columns;
      },
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: false,
      info: true,
    });
  } catch (err) {
    if (err.name === 'AppError') throw err;
    const line = Number.isInteger(err.lines) ? err.lines : undefined;
    throw malformedFile(`CSV is malformed${line ? ` (line ${line})` : ''}: ${err.message}`,
      [{ field: 'file', line, message: err.message }]);
  }
  if (rows.length === 0) throw noRecords('CSV');
  // info.lines is the line where a record ENDS; quoted fields may span several lines.
  return rows.map(({ record, info }) => ({ data: toTicketInput(record), line: info.lines - countNewlines(record) }));
}
