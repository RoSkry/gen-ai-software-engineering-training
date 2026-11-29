import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import {
  validateTicket, CATEGORIES, PRIORITIES, STATUSES, SOURCES, DEVICE_TYPES,
} from '../src/shared/ticketSchema.js';
import { createTicket, parseTicketInput } from '../src/models/ticket.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { AppError } from '../src/utils/errors.js';

const validInput = () => ({
  customer_id: 'CUST-1001',
  customer_email: 'jane.doe@example.com',
  customer_name: 'Jane Doe',
  subject: 'Cannot log in to my account',
  description: 'I reset my password but the login page still rejects it.',
});

const fields = (result) => result.errors.map((e) => e.field).sort();
const messageFor = (result, field) => result.errors.find((e) => e.field === field)?.message;
const fixedClock = (iso) => ({ now: () => new Date(iso) });

describe('ticket validation', () => {
  test('accepts a valid ticket and trims strings', () => {
    const result = validateTicket({
      ...validInput(),
      subject: '  Cannot log in  ',
      category: 'account_access',
      priority: 'high',
      status: 'in_progress',
      assigned_to: 'agent-7',
      tags: [' login ', '2fa'],
      metadata: { source: 'web_form', browser: 'Firefox 130', device_type: 'desktop' },
    });
    assert.equal(result.valid, true);
    assert.deepEqual(result.errors, []);
    assert.equal(result.value.subject, 'Cannot log in');
    assert.deepEqual(result.value.tags, ['login', '2fa']);
    assert.deepEqual(result.value.metadata, { source: 'web_form', browser: 'Firefox 130', device_type: 'desktop' });
  });

  test('reports every missing required field at once', () => {
    const result = validateTicket({});
    assert.equal(result.valid, false);
    assert.deepEqual(fields(result), ['customer_email', 'customer_id', 'customer_name', 'description', 'subject']);
    assert.ok(result.errors.every((e) => e.message === 'is required'));
  });

  test('rejects malformed email addresses', () => {
    for (const email of ['plainaddress', 'no-at.example.com', 'a@b', 'a b@example.com', '@example.com', 'a@@example.com']) {
      const result = validateTicket({ ...validInput(), customer_email: email });
      assert.equal(messageFor(result, 'customer_email'), 'must be a valid email', `expected "${email}" to be rejected`);
    }
    const tooLong = `${'a'.repeat(250)}@example.com`;
    assert.equal(messageFor(validateTicket({ ...validInput(), customer_email: tooLong }), 'customer_email'), 'must be a valid email');
  });

  test('enforces subject length 1-200 (after trimming)', () => {
    const subjectErrors = (subject) => messageFor(validateTicket({ ...validInput(), subject }), 'subject');
    assert.equal(subjectErrors(''), 'must be 1-200 characters');
    assert.equal(subjectErrors('    '), 'must be 1-200 characters');
    assert.equal(subjectErrors('x'.repeat(201)), 'must be 1-200 characters');
    assert.equal(subjectErrors('x'), undefined);
    assert.equal(subjectErrors('x'.repeat(200)), undefined);
  });

  test('enforces description length 10-2000 (after trimming)', () => {
    const descErrors = (description) => messageFor(validateTicket({ ...validInput(), description }), 'description');
    assert.equal(descErrors('too short'), 'must be 10-2000 characters');
    assert.equal(descErrors('x'.repeat(2001)), 'must be 10-2000 characters');
    assert.equal(descErrors('x'.repeat(10)), undefined);
    assert.equal(descErrors('x'.repeat(2000)), undefined);
  });

  test('validates every enum and lists the allowed values', () => {
    const result = validateTicket({
      ...validInput(),
      category: 'spam',
      priority: 'critical',
      status: 'open',
      metadata: { source: 'fax', device_type: 'watch' },
    });
    assert.deepEqual(fields(result), ['category', 'metadata.device_type', 'metadata.source', 'priority', 'status']);
    assert.match(messageFor(result, 'category'), /account_access, technical_issue, billing_question, feature_request, bug_report, other/);
    for (const [list, values] of [[CATEGORIES, 6], [PRIORITIES, 4], [STATUSES, 5], [SOURCES, 5], [DEVICE_TYPES, 3]]) {
      assert.equal(list.length, values);
    }
    for (const value of CATEGORIES) assert.equal(validateTicket({ ...validInput(), category: value }).valid, true);
  });

  test('validates tags as an array of non-empty strings', () => {
    assert.equal(messageFor(validateTicket({ ...validInput(), tags: 'login' }), 'tags'), 'must be an array of strings');
    const result = validateTicket({ ...validInput(), tags: ['ok', 42, '  ', null] });
    assert.deepEqual(fields(result), ['tags[1]', 'tags[2]', 'tags[3]']);
    assert.equal(validateTicket({ ...validInput(), tags: [] }).valid, true);
  });

  test('validates nested metadata (type, unknown keys, field types)', () => {
    assert.equal(messageFor(validateTicket({ ...validInput(), metadata: 'web' }), 'metadata'), 'must be an object');
    assert.equal(messageFor(validateTicket({ ...validInput(), metadata: [] }), 'metadata'), 'must be an object');
    const result = validateTicket({ ...validInput(), metadata: { browser: 123, os: 'linux' } });
    assert.deepEqual(fields(result), ['metadata.browser', 'metadata.os']);
    assert.equal(validateTicket({ ...validInput(), metadata: {} }).valid, true);
  });

  test('collects ALL errors in a single pass, never just the first', () => {
    const result = validateTicket({
      customer_email: 'nope',
      customer_name: '',
      subject: 'x'.repeat(300),
      description: 'short',
      category: 'bad',
      tags: 'x',
      metadata: { source: 'fax' },
      extra: true,
    });
    assert.deepEqual(fields(result), [
      'category', 'customer_email', 'customer_id', 'customer_name', 'description',
      'extra', 'metadata.source', 'subject', 'tags',
    ]);
  });

  test('type errors: non-string values are rejected with a clear message', () => {
    const result = validateTicket({ ...validInput(), customer_id: 42, subject: ['a'], customer_name: {} });
    assert.equal(messageFor(result, 'customer_id'), 'must be a string');
    assert.equal(messageFor(result, 'subject'), 'must be a string');
    assert.equal(messageFor(result, 'customer_name'), 'must be a string');
  });

  test('assigned_to is nullable but must be a string otherwise', () => {
    assert.equal(validateTicket({ ...validInput(), assigned_to: null }).valid, true);
    assert.equal(validateTicket({ ...validInput(), assigned_to: 'agent-1' }).valid, true);
    assert.equal(messageFor(validateTicket({ ...validInput(), assigned_to: 5 }), 'assigned_to'), 'must be a string');
  });

  test('partial mode (PUT): required fields optional, provided fields still validated', () => {
    assert.equal(validateTicket({}, { partial: true }).valid, true);
    assert.equal(validateTicket({ status: 'resolved' }, { partial: true }).valid, true);
    const result = validateTicket({ subject: '', priority: 'nope' }, { partial: true });
    assert.deepEqual(fields(result), ['priority', 'subject']);
  });

  test('rejects unknown fields but silently drops server-owned ones', () => {
    const result = validateTicket({
      ...validInput(), id: 'client-id', created_at: '2000-01-01', updated_at: '2000-01-01', resolved_at: '2000-01-01',
    });
    assert.equal(result.valid, true);
    for (const key of ['id', 'created_at', 'updated_at', 'resolved_at']) assert.equal(key in result.value, false);
    assert.equal(messageFor(validateTicket({ ...validInput(), colour: 'red' }), 'colour'), 'is not a known ticket field');
  });

  test('rejects non-object input with a single body error', () => {
    for (const input of [null, undefined, 'text', 42, []]) {
      const result = validateTicket(input);
      assert.equal(result.valid, false);
      assert.deepEqual(result.errors, [{ field: 'body', message: 'must be a JSON object' }]);
    }
  });
});

describe('ticket creation (server-generated fields)', () => {
  const clock = fixedClock('2026-03-01T10:00:00.000Z');

  test('generates a UUID id and equal ISO created_at/updated_at from the clock', () => {
    const ticket = createTicket(validInput(), { clock });
    assert.match(ticket.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(ticket.created_at, '2026-03-01T10:00:00.000Z');
    assert.equal(ticket.updated_at, ticket.created_at);
    assert.notEqual(createTicket(validInput(), { clock }).id, ticket.id);
  });

  test('applies defaults and a null resolved_at / assigned_to', () => {
    const ticket = createTicket(validInput(), { clock });
    assert.equal(ticket.category, 'other');
    assert.equal(ticket.priority, 'medium');
    assert.equal(ticket.status, 'new');
    assert.equal(ticket.resolved_at, null);
    assert.equal(ticket.assigned_to, null);
    assert.deepEqual(ticket.tags, []);
    assert.deepEqual(ticket.metadata, { source: 'api' });
  });

  test('ignores client-supplied id and timestamps', () => {
    const ticket = createTicket(
      { ...validInput(), id: 'hacked', created_at: '1999-01-01T00:00:00Z', updated_at: '1999-01-01T00:00:00Z', resolved_at: '1999-01-01T00:00:00Z' },
      { clock },
    );
    assert.notEqual(ticket.id, 'hacked');
    assert.equal(ticket.created_at, '2026-03-01T10:00:00.000Z');
    assert.equal(ticket.resolved_at, null);
  });

  test('sets resolved_at when created already resolved or closed', () => {
    assert.equal(createTicket({ ...validInput(), status: 'resolved' }, { clock }).resolved_at, '2026-03-01T10:00:00.000Z');
    assert.equal(createTicket({ ...validInput(), status: 'closed' }, { clock }).resolved_at, '2026-03-01T10:00:00.000Z');
    assert.equal(createTicket({ ...validInput(), status: 'waiting_customer' }, { clock }).resolved_at, null);
  });

  test('uses an injected id generator', () => {
    const ticket = createTicket(validInput(), { clock, idGenerator: () => 'fixed-id' });
    assert.equal(ticket.id, 'fixed-id');
  });

  test('throws one 400 AppError carrying every field error', () => {
    assert.throws(
      () => createTicket({ customer_email: 'bad', subject: '' }, { clock }),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.status, 400);
        assert.equal(err.code, 'VALIDATION_ERROR');
        assert.deepEqual(
          err.details.map((d) => d.field).sort(),
          ['customer_email', 'customer_id', 'customer_name', 'description', 'subject'],
        );
        return true;
      },
    );
  });

  test('HTTP: validation failure is ONE 400 response listing all errors in the error envelope', async () => {
    const app = express();
    app.use(express.json());
    app.post('/probe', (req, res) => res.status(201).json(parseTicketInput(req.body)));
    app.use(errorHandler({ error() {} }));

    const bad = await request(app).post('/probe').send({ customer_email: 'bad', subject: '', category: 'x' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      bad.body.error.details.map((d) => d.field).sort(),
      ['category', 'customer_email', 'customer_id', 'customer_name', 'description', 'subject'],
    );

    const good = await request(app).post('/probe').send(validInput());
    assert.equal(good.status, 201);
  });
});

describe('shared schema module', () => {
  test('is browser-safe: no imports and no Node-only APIs', () => {
    const source = readFileSync(new URL('../src/shared/ticketSchema.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /^\s*import\s/m);
    assert.doesNotMatch(source, /node:|require\(|process\.|Buffer/);
  });
});

describe('coverage completeness', () => {
  // Node's built-in coverage only reports files that a test actually loads: a src/ file that no
  // test imports is silently missing from the report, which inflates the percentage. Importing
  // every module here keeps the report complete, including for files added later.
  test('every src/ module except the server bootstrap is loaded by the test run', async () => {
    const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true })
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.js') && f !== 'server.js');
    assert.ok(files.length >= 20, `expected to find the src/ modules, found ${files.length}`);
    for (const file of files) {
      const mod = await import(new URL(`../src/${file}`, import.meta.url));
      assert.ok(Object.keys(mod).length > 0, `${file} exports something`);
    }
  });
});

describe('field length limits (code review)', () => {
  test('every free-text field and the tag list are bounded; the limits themselves are accepted', () => {
    const over = validateTicket({
      ...validInput(),
      customer_id: 'i'.repeat(101),
      customer_name: 'n'.repeat(201),
      assigned_to: 'a'.repeat(101),
      tags: ['t'.repeat(101)],
      metadata: { browser: 'b'.repeat(201) },
    });
    assert.deepEqual(fields(over), ['assigned_to', 'customer_id', 'customer_name', 'metadata.browser', 'tags[0]']);
    assert.equal(messageFor(over, 'customer_id'), 'must be 1-100 characters');
    assert.equal(messageFor(over, 'customer_name'), 'must be 1-200 characters');
    assert.equal(messageFor(over, 'tags[0]'), 'must be at most 100 characters');

    const tooMany = validateTicket({ ...validInput(), tags: Array.from({ length: 21 }, (_, i) => `t${i}`) });
    assert.deepEqual(fields(tooMany), ['tags']);
    assert.equal(messageFor(tooMany, 'tags'), 'must have at most 20 tags');

    const atLimit = validateTicket({
      ...validInput(),
      customer_id: 'i'.repeat(100),
      customer_name: 'n'.repeat(200),
      assigned_to: 'a'.repeat(100),
      tags: Array.from({ length: 20 }, () => 't'.repeat(100)),
      metadata: { browser: 'b'.repeat(200) },
    });
    assert.equal(atLimit.valid, true, JSON.stringify(atLimit.errors));
  });
});
