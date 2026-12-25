import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listProducts, quoteOrder, QuoteError } from './catalog.js';
import { readReceipt } from './receipts.js';

const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function toPositiveInt(value, fallback, max) {
  if (value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new QuoteError('request body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  if (req.method === 'GET' && pathname === '/health') {
    return sendJson(res, 200, { status: 'ok' });
  }

  if (req.method === 'GET' && pathname === '/products') {
    const page = toPositiveInt(url.searchParams.get('page'), 1, 1000);
    const limit = toPositiveInt(url.searchParams.get('limit'), 10, 50);
    return sendJson(res, 200, listProducts(page, limit));
  }

  if (req.method === 'POST' && pathname === '/orders/quote') {
    const body = await readJson(req);
    if (!Array.isArray(body?.items) || body.items.length === 0) {
      return sendJson(res, 400, { error: 'items must be a non-empty array' });
    }
    return sendJson(res, 200, quoteOrder(body.items, body.coupon));
  }

  if (req.method === 'GET' && pathname.startsWith('/receipts/')) {
    const id = pathname.slice('/receipts/'.length);
    const text = id ? await readReceipt(id) : null;
    if (text === null) return sendJson(res, 404, { error: 'receipt not found' });
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end(text);
  }

  return sendJson(res, 404, { error: 'not found' });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      if (err instanceof SyntaxError) return sendJson(res, 400, { error: 'invalid JSON body' });
      if (err instanceof QuoteError) return sendJson(res, 400, { error: err.message });
      sendJson(res, 500, { error: 'internal error' });
    }
  });
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  createServer().listen(port, () => {
    console.log(`Order Desk API listening on http://localhost:${port}`);
  });
}
