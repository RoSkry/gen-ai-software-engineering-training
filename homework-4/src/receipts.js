import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECEIPTS_DIR = fileURLToPath(new URL('../data/receipts/', import.meta.url));

const RECEIPT_ID_PATTERN = /^r-\d{1,12}\.txt$/;

export async function readReceipt(id) {
  if (typeof id !== 'string' || !RECEIPT_ID_PATTERN.test(id)) return null;
  const file = path.resolve(RECEIPTS_DIR, id);
  if (path.dirname(file) !== path.resolve(RECEIPTS_DIR)) return null;
  try {
    return await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') return null;
    throw err;
  }
}
