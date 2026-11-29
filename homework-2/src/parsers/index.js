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

/** Decode bytes and parse them with the parser for `format`. */
export function parseFile(buffer, format) {
  const text = buffer.toString('utf8').replace(/^﻿/, '');
  if (text.trim() === '') {
    throw new AppError(400, 'EMPTY_FILE', 'The file is empty');
  }
  return PARSERS[format](text);
}
