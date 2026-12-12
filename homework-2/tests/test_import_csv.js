import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, importFixture, importRaw, ticketCount } from './helpers.js';

const HEADER = 'customer_id,customer_email,customer_name,subject,description';
const row = (id, extra = '') => `CUST-${id},user${id}@example.com,User ${id},Subject ${id},Description number ${id}${extra}`;

let ctx;
beforeEach(() => { ctx = createTestApp(); });

const byCustomer = async (customerId) =>
  (await ctx.api.get(`/tickets?customer_id=${encodeURIComponent(customerId)}`)).body[0];

describe('CSV import', () => {
  test('imports all 50 sample tickets: 201 with a complete summary', async () => {
    const res = await importFixture(ctx, 'sample_tickets.csv');
    assert.equal(res.status, 201);
    assert.equal(res.body.format, 'csv');
    assert.equal(res.body.total, 50);
    assert.equal(res.body.successful, 50);
    assert.equal(res.body.failed, 0);
    assert.deepEqual(res.body.errors, []);
    assert.equal(new Set(res.body.created_ids).size, 50);
    assert.equal(await ticketCount(ctx), 50);
  });

  test('maps tags (semicolon list) and metadata_* columns; empty cells fall back to defaults', async () => {
    await importFixture(ctx, 'sample_tickets.csv');
    const first = await byCustomer('CUST-1000'); // no assigned_to in the file
    assert.deepEqual(first.tags, ['login']);
    assert.deepEqual(first.metadata, { source: 'web_form', browser: 'Samsung Internet 26', device_type: 'desktop' });
    assert.equal(first.assigned_to, null);

    const blank = await byCustomer('CUST-1003'); // category/priority cells left empty
    assert.equal(blank.category, 'other');
    assert.equal(blank.priority, 'medium');

    const twoTags = (await ctx.api.get('/tickets')).body.find((t) => t.tags.length === 2);
    assert.ok(twoTags, 'at least one row has a two-tag list');
  });

  test('handles RFC 4180 quoting: commas, escaped quotes, multi-line cells and HTML text kept verbatim', async () => {
    await importFixture(ctx, 'sample_tickets.csv');
    const quoted = await byCustomer('CUST-1001');
    assert.equal(quoted.description, 'The export fails with "Error 500", then the app crashes; this happens on every report.');
    assert.equal((await byCustomer('CUST-1002')).subject, 'Invoice, refund and payment questions');

    const all = (await ctx.api.get('/tickets')).body;
    assert.ok(all.some((t) => t.description.includes('\n1. ')), 'a multi-line "steps to reproduce" cell survives');

    const xss = await byCustomer('CUST-1005');
    assert.equal(xss.subject, '<script>alert(1)</script> Profile page broken');
    assert.deepEqual(xss.tags, ['<script>alert(1)</script>', '<b>bold</b>']);
  });

  test('partial success: 207 with per-record index, line, field and message; valid rows are stored', async () => {
    const res = await importFixture(ctx, 'invalid_records.csv');
    assert.equal(res.status, 207);
    assert.equal(res.body.total, 5);
    assert.equal(res.body.successful, 2);
    assert.equal(res.body.failed, 3);
    assert.equal(res.body.created_ids.length, 2);
    assert.deepEqual(
      res.body.errors.map(({ index, line, field }) => ({ index, line, field })),
      [
        { index: 1, line: 3, field: 'customer_email' },
        { index: 2, line: 4, field: 'description' },
        { index: 3, line: 5, field: 'category' },
        { index: 3, line: 5, field: 'priority' },
      ],
    );
    assert.match(res.body.errors[0].message, /valid email/);
    assert.equal(await ticketCount(ctx), 2);
  });

  test('no valid row at all: 422 with the summary, nothing stored', async () => {
    const csv = `${HEADER}\nCUST-1,bad-email,Ann,Subject,Description long enough\nCUST-2,b@example.com,Bob,,short\n`;
    const res = await importRaw(ctx, csv, 'text/csv');
    assert.equal(res.status, 422);
    assert.equal(res.body.successful, 0);
    assert.equal(res.body.failed, 2);
    assert.deepEqual(res.body.errors.map((e) => e.field).sort(), ['customer_email', 'description', 'subject']);
    assert.equal(await ticketCount(ctx), 0);
  });

  test('whole-file failures are 400 with a meaningful message: unclosed quote, empty file, header only, ragged row', async () => {
    const malformed = await importFixture(ctx, 'malformed.csv');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'MALFORMED_FILE');
    assert.match(malformed.body.error.message, /CSV is malformed \(line \d+\).*Quote Not Closed/);

    const empty = await importFixture(ctx, 'empty.csv');
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.code, 'EMPTY_FILE');

    const headerOnly = await importFixture(ctx, 'header_only.csv');
    assert.equal(headerOnly.status, 400);
    assert.equal(headerOnly.body.error.code, 'NO_RECORDS');

    const ragged = await importRaw(ctx, `${HEADER}\n${row(1)},extra-cell\n`, 'text/csv');
    assert.equal(ragged.status, 400);
    assert.match(ragged.body.error.message, /line 2/);

    assert.equal(await ticketCount(ctx), 0);
  });

  test('validates the header once: unknown, missing and duplicated columns are a single 400', async () => {
    const res = await importRaw(ctx, 'customer_id,customer_id,colour,subject,description\nA,A,red,S,Desc long enough\n', 'text/csv');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'MALFORMED_FILE');
    assert.deepEqual(
      res.body.error.details.map((d) => `${d.field}: ${d.message}`).sort(),
      ['colour: unknown column', 'customer_email: required column is missing',
        'customer_id: duplicated column', 'customer_name: required column is missing'],
    );
  });

  test('accepts BOM, LF or CRLF, any column order and header case; ignores server-owned columns', async () => {
    const csv = '﻿Description,Subject,Customer_Name,customer_email,customer_id,id,created_at\r\n'
      + 'Printer is not printing at all,Printer,Ann,ann@example.com,CUST-7,hacked-id,1999-01-01\r\n';
    const res = await importRaw(ctx, csv, 'text/csv');
    assert.equal(res.status, 201);
    const ticket = (await ctx.api.get(`/tickets/${res.body.created_ids[0]}`)).body;
    assert.equal(ticket.subject, 'Printer');
    assert.equal(ticket.customer_name, 'Ann');
    assert.notEqual(ticket.id, 'hacked-id');
    assert.notEqual(ticket.created_at, '1999-01-01');
  });

  test('reports the START line of each record, also around multi-line cells, with LF and CRLF', async () => {
    // header L1, CUST-1 L2, CUST-2 L3-5 (invalid, multi-line), blank L6, CUST-3 L7 (invalid)
    const lf = `${HEADER}\n${row(1)}\nCUST-2,nope,User 2,Subject 2,"Line one\nline two\nline three"\n\nCUST-3,nope,User 3,Subject 3,Description three\n`;
    for (const [label, csv] of [['LF', lf], ['CRLF', lf.replace(/\n/g, '\r\n')]]) {
      const res = await importRaw(ctx, csv, 'text/csv');
      assert.equal(res.status, 207, label);
      assert.deepEqual(res.body.errors.map(({ index, line }) => ({ index, line })), [{ index: 1, line: 3 }, { index: 2, line: 7 }], label);
    }
  });
});

describe('CSV import: encoding and delimiter (code review)', () => {
  const HEADER = 'customer_id,customer_email,customer_name,subject,description\n';

  test('a non-UTF-8 file (Excel "ANSI") is a 400 instead of silently storing garbled text', async () => {
    const latin1 = Buffer.from(`${HEADER}C-9,j@example.com,Jos\xe9 Mu\xf1oz,Caf\xe9 order,The description text\n`, 'latin1');
    const res = await importRaw(ctx, latin1, 'text/csv');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_ENCODING');
    assert.match(res.body.error.message, /UTF-8/);
    assert.equal(await ticketCount(ctx), 0);
  });

  test('UTF-8 text with accents, with or without a BOM, imports unchanged', async () => {
    const body = Buffer.from(`${HEADER}C-9,j@example.com,José Muñoz,Café order,The description text\n`, 'utf8');
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]);
    for (const bytes of [body, withBom]) {
      const res = await importRaw(ctx, bytes, 'text/csv');
      assert.equal(res.status, 201);
      const stored = (await ctx.api.get(`/tickets/${res.body.created_ids[0]}`)).body;
      assert.equal(stored.customer_name, 'José Muñoz');
      assert.equal(stored.subject, 'Café order');
    }
  });

  test('a semicolon-separated file (European Excel) gets a message that names the delimiter', async () => {
    const res = await importRaw(ctx, HEADER.replaceAll(',', ';') + 'C;a@example.com;A;S;Long enough text\n', 'text/csv');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'MALFORMED_FILE');
    assert.match(res.body.error.message, /separated by commas/);
  });
});
