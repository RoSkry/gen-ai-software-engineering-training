// End-to-end workflows against a REAL HTTP server (real clock, real logger, fetch as the client).
// TASKS.md Task 6: lifecycle, bulk import + auto-classification, 20+ concurrent requests,
// combined category+priority filtering. Plus one error-path flow.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './live.js';
import { validTicket } from './helpers.js';
import { CATEGORIES, PRIORITIES } from '../src/shared/ticketSchema.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const idsOf = (tickets) => new Set(tickets.map((t) => t.id));

/** Start a server that is closed automatically when the test ends. */
async function server(t) {
  const srv = await startServer();
  t.after(() => srv.close());
  return srv;
}

describe('ticket lifecycle', () => {
  test('create -> classify -> progress -> waiting -> resolve -> close -> reopen -> delete', async (t) => {
    const srv = await server(t);

    // create
    const created = await srv.post('/tickets', validTicket({
      subject: 'Cannot log in after the password reset',
      description: 'I cannot log in: the password reset email never arrives. This is blocking my whole team, please help asap.',
      tags: ['login'],
      metadata: { source: 'web_form', browser: 'Firefox 133', device_type: 'desktop' },
    }));
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal(created.headers.get('location'), `/tickets/${id}`);
    assert.equal(created.body.status, 'new');
    assert.equal(created.body.resolved_at, null);
    assert.equal(created.body.classification, null, 'not classified until asked');
    assert.match(created.body.created_at, ISO);
    assert.equal(created.body.created_at, created.body.updated_at);

    // read back: identical to what create returned
    assert.deepEqual((await srv.get(`/tickets/${id}`)).body, created.body);

    // classify: log in + password -> account_access; "blocking" and "asap" -> high
    const classified = await srv.post(`/tickets/${id}/auto-classify`);
    assert.equal(classified.status, 200);
    assert.equal(classified.body.category, 'account_access');
    assert.equal(classified.body.priority, 'high');
    assert.ok(classified.body.confidence > 0 && classified.body.confidence <= 1);
    assert.ok(classified.body.reasoning.length > 0);
    assert.ok(classified.body.keywords_found.length > 0);
    assert.equal(classified.body.applied, true);
    assert.equal(classified.body.ticket.category, 'account_access');
    assert.equal(classified.body.ticket.classification_history.length, 1);
    assert.ok(classified.body.ticket.updated_at >= created.body.updated_at);

    // work on it
    const started = await srv.put(`/tickets/${id}`, { status: 'in_progress', assigned_to: 'agent-7' });
    assert.equal(started.status, 200);
    assert.equal(started.body.status, 'in_progress');
    assert.equal(started.body.assigned_to, 'agent-7');
    assert.equal(started.body.resolved_at, null);
    assert.equal(started.body.category, 'account_access', 'a status change leaves the classification alone');

    assert.equal((await srv.put(`/tickets/${id}`, { status: 'waiting_customer' })).body.status, 'waiting_customer');

    // resolve -> resolved_at is set; close keeps the original resolution time
    const resolved = await srv.put(`/tickets/${id}`, { status: 'resolved' });
    assert.equal(resolved.body.status, 'resolved');
    assert.match(resolved.body.resolved_at, ISO);
    const closed = await srv.put(`/tickets/${id}`, { status: 'closed' });
    assert.equal(closed.body.status, 'closed');
    assert.equal(closed.body.resolved_at, resolved.body.resolved_at);

    // reopen clears resolved_at
    const reopened = await srv.put(`/tickets/${id}`, { status: 'in_progress' });
    assert.equal(reopened.body.resolved_at, null);
    assert.ok(reopened.body.updated_at >= closed.body.updated_at);

    // the decision trail is readable
    const trail = await srv.get(`/tickets/${id}/classifications`);
    assert.equal(trail.body.history.length, 1);
    assert.equal(trail.body.classification.source, 'auto');

    // delete
    assert.equal((await srv.del(`/tickets/${id}`)).status, 204);
    const gone = await srv.get(`/tickets/${id}`);
    assert.equal(gone.status, 404);
    assert.equal(gone.body.error.code, 'NOT_FOUND');
    assert.deepEqual((await srv.get('/tickets')).body, []);
    assert.equal((await srv.del(`/tickets/${id}`)).status, 404, 'deleting twice is a 404');
  });
});

describe('bulk import with auto-classification', () => {
  // Records WITHOUT category/priority: the classifier decides.
  const UNLABELLED = [
    ['billing_question', 'medium', 'I was charged twice and need a refund for the duplicate payment.'],
    ['account_access', 'urgent', "I can't access my account: the login keeps failing after the password reset."],
    ['bug_report', 'medium', 'Steps to reproduce: 1. Open settings 2. Click save. Expected: saved. Actual: error.'],
    ['feature_request', 'low', 'Suggestion: it would be great to have a dark mode in the app.'],
    ['technical_issue', 'high', 'The export crashes with an error every time I press the button, this is important.'],
    ['other', 'medium', 'Hello, could you tell me your office hours over the holidays?'],
  ];

  test('?auto_classify=true categorises and prioritises every imported record', async (t) => {
    const srv = await server(t);
    const records = UNLABELLED.map(([, , description], i) => validTicket({
      customer_id: `CUST-${i}`, subject: `Imported ticket ${i}`, description,
    }));

    const res = await srv.uploadBytes(Buffer.from(JSON.stringify(records)), 'unlabelled.json', '?auto_classify=true');
    assert.equal(res.status, 201);
    assert.deepEqual([res.body.total, res.body.successful, res.body.failed], [6, 6, 0]);
    assert.equal(res.body.created_ids.length, 6);

    for (const [i, [category, priority]] of UNLABELLED.entries()) {
      const ticket = (await srv.get(`/tickets/${res.body.created_ids[i]}`)).body;
      assert.equal(ticket.subject, `Imported ticket ${i}`);
      assert.equal(ticket.category, category, `record ${i} category`);
      assert.equal(ticket.priority, priority, `record ${i} priority`);
      const c = ticket.classification;
      assert.equal(c.source, 'auto');
      assert.equal(c.manual_override, false);
      assert.ok(c.confidence >= 0 && c.confidence <= 1);
      assert.ok(c.reasoning.length > 0);
      assert.equal(ticket.classification_history.length, 1);
    }
    // no keyword at all -> "other" with the documented confidence 0.2
    const other = (await srv.get(`/tickets/${res.body.created_ids[5]}`)).body;
    assert.equal(other.classification.confidence, 0.2);
  });

  test('without the flag nothing is classified; with it, values stated in the file still win', async (t) => {
    const srv = await server(t);

    // plain import: unlabelled tickets get the defaults and no classification
    const plain = await srv.uploadBytes(Buffer.from(JSON.stringify([validTicket({ description: 'I was charged twice and need a refund.' })])), 'a.json');
    assert.equal(plain.status, 201);
    const untouched = (await srv.get(`/tickets/${plain.body.created_ids[0]}`)).body;
    assert.deepEqual([untouched.category, untouched.priority, untouched.classification], ['other', 'medium', null]);

    // the 20-record sample file states category and priority for every record
    const file = JSON.parse(srv.fixtureBytes('sample_tickets.json'));
    const res = await srv.uploadFixture('sample_tickets.json', '?auto_classify=true');
    assert.equal(res.status, 201);
    assert.equal(res.body.successful, file.length);

    // created_ids follow the file order
    let stated = 0;
    let decided = 0;
    for (const [i, record] of file.entries()) {
      const ticket = (await srv.get(`/tickets/${res.body.created_ids[i]}`)).body;
      assert.equal(ticket.customer_id, record.customer_id, `record ${i} is the ticket created from it`);
      const given = ['category', 'priority'].filter((f) => record[f]);
      for (const field of given) assert.equal(ticket[field], record[field], `${field} stated in the file wins`);
      assert.deepEqual(ticket.classification.overridden_fields, given, 'exactly the stated fields are manual overrides');
      assert.equal(ticket.classification.source, 'auto', 'the auto-classification ran as well');
      assert.ok(ticket.classification.confidence >= 0 && ticket.classification.confidence <= 1);

      if (given.length === 0) {
        decided += 1; // nothing stated: the classifier's decision is what the ticket now has
        assert.equal(ticket.category, ticket.classification.category);
        assert.equal(ticket.priority, ticket.classification.priority);
      } else {
        stated += 1;
      }
    }
    assert.ok(stated > 0 && decided > 0, 'the sample file exercises both paths (stated values and classifier decisions)');
  });
});

describe('concurrent operations', () => {
  const N = 25;

  test(`${N} concurrent creates: every ticket stored once, unique ids, none lost`, async (t) => {
    const srv = await server(t);
    const results = await Promise.all(Array.from({ length: N }, (_, i) => srv.post('/tickets', validTicket({
      customer_id: `C-${i}`, subject: `Concurrent ticket ${i}`, description: `Concurrent ticket number ${i} for the load check.`,
    }))));

    assert.ok(results.every((r) => r.status === 201));
    assert.equal(new Set(results.map((r) => r.body.id)).size, N, 'ids are unique');
    const list = (await srv.get('/tickets')).body;
    assert.equal(list.length, N);
    assert.equal(srv.store.count(), N);
    assert.deepEqual(idsOf(list), idsOf(results.map((r) => r.body)));
  });

  test(`${3 * N} concurrent reads, updates and classifications on different tickets`, async (t) => {
    const srv = await server(t);
    const tickets = [];
    for (let i = 0; i < N; i += 1) {
      tickets.push((await srv.post('/tickets', validTicket({
        customer_id: `C-${i}`, subject: `Mixed ticket ${i}`, description: 'The app crashes with an error when I open the page.',
      }))).body);
    }

    const results = await Promise.all(tickets.flatMap((ticket) => [
      srv.get(`/tickets/${ticket.id}`),
      srv.put(`/tickets/${ticket.id}`, { status: 'in_progress' }),
      srv.post(`/tickets/${ticket.id}/auto-classify`),
    ]));
    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.filter((r) => r.status !== 200).map((r) => r.body)));

    const after = (await srv.get('/tickets')).body;
    assert.equal(after.length, N, 'no ticket lost or duplicated');
    for (const ticket of after) {
      assert.equal(ticket.status, 'in_progress');
      assert.equal(ticket.classification_history.length, 1);
      assert.equal(ticket.category, 'technical_issue');
    }
  });

  test('concurrent requests on the SAME ticket stay atomic: no lost history, one winner per delete', async (t) => {
    const srv = await server(t);
    const { id } = (await srv.post('/tickets', validTicket())).body;

    // 20 simultaneous classifications: every decision is appended exactly once
    const classified = await Promise.all(Array.from({ length: 20 }, () => srv.post(`/tickets/${id}/auto-classify`)));
    assert.ok(classified.every((r) => r.status === 200));
    assert.equal((await srv.get(`/tickets/${id}/classifications`)).body.history.length, 20);

    // 20 simultaneous updates: the ticket ends up with exactly ONE of the written values
    const writes = await Promise.all(Array.from({ length: 20 }, (_, i) => srv.put(`/tickets/${id}`, { tags: [`writer-${i}`] })));
    assert.ok(writes.every((r) => r.status === 200));
    const { tags } = (await srv.get(`/tickets/${id}`)).body;
    assert.equal(tags.length, 1);
    assert.match(tags[0], /^writer-\d+$/);

    // 10 simultaneous deletes: exactly one wins
    const deletes = await Promise.all(Array.from({ length: 10 }, () => srv.del(`/tickets/${id}`)));
    assert.equal(deletes.filter((r) => r.status === 204).length, 1);
    assert.equal(deletes.filter((r) => r.status === 404).length, 9);
    assert.equal(srv.store.count(), 0);
  });
});

describe('combined filtering', () => {
  test('category + priority (+ status) filters AND together and agree with filtering the full list', async (t) => {
    const srv = await server(t);
    for (const name of ['sample_tickets.csv', 'sample_tickets.json', 'sample_tickets.xml']) {
      assert.equal((await srv.uploadFixture(name)).status, 201);
    }
    const all = (await srv.get('/tickets')).body;
    assert.equal(all.length, 100);

    let nonEmpty = 0;
    let strictlySmaller = 0;
    for (const category of CATEGORIES) {
      for (const priority of PRIORITIES) {
        const res = await srv.get(`/tickets?category=${category}&priority=${priority}`);
        assert.equal(res.status, 200);
        const expected = all.filter((x) => x.category === category && x.priority === priority);
        assert.deepEqual(idsOf(res.body), idsOf(expected), `${category} + ${priority}`);
        assert.equal(Number(res.headers.get('x-total-count')), expected.length);
        if (expected.length > 0) nonEmpty += 1;

        const byCategory = all.filter((x) => x.category === category).length;
        const byPriority = all.filter((x) => x.priority === priority).length;
        if (expected.length > 0 && expected.length < Math.min(byCategory, byPriority)) strictlySmaller += 1;
      }
    }
    assert.ok(nonEmpty >= 10, `the sample data covers many combinations (found ${nonEmpty})`);
    assert.ok(strictlySmaller > 0, 'AND is stricter than either filter alone (it is not an OR)');

    // a third filter narrows further
    const [first] = all;
    const triple = await srv.get(`/tickets?category=${first.category}&priority=${first.priority}&status=${first.status}`);
    const expectedTriple = all.filter((x) => x.category === first.category && x.priority === first.priority && x.status === first.status);
    assert.deepEqual(idsOf(triple.body), idsOf(expectedTriple));
    assert.ok(triple.body.length >= 1);

    // newest first
    const created = (await srv.get('/tickets')).body.map((x) => x.created_at);
    assert.deepEqual(created, [...created].sort().reverse());

    // an invalid enum is rejected, not silently ignored
    const bad = await srv.get('/tickets?category=nonsense&priority=high');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    assert.equal(bad.body.error.details[0].field, 'category');
  });
});

describe('error path', () => {
  test('failures are reported precisely and never leave partial or corrupt data behind', async (t) => {
    const srv = await server(t);

    // 1. an invalid create reports EVERY problem at once and stores nothing
    const invalid = await srv.post('/tickets', { customer_email: 'nope', subject: '', description: 'short', category: 'bogus' });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
    const fields = invalid.body.error.details.map((d) => d.field);
    for (const expected of ['customer_id', 'customer_name', 'customer_email', 'subject', 'description', 'category']) {
      assert.ok(fields.includes(expected), `${expected} is reported`);
    }
    assert.equal(srv.store.count(), 0);

    // 2. unknown and malformed ids
    assert.equal((await srv.get('/tickets/123e4567-e89b-42d3-a456-426614174000')).status, 404);
    assert.equal((await srv.get('/tickets/not-a-uuid')).status, 404);
    assert.equal((await srv.post('/tickets/123e4567-e89b-42d3-a456-426614174000/auto-classify')).status, 404);

    // 3. unusable files are rejected whole (400) and create nothing
    const malformed = await srv.uploadFixture('malformed.csv');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'MALFORMED_FILE');
    const xxe = await srv.uploadFixture('xxe.xml');
    assert.equal(xxe.status, 400);
    assert.equal(xxe.body.error.code, 'XML_DTD_FORBIDDEN');
    assert.equal(srv.store.count(), 0);

    // 4. a mixed file is a 207: the valid records are stored, the invalid ones reported by position
    const mixed = await srv.uploadFixture('invalid_records.json');
    assert.equal(mixed.status, 207);
    assert.ok(mixed.body.successful > 0 && mixed.body.failed > 0);
    assert.equal(mixed.body.successful + mixed.body.failed, mixed.body.total);
    assert.ok(mixed.body.errors.every((e) => Number.isInteger(e.index) && e.field && e.message));
    assert.equal(srv.store.count(), mixed.body.successful, 'exactly the valid records were stored');
    assert.equal((await srv.get('/tickets')).body.length, mixed.body.created_ids.length);

    // 5. an invalid update is rejected atomically: the ticket is unchanged
    const id = mixed.body.created_ids[0];
    const before = (await srv.get(`/tickets/${id}`)).body;
    const rejected = await srv.put(`/tickets/${id}`, { status: 'bogus', subject: 'Changed subject' });
    assert.equal(rejected.status, 400);
    assert.deepEqual((await srv.get(`/tickets/${id}`)).body, before);

    // 6. a bad query flag is a 400, not a silent default
    const badFlag = await srv.post(`/tickets/${id}/auto-classify?force=maybe`);
    assert.equal(badFlag.status, 400);
    assert.equal((await srv.get(`/tickets/${id}`)).body.classification_history.length, before.classification_history.length);
  });
});
