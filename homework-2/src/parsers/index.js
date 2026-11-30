import { AppError } from '../utils/errors.js';
import { parseCsv } from './csv.js';
import { parseJson } from './json.js';
import { parseXml } from './xml.js';

export const FORMATS = ['csv', 'json', 'xml'];
const PARSERS = { csv: parseCsv, json: parseJson, xml: parseXml };

const EXTENSIONS = { '.csv': 'csv', '.json': 'json', '.xml': 'xml' };
const MIME_TYPES = {
  'text/csv': 'csv',
  'application/csv': 'csv',
  'application/vnd.ms-excel': 'csv', // what Windows browsers send for .csv files
  'application/json': 'json',
  'text/json': 'json',
  'application/xml': 'xml',
  'text/xml': 'xml',
};

/**
 * Decide the format: explicit ?format= wins, then the file extension, then the MIME type.
 */
export function detectFormat({ format, filename, mimetype }) {
  if (format !== undefined && format !== '') {
    const f = String(format).toLowerCase();
    if (!FORMATS.includes(f)) {
      throw new AppError(400, 'UNSUPPORTED_FORMAT', `format must be one of: ${FORMATS.join(', ')}`);
    }
    return f;
  }
  const ext = filename ? filename.slice(filename.lastIndexOf('.')).toLowerCase() : '';
  if (filename?.includes('.') && EXTENSIONS[ext]) return EXTENSIONS[ext];
  const mime = (mimetype ?? '').split(';')[0].trim().toLowerCase();
  if (MIME_TYPES[mime]) return MIME_TYPES[mime];
  throw new AppError(400, 'UNSUPPORTED_FORMAT',
    'Cannot detect the file format: use a .csv, .json or .xml file, a matching Content-Type, or ?format=csv|json|xml');
}

// fatal: invalid UTF-8 throws instead of silently turning every non-ASCII
// character of an Excel "ANSI" (Windows-1252) file into U+FFFD. A UTF-8 BOM is
// removed by the decoder.
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Decode bytes (UTF-8 only) and parse them with the parser for `format`. */
export function parseFile(buffer, format) {
  let text;
  try {
    text = utf8.decode(buffer);
  } catch {
    throw new AppError(400, 'INVALID_ENCODING',
      'The file is not valid UTF-8. Save it as UTF-8 (in Excel: "CSV UTF-8 (Comma delimited)") and upload it again.');
  }
  if (text.trim() === '') {
    throw new AppError(400, 'EMPTY_FILE', 'The file is empty');
  }
  return PARSERS[format](text);
}
