// Performance benchmarks with EXPLICIT time budgets. Each test measures with performance.now(),
// prints what it measured, and fails when the budget is exceeded. The budgets are deliberately
// generous (10x to 50x of what a laptop needs) so a slow CI machine or a busy test
// run does not make them flaky; they exist to catch an accidental O(n^2) or a blocking call,
// not to micro-tune. The measured numbers go into docs/TESTING_GUIDE.md (benchmark table).
// Requests are timed through srv.fast() (keep-alive node:http), not fetch(): see tests/live.js.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { startServer } from './live.js';
import { validTicket } from './helpers.js';
import { classify } from '../src/services/classifier.js';
import { createTicket } from '../src/models/ticket.js';
import { systemClock } from '../src/utils/clock.js';
import { CATEGORIES, PRIORITIES, STATUSES } from '../src/shared/ticketSchema.js';

/** The time budgets, in milliseconds. */
const BUDGET = Object.freeze({
  create1000: 3_000, // 1,000 sequential POST /tickets over HTTP (keep-alive connection)
  classify1000: 500, // 1,000 pure classifier calls
  filter5000: 5_000, // 20 combined-filter GET /tickets requests over 5,000 stored tickets
  importCsv50: 1_000, // one multipart upload of the 50-row sample CSV
  concurrentGets50: 2_000, // 50 simultaneous GET /tickets
  importJson2000: 3_000, // one upload of a generated 2,000-record JSON file
});

const results = [];

/** Time `fn`, record the numbers, and fail the test when the budget is exceeded. */
async function bench(t, name, budgetMs, fn) {
  const start = performance.now();
  const value = await fn();
  const ms = performance.now() - start;
  results.push({ name, ms, budgetMs });
  t.diagnostic(`${name}: ${ms.toFixed(1)} ms (budget ${budgetMs} ms)`);
  assert.ok(ms <= budgetMs, `${name} took ${ms.toFixed(1)} ms, over the ${budgetMs} ms budget`);
  return { value, ms };
}

after(() => {
  const width = Math.max(...results.map((r) => r.name.length));
  const lines = results.map((r) => `  ${r.name.padEnd(width)}  ${r.ms.toFixed(1).padStart(9)} ms   budget ${String(r.budgetMs).padStart(6)} ms   (${(r.budgetMs / r.ms).toFixed(0)}x headroom)`);
  console.log(`\nPerformance results\n${lines.join('\n')}\n`);
});

async function server(t) {
  const srv = await startServer();
  t.after(() => srv.close());
  return srv;
}

/** Put `n` tickets straight into the store (not timed): spread over every category, priority and status. */
function seedStore(srv, n) {
  const seeded = [];
  for (let i = 0; i < n; i += 1) {
    const ticket = createTicket(validTicket({
      customer_id: `C-${i}`,
      subject: `Seeded ticket ${i}`,
      description: `Seeded ticket number ${i} used for the filtering benchmark.`,
      category: CATEGORIES[i % CATEGORIES.length],
      priority: PRIORITIES[Math.floor(i / CATEGORIES.length) % PRIORITIES.length],
      status: STATUSES[Math.floor(i / (CATEGORIES.length * PRIORITIES.length)) % STATUSES.length],
    }), { clock: systemClock });
    srv.store.insert(ticket);
    seeded.push(ticket);
  }
  return seeded;
}

describe('performance budgets', () => {
  test('creates 1,000 tickets over HTTP', async (t) => {
    const srv = await server(t);
    await srv.fast('POST', '/tickets', validTicket({ customer_id: 'warm-up' })); // connection + JIT warm-up, not timed
    srv.store.clear();

    const { value: statuses } = await bench(t, 'create 1,000 tickets (HTTP)', BUDGET.create1000, async () => {
      const codes = [];
      for (let i = 0; i < 1000; i += 1) {
        codes.push((await srv.fast('POST', '/tickets', validTicket({ customer_id: `C-${i}`, subject: `Ticket ${i}` }))).status);
      }
      return codes;
    });
    assert.ok(statuses.every((s) => s === 201));
    assert.equal(srv.store.count(), 1000);
  });

  test('classifies 1,000 texts', async (t) => {
    const samples = [
      'I cannot log in: the password reset worked but 2FA rejects my code.',
      'The app crashes with an error every time I export a report.',
      'I was charged twice and need a refund for the duplicate payment.',
      'Feature request: it would be great to have an option for dark mode.',
      'Steps to reproduce: 1. Open settings 2. Click save. Expected: saved. Actual: error.',
      "I can't access production, this is critical and blocking the whole team asap.",
      'Minor cosmetic suggestion: the footer text is a little small.',
      'Hello, could you tell me your office hours over the holidays?',
    ];
    const { value: out } = await bench(t, 'classify 1,000 texts', BUDGET.classify1000, () => {
      const all = [];
      for (let i = 0; i < 1000; i += 1) {
        all.push(classify({ subject: `Ticket ${i}`, description: `${samples[i % samples.length]} (reference ${i})` }));
      }
      return all;
    });
    assert.equal(out.length, 1000);
    assert.ok(out.every((r) => CATEGORIES.includes(r.category) && PRIORITIES.includes(r.priority)));
    assert.ok(out.every((r) => r.confidence >= 0 && r.confidence <= 1));
    assert.equal(new Set(out.map((r) => r.category)).size, 5 + 1, 'the samples cover all six categories');
  });

  test('filters 5,000 stored tickets by category + priority + status', async (t) => {
    const srv = await server(t);
    const seeded = seedStore(srv, 5000);
    await srv.fast('GET', '/tickets?category=other&priority=low'); // warm-up, not timed

    const probes = Array.from({ length: 20 }, (_, k) => seeded[k * 241]); // 20 real combinations
    const { value: counts } = await bench(t, 'filter 5,000 tickets x 20 requests', BUDGET.filter5000, async () => {
      const got = [];
      for (const p of probes) {
        const res = await srv.fast('GET', `/tickets?category=${p.category}&priority=${p.priority}&status=${p.status}`);
        got.push([res.status, res.body.length]);
      }
      return got;
    });

    probes.forEach((p, i) => {
      const expected = seeded.filter((x) => x.category === p.category && x.priority === p.priority && x.status === p.status).length;
      assert.deepEqual(counts[i], [200, expected], `probe ${i}`);
      assert.ok(expected >= 1);
    });
  });

  test('imports the 50-row sample CSV', async (t) => {
    const srv = await server(t);
    const { value: res } = await bench(t, 'import 50-row CSV', BUDGET.importCsv50, () => srv.uploadFixture('sample_tickets.csv'));
    assert.equal(res.status, 201);
    assert.deepEqual([res.body.total, res.body.successful, res.body.failed], [50, 50, 0]);
    assert.equal(srv.store.count(), 50);
  });

  test('serves 50 concurrent GET requests', async (t) => {
    const srv = await server(t);
    assert.equal((await srv.uploadFixture('sample_tickets.csv')).status, 201);
    await srv.fast('GET', '/tickets'); // warm-up

    const { value: responses } = await bench(t, '50 concurrent GET /tickets', BUDGET.concurrentGets50, () => (
      Promise.all(Array.from({ length: 50 }, () => srv.fast('GET', '/tickets')))
    ));
    assert.ok(responses.every((r) => r.status === 200 && r.body.length === 50));
  });

  test('imports a generated 2,000-record JSON file', async (t) => {
    const srv = await server(t);
    const records = Array.from({ length: 2000 }, (_, i) => validTicket({
      customer_id: `C-${i}`,
      subject: `Bulk ticket ${i}`,
      description: `Bulk imported ticket number ${i}: the export crashes with an error.`,
      tags: ['bulk', `n${i % 10}`],
      metadata: { source: 'api', browser: 'Chrome 131', device_type: 'desktop' },
    }));
    const bytes = Buffer.from(JSON.stringify(records));
    assert.ok(bytes.length < 5 * 1024 * 1024, 'within the 5 MB upload limit');

    const { value: res } = await bench(t, 'import 2,000-record JSON', BUDGET.importJson2000, () => srv.uploadBytes(bytes, 'bulk.json', '?auto_classify=true'));
    assert.equal(res.status, 201);
    assert.deepEqual([res.body.total, res.body.successful, res.body.failed], [2000, 2000, 0]);
    assert.equal(srv.store.count(), 2000);
  });
});
