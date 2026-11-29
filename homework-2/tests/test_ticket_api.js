import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, seed, validTicket } from './helpers.js';
import { createMemoryStore } from '../src/store/memoryStore.js';

const UNKNOWN_ID = '123e4567-e89b-42d3-a456-426614174000';
const ids = (res) => res.body.map((t) => t.id);

let ctx;
beforeEach(() => { ctx = createTestApp(); });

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
  // Today /import and /auto-classify do not exist, so these checks only prove that the :id
  // routes never treat "import" as a ticket. The tests marked todo are completed in P3/P4.
  test('GET/PUT/DELETE /tickets/import are plain 404 NOT_FOUND (never a ticket lookup)', async () => {
    for (const method of ['get', 'put', 'delete']) {
      const res = await ctx.api[method]('/tickets/import').send({});
      assert.equal(res.status, 404, method);
      assert.equal(res.body.error.code, 'NOT_FOUND', method);
    }
  });

  test.todo('P3: POST /tickets/import with a valid CSV -> 201 + import summary (not captured by /:id)');
  test.todo('P4: POST /tickets/:id/auto-classify -> 200 with category/confidence (not captured by /:id)');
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
