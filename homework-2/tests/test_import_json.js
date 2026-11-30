import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, fixture, importFixture, importRaw, ticketCount, validTicket } from './helpers.js';

let ctx;
beforeEach(() => { ctx = createTestApp(); });

describe('JSON import', () => {
  test('imports all 20 sample tickets (array form) with tags and nested metadata', async () => {
    const res = await importFixture(ctx, 'sample_tickets.json');
    assert.equal(res.status, 201);
    assert.equal(res.body.format, 'json');
    assert.equal(res.body.total, 20);
    assert.equal(res.body.successful, 20);
    assert.equal(await ticketCount(ctx), 20);

    const source = JSON.parse(fixture('sample_tickets.json'));
    const stored = (await ctx.api.get(`/tickets?customer_id=${source[0].customer_id}`)).body[0];
    assert.deepEqual(stored.tags, source[0].tags);
    assert.deepEqual(stored.metadata, source[0].metadata);
  });

  test('accepts the {"tickets": [...]} wrapper as a raw application/json body, beyond the 1 MB JSON limit', async () => {
    // ~1.5 MB: larger than the global 1 MB JSON limit, smaller than the 5 MB import limit.
    const tickets = Array.from({ length: 3000 }, (_, i) =>
      validTicket({ customer_id: `CUST-${i}`, description: `Bulk imported ticket number ${i}. ${'x'.repeat(400)}` }));
    const body = JSON.stringify({ tickets });
    assert.ok(body.length > 1024 * 1024);
    const res = await importRaw(ctx, body, 'application/json');
    assert.equal(res.status, 201);
    assert.equal(res.body.successful, 3000);
  });

  test('partial success: 207 with per-record index errors; non-object elements are reported, not fatal', async () => {
    const res = await importFixture(ctx, 'invalid_records.json');
    assert.equal(res.status, 207);
    assert.equal(res.body.total, 6);
    assert.equal(res.body.successful, 2);
    assert.equal(res.body.failed, 4);
    assert.deepEqual(
      res.body.errors.map(({ index, field }) => `${index}:${field}`),
      ['1:subject', '2:status', '3:body', '4:tags'],
    );
    assert.ok(res.body.errors.every((e) => !('line' in e)), 'JSON errors carry an index, not a line');
  });

  test('all records invalid: 422 and nothing stored', async () => {
    const res = await importFixture(ctx, 'all_invalid.json');
    assert.equal(res.status, 422);
    assert.equal(res.body.total, 3);
    assert.equal(res.body.successful, 0);
    assert.equal(await ticketCount(ctx), 0);
  });

  test('malformed JSON and wrong document shapes are a 400 with a meaningful message', async () => {
    const malformed = await importFixture(ctx, 'malformed.json');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'MALFORMED_FILE');
    assert.match(malformed.body.error.message, /^JSON is malformed: /);

    for (const doc of ['{}', '{"tickets": "nope"}', '42', '"text"', 'null']) {
      const res = await importRaw(ctx, doc, 'application/json');
      assert.equal(res.status, 400, doc);
      assert.match(res.body.error.message, /array of tickets/, doc);
    }

    const empty = await importRaw(ctx, '[]', 'application/json');
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.code, 'NO_RECORDS');
    assert.equal(await ticketCount(ctx), 0);
  });

  test('stores XSS payloads verbatim and ignores server-owned fields in the file', async () => {
    const res = await importFixture(ctx, 'xss_ticket.json');
    assert.equal(res.status, 201);
    const ticket = (await ctx.api.get(`/tickets/${res.body.created_ids[0]}`)).body;
    assert.equal(ticket.customer_name, '<img src=x onerror=alert(1)>');
    assert.equal(ticket.subject, '<script>alert(1)</script> Profile page broken');

    const forged = await importRaw(ctx, JSON.stringify([validTicket({ id: 'forged', created_at: '1999-01-01T00:00:00Z' })]), 'application/json');
    const stored = (await ctx.api.get(`/tickets/${forged.body.created_ids[0]}`)).body;
    assert.notEqual(stored.id, 'forged');
    assert.equal(stored.created_at, '2026-03-01T10:00:00.000Z');
  });
});

describe('JSON import: per-record flags (code review)', () => {
  test('a record cannot switch auto-classification on for itself: "auto_classify" is an unknown field', async () => {
    const records = [validTicket({ auto_classify: true, description: 'I was charged twice for my subscription.' })];
    const res = await importRaw(ctx, JSON.stringify(records), 'application/json');
    assert.equal(res.status, 422);
    assert.deepEqual(res.body.errors.map((e) => [e.field, e.message]), [['auto_classify', 'is not a known ticket field']]);
    assert.equal(await ticketCount(ctx), 0);
  });
});
