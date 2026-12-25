import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECEIPTS_DIR = fileURLToPath(new URL('../data/receipts/', import.meta.url));

export async function readReceipt(id) {
  const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));
  try {
    return await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') return null;
    throw err;
  }
}
