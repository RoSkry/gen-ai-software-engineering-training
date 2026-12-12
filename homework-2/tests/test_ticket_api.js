import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import request from 'supertest';
import { createTestApp, importFixture, seed, ticketCount, validTicket } from './helpers.js';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/store/memoryStore.js';
import { logger } from '../src/utils/logger.js';
import { systemClock } from '../src/utils/clock.js';

const UNKNOWN_ID = '123e4567-e89b-42d3-a456-426614174000';
const ids = (res) => res.body.map((t) => t.id);

let ctx;
beforeEach(() => { ctx = createTestApp(); });

// ---- front-end (public/): static serving + the XSS gate ----
const publicDir = new URL('../public/', import.meta.url);
const publicFiles = readdirSync(publicDir, { recursive: true })
  .filter((f) => statSync(new URL(f, publicDir)).isFile())
  .map((f) => f.replaceAll('\\', '/'));
const readPublic = (f) => readFileSync(new URL(f, publicDir), 'utf8');

describe('front-end (public/)', () => {
  test('GET / serves the single-page app and its assets and the shared validation module', async () => {
    const page = await ctx.api.get('/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.match(page.text, /<script type="module" src="\/js\/app\.js">/);
    for (const [url, type] of [['/styles.css', /text\/css/], ['/js/app.js', /javascript/], ['/shared/ticketSchema.js', /javascript/]]) {
      const res = await ctx.api.get(url);
      assert.equal(res.status, 200, url);
      assert.match(res.headers['content-type'], type, url);
    }
  });

  test('every module the UI imports is actually served (no broken import path)', async () => {
    const urls = new Set();
    for (const file of publicFiles.filter((f) => f.endsWith('.js'))) {
      for (const [, spec] of readPublic(file).matchAll(/from\s+'([^']+)'/g)) {
        urls.add(spec.startsWith('/') ? spec : new URL(spec, `http://x/${file}`).pathname);
      }
    }
    assert.ok(urls.size >= 8, `expected the UI to import several modules, found ${urls.size}`);
    for (const url of urls) {
      const res = await ctx.api.get(url);
      assert.equal(res.status, 200, `${url} must be served`);
      assert.match(res.headers['content-type'], /javascript/, url);
    }
  });

  test('XSS gate: public/ never uses HTML-string APIs, inline handlers or inline scripts', () => {
    assert.ok(publicFiles.length >= 10, 'expected the UI files to be found');
    const banned = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|srcdoc|javascript:/;
    for (const file of publicFiles) {
      assert.doesNotMatch(readPublic(file), banned, `${file} uses a banned HTML-string or code-eval API`);
    }
    const html = readPublic('index.html');
    assert.doesNotMatch(html, /\son\w+\s*=/i, 'index.html must not contain inline event handlers');
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i, 'index.html must not contain inline scripts');
  });
});

describe('XSS payloads are data', () => {
  test('script and markup in every text field are stored and returned verbatim (escaping is the UI job)', async () => {
    const payload = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    const res = await ctx.api.post('/tickets').send(validTicket({
      subject: payload,
      description: `Description ${payload}`,
      customer_name: payload,
      tags: [payload],
      metadata: { browser: payload },
    }));
    assert.equal(res.status, 201);
    assert.equal(res.body.subject, payload);
    assert.equal(res.body.customer_name, payload);
    assert.deepEqual(res.body.tags, [payload]);
    assert.equal(res.body.metadata.browser, payload);

    const read = await ctx.api.get(`/tickets/${res.body.id}`);
    assert.deepEqual(read.body, res.body, 'read back unchanged: nothing was escaped, stripped or rewritten');
    assert.match(read.headers['content-type'], /application\/json/, 'served as JSON, never as HTML');
    assert.equal((await ctx.api.get('/tickets').query({ q: '<script>' })).body.length, 1, 'searchable as plain text');
  });
});

describe('utilities', () => {
  test('systemClock returns the current time as a Date', () => {
    const before = Date.now();
    const now = systemClock.now();
    assert.ok(now instanceof Date);
    assert.ok(now.getTime() >= before && now.getTime() <= Date.now());
  });

  test('logger writes one JSON line per call, and nothing at all when NODE_ENV=test', (t) => {
    const lines = [];
    t.mock.method(console, 'log', (line) => lines.push(line));
    const previous = process.env.NODE_ENV;
    t.after(() => {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    });

    process.env.NODE_ENV = 'test';
    logger.info('silenced');
    logger.error('silenced too');
    assert.equal(lines.length, 0);

    process.env.NODE_ENV = 'production';
    logger.info('hello', { ticket_id: 't-1' });
    logger.error('boom', { code: 'X' });
    assert.equal(lines.length, 2);
    const [info, error] = lines.map((line) => JSON.parse(line));
    assert.deepEqual([info.level, info.message, info.ticket_id], ['info', 'hello', 't-1']);
    assert.deepEqual([error.level, error.message, error.code], ['error', 'boom', 'X']);
    assert.match(info.time, /^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('app basics', () => {
  test('GET /health is 200 and an unknown route is a JSON 404 in the error envelope', async () => {
    const health = await ctx.api.get('/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });

    const unknown = await ctx.api.get('/definitely-not-a-route');
    assert.equal(unknown.status, 404);
    assert.match(unknown.headers['content-type'], /application\/json/);
    assert.equal(unknown.body.error.code, 'NOT_FOUND');
  });
});

describe('POST /tickets', () => {
  test('creates a ticket: 201, Location header, server-generated fields and defaults', async () => {
    const res = await ctx.api.post('/tickets').send(validTicket());
    assert.equal(res.status, 201);
    assert.equal(res.headers.location, `/tickets/${res.body.id}`);
    assert.match(res.body.id, /^[0-9a-f-]{36}$/);
    assert.equal(res.body.created_at, '2026-03-01T10:00:00.000Z');
    assert.equal(res.body.updated_at, res.body.created_at);
    assert.equal(res.body.resolved_at, null);
    assert.equal(res.body.status, 'new');
    assert.equal(res.body.priority, 'medium');
    assert.equal(res.body.category, 'other');
    assert.deepEqual(res.body.tags, []);
  });

  test('returns ONE 400 listing every invalid field in the error envelope', async () => {
    const res = await ctx.api.post('/tickets').send({ customer_email: 'bad', subject: '', priority: 'asap' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      res.body.error.details.map((d) => d.field).sort(),
      ['customer_email', 'customer_id', 'customer_name', 'description', 'priority', 'subject'],
    );
    assert.equal((await ctx.api.get('/tickets')).body.length, 0, 'nothing is stored on failure');
  });

  test('rejects malformed JSON and a missing body with 400', async () => {
    const malformed = await ctx.api.post('/tickets').set('Content-Type', 'application/json').send('{"subject": ');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'MALFORMED_BODY');

    const empty = await ctx.api.post('/tickets');
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.details[0].field, 'body');
  });

  test('stores script/HTML payloads verbatim (escaping is the UI job)', async () => {
    const payload = '<script>alert(1)</script> <img src=x onerror=alert(1)>';
    const created = await ctx.api.post('/tickets').send(validTicket({ subject: payload, tags: [payload] }));
    assert.equal(created.status, 201);
    const fetched = await ctx.api.get(`/tickets/${created.body.id}`);
    assert.equal(fetched.body.subject, payload);
    assert.deepEqual(fetched.body.tags, [payload]);
  });
});

describe('GET /tickets/:id', () => {
  test('returns the ticket (200), 404 for an unknown id and 404 for a non-UUID id', async () => {
    const created = await seed(ctx);
    const ok = await ctx.api.get(`/tickets/${created.id}`);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, created);

    const missing = await ctx.api.get(`/tickets/${UNKNOWN_ID}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'NOT_FOUND');

    const malformed = await ctx.api.get('/tickets/not-a-uuid');
    assert.equal(malformed.status, 404);
    assert.equal(malformed.body.error.code, 'NOT_FOUND');
  });
});

describe('GET /tickets (list and filtering)', () => {
  beforeEach(async () => {
    await seed(ctx, { subject: 'Login fails', category: 'account_access', priority: 'urgent', status: 'new', tags: ['login', '2FA'], assigned_to: 'agent-1' });
    await seed(ctx, { subject: 'Invoice question', category: 'billing_question', priority: 'low', status: 'in_progress', customer_id: 'CUST-2' });
    await seed(ctx, { subject: 'Crash on save', category: 'technical_issue', priority: 'urgent', status: 'in_progress', description: 'The app crashes when I press save.' });
    await seed(ctx, { subject: 'Dark mode please', category: 'feature_request', priority: 'low', status: 'resolved' });
  });

  test('lists all tickets newest first with an X-Total-Count header', async () => {
    const res = await ctx.api.get('/tickets');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((t) => t.subject), ['Dark mode please', 'Crash on save', 'Invoice question', 'Login fails']);
    assert.equal(res.headers['x-total-count'], '4');
  });

  test('filters by category, by priority and by status', async () => {
    assert.deepEqual((await ctx.api.get('/tickets?category=billing_question')).body.map((t) => t.subject), ['Invoice question']);
    assert.deepEqual((await ctx.api.get('/tickets?priority=urgent')).body.map((t) => t.subject), ['Crash on save', 'Login fails']);
    assert.deepEqual((await ctx.api.get('/tickets?status=in_progress')).body.map((t) => t.subject), ['Crash on save', 'Invoice question']);
  });

  test('combines filters with AND semantics', async () => {
    const both = await ctx.api.get('/tickets?category=technical_issue&priority=urgent');
    assert.deepEqual(both.body.map((t) => t.subject), ['Crash on save']);
    const triple = await ctx.api.get('/tickets?priority=urgent&status=in_progress&category=technical_issue');
    assert.equal(triple.body.length, 1);
    const none = await ctx.api.get('/tickets?category=billing_question&priority=urgent');
    assert.deepEqual(none.body, []);
    assert.equal(none.headers['x-total-count'], '0');
  });

  test('rejects invalid filter values with ONE 400 listing all of them', async () => {
    const res = await ctx.api.get('/tickets?category=nope&priority=asap&status=open&limit=0');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['category', 'limit', 'priority', 'status']);
    assert.equal((await ctx.api.get('/tickets?category=a&category=b')).status, 400, 'repeated enum param is invalid');
  });

  test('treats empty filter values as "no filter" (HTML form friendly)', async () => {
    const res = await ctx.api.get('/tickets?category=&priority=&status=');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 4);
  });

  test('supports text search, tag, assignee, customer filters and pagination', async () => {
    assert.deepEqual((await ctx.api.get('/tickets?q=CRASHES')).body.map((t) => t.subject), ['Crash on save']);
    assert.deepEqual((await ctx.api.get('/tickets?tag=2fa')).body.map((t) => t.subject), ['Login fails']);
    assert.deepEqual((await ctx.api.get('/tickets?assigned_to=agent-1')).body.map((t) => t.subject), ['Login fails']);
    assert.deepEqual((await ctx.api.get('/tickets?customer_id=CUST-2')).body.map((t) => t.subject), ['Invoice question']);

    const page = await ctx.api.get('/tickets?limit=2&offset=1');
    assert.deepEqual(page.body.map((t) => t.subject), ['Crash on save', 'Invoice question']);
    assert.equal(page.headers['x-total-count'], '4', 'total ignores limit/offset');
  });
});

describe('PUT /tickets/:id', () => {
  test('merges a partial update, keeps other fields and bumps updated_at', async () => {
    const created = await seed(ctx, { metadata: { source: 'email', browser: 'Chrome' }, tags: ['a'] });
    const res = await ctx.api.put(`/tickets/${created.id}`).send({
      priority: 'high', assigned_to: 'agent-9', metadata: { device_type: 'mobile' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.priority, 'high');
    assert.equal(res.body.assigned_to, 'agent-9');
    assert.equal(res.body.subject, created.subject, 'untouched field is kept');
    assert.deepEqual(res.body.tags, ['a']);
    assert.deepEqual(res.body.metadata, { source: 'email', browser: 'Chrome', device_type: 'mobile' }, 'metadata merges key by key');
    assert.equal(res.body.created_at, created.created_at);
    assert.equal(res.body.updated_at, '2026-03-01T10:00:01.000Z');
    assert.deepEqual((await ctx.api.get(`/tickets/${created.id}`)).body, res.body, 'persisted');
  });

  test('clears assigned_to with null and ignores client-supplied server-owned fields', async () => {
    const created = await seed(ctx, { assigned_to: 'agent-1' });
    const res = await ctx.api.put(`/tickets/${created.id}`).send({
      assigned_to: null, id: 'hacked', created_at: '1999-01-01T00:00:00Z', updated_at: '1999-01-01T00:00:00Z', resolved_at: '1999-01-01T00:00:00Z',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.assigned_to, null);
    assert.equal(res.body.id, created.id);
    assert.equal(res.body.created_at, created.created_at);
    assert.equal(res.body.resolved_at, null);
    assert.notEqual(res.body.updated_at, '1999-01-01T00:00:00Z');
  });

  test('rejects invalid or unknown fields with 400 and changes nothing', async () => {
    const created = await seed(ctx);
    const res = await ctx.api.put(`/tickets/${created.id}`).send({ subject: '', status: 'open', colour: 'red', priority: 'high' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['colour', 'status', 'subject']);
    assert.deepEqual((await ctx.api.get(`/tickets/${created.id}`)).body, created, 'ticket untouched, including valid fields in the same body');
  });

  test('returns 404 for an unknown or malformed id', async () => {
    assert.equal((await ctx.api.put(`/tickets/${UNKNOWN_ID}`).send({ priority: 'low' })).status, 404);
    assert.equal((await ctx.api.put('/tickets/nope').send({ priority: 'low' })).status, 404);
  });

  test('an empty body is a no-op (200, updated_at unchanged)', async () => {
    const created = await seed(ctx);
    const res = await ctx.api.put(`/tickets/${created.id}`).send({});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, created);
  });

  test('resolved_at transitions: set on resolve, kept on close, cleared on reopen', async () => {
    const created = await seed(ctx);
    assert.equal(created.resolved_at, null);

    const resolved = (await ctx.api.put(`/tickets/${created.id}`).send({ status: 'resolved' })).body;
    assert.equal(resolved.resolved_at, '2026-03-01T10:00:01.000Z');

    ctx.clock.advance(60_000);
    const closed = (await ctx.api.put(`/tickets/${created.id}`).send({ status: 'closed' })).body;
    assert.equal(closed.resolved_at, resolved.resolved_at, 'resolved -> closed keeps the original resolution time');

    const reopened = (await ctx.api.put(`/tickets/${created.id}`).send({ status: 'in_progress' })).body;
    assert.equal(reopened.resolved_at, null);

    const other = (await ctx.api.put(`/tickets/${created.id}`).send({ priority: 'low' })).body;
    assert.equal(other.resolved_at, null, 'non-status updates never touch resolved_at');
  });
});

describe('DELETE /tickets/:id', () => {
  test('deletes with 204 and no body, then the ticket is gone; a second delete is 404', async () => {
    const created = await seed(ctx);
    const res = await ctx.api.delete(`/tickets/${created.id}`);
    assert.equal(res.status, 204);
    assert.equal(res.text, '');
    assert.equal((await ctx.api.get(`/tickets/${created.id}`)).status, 404);
    assert.equal((await ctx.api.delete(`/tickets/${created.id}`)).status, 404);
    assert.equal((await ctx.api.delete('/tickets/not-a-uuid')).status, 404);
  });
});

describe('route order: /tickets/import and /tickets/:id/auto-classify vs /tickets/:id', () => {
  test('POST /tickets/import with a valid CSV reaches the import handler: 201 + import summary', async () => {
    const csv = 'customer_id,customer_email,customer_name,subject,description\n'
      + 'CUST-1,ann@example.com,Ann,Printer,Printer is offline since Monday\n';
    const res = await ctx.api.post('/tickets/import').set('Content-Type', 'text/csv').send(csv);
    assert.equal(res.status, 201, 'not a 404 from the :id param check');
    assert.deepEqual(Object.keys(res.body).sort(), ['created_ids', 'errors', 'failed', 'format', 'successful', 'total']);
    assert.equal(res.body.successful, 1);
    assert.equal((await ctx.api.get(`/tickets/${res.body.created_ids[0]}`)).status, 200, 'the imported ticket exists');
  });

  test('GET/PUT/DELETE /tickets/import are plain 404 NOT_FOUND (never a ticket lookup), import untouched', async () => {
    for (const method of ['get', 'put', 'delete']) {
      const res = await ctx.api[method]('/tickets/import').send({});
      assert.equal(res.status, 404, method);
      assert.equal(res.body.error.code, 'NOT_FOUND', method);
    }
    const stillWorks = await ctx.api.post('/tickets/import').set('Content-Type', 'application/json').send(JSON.stringify([validTicket()]));
    assert.equal(stillWorks.status, 201);
  });

  test('POST /tickets/:id/auto-classify reaches the classifier: 200, and only classification fields change', async () => {
    const created = await seed(ctx, { subject: 'Refund', description: 'I was charged twice, please refund me.' });
    const res = await ctx.api.post(`/tickets/${created.id}/auto-classify`);
    assert.equal(res.status, 200, 'not a 404/405 from the /:id routes');
    assert.equal(res.body.category, 'billing_question');
    assert.equal(typeof res.body.confidence, 'number');

    const after = (await ctx.api.get(`/tickets/${created.id}`)).body;
    const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(created[k])).sort();
    assert.deepEqual(changed, ['category', 'classification', 'classification_history', 'updated_at']);

    // "import" is never treated as a ticket id by the auto-classify route either.
    assert.equal((await ctx.api.post('/tickets/import/auto-classify')).status, 404);
  });
});

describe('POST /tickets/import (transport, format detection and limits)', () => {
  const CSV = 'customer_id,customer_email,customer_name,subject,description\nCUST-1,ann@example.com,Ann,Printer,Printer is offline since Monday\n';

  test('detects the format by extension, then MIME type; ?format= overrides both', async () => {
    const byExt = await ctx.api.post('/tickets/import').attach('file', Buffer.from(CSV), { filename: 'export.CSV', contentType: 'application/octet-stream' });
    assert.equal(byExt.body.format, 'csv');

    // Windows browsers label .csv uploads application/vnd.ms-excel.
    const byMime = await ctx.api.post('/tickets/import').attach('file', Buffer.from(CSV), { filename: 'export', contentType: 'application/vnd.ms-excel' });
    assert.equal(byMime.status, 201);
    assert.equal(byMime.body.format, 'csv');

    const overridden = await ctx.api.post('/tickets/import?format=csv').attach('file', Buffer.from(CSV), { filename: 'data.txt', contentType: 'text/plain' });
    assert.equal(overridden.status, 201);

    const rawWithFormat = await ctx.api.post('/tickets/import?format=CSV').set('Content-Type', 'text/plain').send(CSV);
    assert.equal(rawWithFormat.status, 201);
  });

  test('unsupported or undetectable formats are 400 UNSUPPORTED_FORMAT', async () => {
    const txt = await importFixture(ctx, 'unsupported.txt');
    assert.equal(txt.status, 400);
    assert.equal(txt.body.error.code, 'UNSUPPORTED_FORMAT');

    const yaml = await ctx.api.post('/tickets/import?format=yaml').attach('file', Buffer.from(CSV), 'a.csv');
    assert.equal(yaml.status, 400);
    assert.match(yaml.body.error.message, /csv, json, xml/);
  });

  test('missing file, wrong field name, two files and a broken multipart body are 400', async () => {
    const none = await ctx.api.post('/tickets/import');
    assert.equal(none.status, 400);
    assert.equal(none.body.error.code, 'NO_FILE');

    const fieldOnly = await ctx.api.post('/tickets/import').field('note', 'no file here');
    assert.equal(fieldOnly.body.error.code, 'NO_FILE');

    const wrongField = await ctx.api.post('/tickets/import').attach('upload', Buffer.from(CSV), 'a.csv');
    assert.equal(wrongField.status, 400);
    assert.equal(wrongField.body.error.code, 'UNEXPECTED_FILE');

    const twoFiles = await ctx.api.post('/tickets/import').attach('file', Buffer.from(CSV), 'a.csv').attach('file', Buffer.from(CSV), 'b.csv');
    assert.equal(twoFiles.status, 400);
    assert.equal(twoFiles.body.error.code, 'UNEXPECTED_FILE');

    const broken = await ctx.api.post('/tickets/import')
      .set('Content-Type', 'multipart/form-data; boundary=XYZ')
      .send('--XYZ\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\nunterminated');
    assert.equal(broken.status, 400);
    assert.equal(broken.body.error.code, 'MALFORMED_MULTIPART');

    assert.equal(await ticketCount(ctx), 0);
  });

  test('files over 5 MB are 413, as multipart or raw body', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 'a');
    const multipart = await ctx.api.post('/tickets/import').attach('file', big, 'big.csv');
    assert.equal(multipart.status, 413);
    assert.equal(multipart.body.error.code, 'PAYLOAD_TOO_LARGE');

    const raw = await ctx.api.post('/tickets/import').set('Content-Type', 'text/csv').send(big.toString());
    assert.equal(raw.status, 413);
    assert.equal(raw.body.error.code, 'PAYLOAD_TOO_LARGE');
  });

  test('more than 10,000 records is 413 TOO_MANY_RECORDS and nothing is stored', async () => {
    const rows = Array.from({ length: 10_001 }, (_, i) => `C${i},u${i}@example.com,U,S,Description ${i}`);
    const csv = `customer_id,customer_email,customer_name,subject,description\n${rows.join('\n')}\n`;
    const res = await ctx.api.post('/tickets/import').set('Content-Type', 'text/csv').send(csv);
    assert.equal(res.status, 413);
    assert.equal(res.body.error.code, 'TOO_MANY_RECORDS');
    assert.equal(await ticketCount(ctx), 0);
  });
});

describe('memory store', () => {
  test('clones on the way in and out and supports replace/delete/count/clear', () => {
    const store = createMemoryStore();
    const original = { id: 'a', tags: ['x'] };
    store.insert(original);
    original.tags.push('mutated-after-insert');
    const read = store.get('a');
    assert.deepEqual(read.tags, ['x']);
    read.tags.push('mutated-after-read');
    assert.deepEqual(store.get('a').tags, ['x']);

    assert.equal(store.replace('missing', {}), undefined);
    assert.deepEqual(store.replace('a', { id: 'a', tags: [] }), { id: 'a', tags: [] });
    assert.equal(store.get('nope'), undefined);
    assert.equal(store.count(), 1);
    assert.equal(store.delete('a'), true);
    assert.equal(store.delete('a'), false);
    store.insert({ id: 'b' });
    store.clear();
    assert.equal(store.count(), 0);
    assert.deepEqual(store.list(), []);
  });
});

describe('HTTP edge cases (code review)', () => {
  test('client errors raised by Express keep their 4xx status in the error envelope (they used to be 500)', async () => {
    const badEscape = await ctx.api.get('/tickets/%E0%A4%A');
    assert.equal(badEscape.status, 400);
    assert.equal(badEscape.body.error.code, 'BAD_REQUEST');

    const charset = await ctx.api.post('/tickets')
      .set('Content-Type', 'application/json; charset=latin-9').send(JSON.stringify(validTicket()));
    assert.equal(charset.status, 415);
    assert.equal(charset.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');

    assert.equal(ctx.logs.filter((l) => l.level === 'error').length, 0, 'nothing was treated as an unhandled error');
  });

  test('a non-empty body that is not JSON is 415 on the JSON endpoints; a bodiless POST is fine', async () => {
    const text = await ctx.api.post('/tickets').set('Content-Type', 'text/plain').send(JSON.stringify(validTicket()));
    assert.equal(text.status, 415);
    assert.equal(text.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal((await ctx.api.post('/tickets').type('form').send({ subject: 'x' })).status, 415);

    const ticket = await seed(ctx);
    assert.equal((await ctx.api.put(`/tickets/${ticket.id}`).set('Content-Type', 'text/csv').send('a,b')).status, 415);
    assert.equal((await ctx.api.post(`/tickets/${ticket.id}/auto-classify`)).status, 200, 'no body, no content type: fine');
    assert.equal(await ticketCount(ctx), 1);
  });

  test('security headers: CSP without inline script, nosniff and no framing, on the UI and the API', async () => {
    for (const url of ['/', '/tickets', '/tickets/not-a-uuid']) {
      const res = await ctx.api.get(url);
      const csp = res.headers['content-security-policy'];
      assert.match(csp, /script-src 'self'(;|$)/, `${url}: no 'unsafe-inline' scripts`);
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['x-frame-options'], 'DENY');
    }
  });

  test('CORS is off by default and opt-in for exactly one origin (CORS_ORIGIN)', async () => {
    const plain = await ctx.api.get('/tickets').set('Origin', 'http://ui.example');
    assert.equal(plain.headers['access-control-allow-origin'], undefined);

    const app = createApp({ store: createMemoryStore(), logger: { info() {}, error() {} }, corsOrigin: 'http://ui.example' });
    const allowed = await request(app).get('/tickets').set('Origin', 'http://ui.example');
    assert.equal(allowed.headers['access-control-allow-origin'], 'http://ui.example');
    assert.match(allowed.headers['access-control-expose-headers'], /X-Total-Count/);
    assert.match(allowed.headers.vary, /Origin/);

    const preflight = await request(app).options('/tickets').set('Origin', 'http://ui.example').set('Access-Control-Request-Method', 'POST');
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers['access-control-allow-methods'], /POST/);
    assert.match(preflight.headers['access-control-allow-headers'], /Content-Type/);

    const other = await request(app).get('/tickets').set('Origin', 'http://evil.example');
    assert.equal(other.headers['access-control-allow-origin'], undefined);
  });

  test('the import path is matched case-insensitively like the router, so a raw JSON body still reaches it', async () => {
    const res = await ctx.api.post('/TICKETS/IMPORT').set('Content-Type', 'application/json').send(JSON.stringify([validTicket()]));
    assert.equal(res.status, 201);
    assert.equal(res.body.successful, 1);
  });

  test('any other multipart limit (more than 5 form fields) is a 400 MALFORMED_MULTIPART, not a 500', async () => {
    let req = ctx.api.post('/tickets/import');
    for (let i = 0; i < 6; i += 1) req = req.field(`f${i}`, 'x');
    const res = await req.attach('file', Buffer.from('a,b\n'), 'x.csv');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'MALFORMED_MULTIPART');
    assert.equal(await ticketCount(ctx), 0);
  });

  test('a repeated text filter is a 400, not silently one of the values', async () => {
    const res = await ctx.api.get('/tickets?q=login&q=refund');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.error.details, [{ field: 'q', message: 'must be a single value' }]);
  });
});
