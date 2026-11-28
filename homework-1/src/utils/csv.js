/**
 * Minimal RFC 4180 CSV writer with a formula-injection guard.
 *
 * Spreadsheet apps (Excel, LibreOffice, Google Sheets) execute a cell that starts
 * with = + - @ (or tab / carriage return) as a formula, e.g. =HYPERLINK(...).
 * Prefixing such a cell with a single quote makes the app show it as plain text.
 */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const NEEDS_QUOTING = /[",\r\n]/;

/** Guard first, then escape: the quote prefix must end up inside the quoted cell. */
export function toCsvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_TRIGGER.test(text)) text = `'${text}`;
  if (NEEDS_QUOTING.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

/**
 * @param {string[]} columns header names, also the keys read from each row
 * @param {object[]} rows
 * @returns {string} CSV with CRLF line endings and a trailing CRLF
 */
export function toCsv(columns, rows) {
  const lines = [columns.map(toCsvCell).join(',')];
  for (const row of rows) lines.push(columns.map((c) => toCsvCell(row[c])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
