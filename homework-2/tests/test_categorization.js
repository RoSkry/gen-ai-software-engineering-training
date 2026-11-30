import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify } from '../src/services/classifier.js';
import { parseCsv } from '../src/parsers/csv.js';
import { parseJson } from '../src/parsers/json.js';
import { parseXml } from '../src/parsers/xml.js';
import { createTestApp, importFixture, seed, validTicket } from './helpers.js';

const c = (description, subject = '') => classify({ subject, description });

describe('classifier: categories', () => {
  test('detects each category from typical wording', () => {
    const cases = {
      account_access: 'I cannot log in: the password reset worked but 2FA rejects my code.',
      technical_issue: 'The app crashes with an error every time I export a report.',
      billing_question: 'I was charged twice and need a refund for the duplicate payment.',
      feature_request: 'Feature request: it would be great to have an option for dark mode.',
      bug_report: 'Steps to reproduce: 1. Open settings 2. Click save. Expected: saved. Actual: error.',
    };
    for (const [expected, text] of Object.entries(cases)) {
      assert.equal(c(text).category, expected, text);
    }
  });

  test('no category keyword -> "other", confidence 0.2, explained in the reasoning', () => {
    const r = c('Hello, could you tell me your office hours over the holidays?');
    assert.equal(r.category, 'other');
    assert.equal(r.confidence, 0.2);
    assert.match(r.reasoning, /No category keywords found/);
    assert.deepEqual(r.keywords_found, []);
  });

  test('bug_report needs reproduction steps; the same defect without them is technical_issue', () => {
    const defect = 'The export crashes with an error.';
    assert.equal(c(defect).category, 'technical_issue');
    assert.equal(c(`${defect} Steps to reproduce: open a report and press export.`).category, 'bug_report');
    assert.equal(c(`${defect} Expected a PDF, actual result is a blank page.`).category, 'bug_report');
    assert.equal(c(`${defect}\n1. Open a report\n2. Press export`).category, 'bug_report');
    const r = c(`${defect} To reproduce: press export.`);
    assert.equal(r.scores.technical_issue, 0, 'technical keywords move to bug_report');
    assert.match(r.reasoning, /reproduction steps make it a bug report/);
  });

  test('matches whole words with inflections, case-insensitively, never substrings', () => {
    assert.equal(c('The app CRASHED twice and keeps crashing.').category, 'technical_issue');
    assert.deepEqual(c('The app CRASHED twice.').keywords_found, ['crash']);
    assert.equal(c('A billion users love the display of this terror film.').category, 'other',
      '"billion" is not "bill", "display" is not "pay", "terror" is not "error"');
    assert.equal(c('I can’t access my account').priority, 'urgent', 'curly apostrophe is normalised');
  });

  test('ties are broken by a fixed precedence and lower the confidence', () => {
    const r = c('Login error.'); // account_access 1, technical_issue 1
    assert.deepEqual([r.scores.account_access, r.scores.technical_issue], [1, 1]);
    assert.equal(r.category, 'account_access');
    assert.equal(r.confidence, 0.4); // share 0.5 -> 0.6*0.5 + 0.4*0.25 = 0.4
    assert.match(r.reasoning, /tied with technical_issue/);
  });
});

describe('classifier: priority', () => {
  test('every TASKS.md keyword maps to its tier; no keyword -> medium', () => {
    const tiers = {
      urgent: ["can't access", 'critical', 'production down', 'security'],
      high: ['important', 'blocking', 'asap'],
      low: ['minor', 'cosmetic', 'suggestion'],
    };
    for (const [tier, words] of Object.entries(tiers)) {
      for (const word of words) {
        assert.equal(c(`Ticket text: ${word} here.`).priority, tier, word);
      }
    }
    const r = c('The dashboard export is wrong.');
    assert.equal(r.priority, 'medium');
    assert.match(r.reasoning, /defaults to "medium"/);
  });

  test('tiers are checked urgent -> high -> low; keywords_found lists category and priority hits', () => {
    assert.equal(c('Minor typo, but it is blocking and critical.').priority, 'urgent');
    assert.equal(c('Minor typo, but it is blocking.').priority, 'high');
    const r = c('Invoice is wrong, minor cosmetic issue.');
    assert.equal(r.priority, 'low');
    assert.deepEqual(r.keywords_found, ['invoice', 'minor', 'cosmetic']);
  });
});

describe('classifier: confidence', () => {
  test('follows round(0.6*share + 0.4*min(1, top/4), 2) and stays within [0, 1]', () => {
    // billing: "refund"(1) + "charged twice"(2) = 3; account_access: "login"(1) = 1; total 4
    const r = c('I was charged twice after my login and want a refund.');
    assert.deepEqual([r.scores.billing_question, r.scores.account_access], [3, 1]);
    assert.equal(r.confidence, Math.round((0.6 * (3 / 4) + 0.4 * (3 / 4)) * 100) / 100); // 0.75
    assert.equal(c('Need a refund.').confidence, 0.7); // share 1, strength 0.25
    assert.equal(c('Refund the duplicate payment on the invoice, charged twice.').confidence, 1);
    for (const text of ['', 'refund', 'login error crash refund invoice feature', 'x'.repeat(500)]) {
      const { confidence } = c(text);
      assert.ok(confidence >= 0 && confidence <= 1, text);
    }
  });

  test('agrees with the intended category and priority of the generated sample tickets (97 of 100)', () => {
    // The generator picks category n % 6 and a priority phrase per ticket; read the intent back.
    // NOTE: the generator's text and these keyword rules were written together, so this proves
    // the rules are wired correctly, not that they generalise to real-world tickets.
    const CATS = ['account_access', 'technical_issue', 'billing_question', 'feature_request', 'bug_report', 'other'];
    const PRIOS = ['urgent', 'high', 'medium', 'low'];
    const read = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
    // CSV rows 1, 2 and 5 are rewritten by the generator to exercise quoting and XSS, so their
    // text no longer carries the intended signals.
    const REWRITTEN_CSV_ROWS = [1, 2, 5];
    const sets = {
      csv: parseCsv(read('sample_tickets.csv')),
      json: parseJson(read('sample_tickets.json')),
      xml: parseXml(read('sample_tickets.xml')),
    };
    let checked = 0;
    for (const [format, records] of Object.entries(sets)) {
      records.forEach(({ data }, n) => {
        if (format === 'csv' && REWRITTEN_CSV_ROWS.includes(n)) return;
        const r = classify(data);
        assert.equal(r.category, CATS[n % 6], `${format} #${n} ${data.subject}`);
        assert.equal(r.priority, PRIOS[(n + Math.floor(n / 6)) % 4], `${format} #${n} ${data.description}`);
        checked += 1;
      });
    }
    assert.equal(checked, 97);
  });
});

describe('POST /tickets/:id/auto-classify', () => {
  let ctx;
  beforeEach(() => { ctx = createTestApp(); });

  const billing = { subject: 'Refund please', description: 'I was charged twice, please refund asap.' };

  test('returns the result, applies category/priority, stores confidence and logs the decision', async () => {
    const ticket = await seed(ctx, billing);
    assert.equal(ticket.classification, null);
    const res = await ctx.api.post(`/tickets/${ticket.id}/auto-classify`);
    assert.equal(res.status, 200);
    assert.equal(res.body.category, 'billing_question');
    assert.equal(res.body.priority, 'high');
    // billing: refund(1) + "charged twice"(2) = 3 of 3 points -> 0.6*1 + 0.4*min(1, 3/4) = 0.9
    assert.equal(res.body.confidence, 0.9);
    assert.deepEqual(res.body.keywords_found, ['refund', 'charged twice', 'asap']);
    assert.match(res.body.reasoning, /billing_question/);
    assert.equal(res.body.applied, true);

    const stored = (await ctx.api.get(`/tickets/${ticket.id}`)).body;
    assert.equal(stored.category, 'billing_question');
    assert.equal(stored.priority, 'high');
    assert.equal(stored.classification.confidence, 0.9);
    assert.equal(stored.classification.source, 'auto');
    assert.equal(stored.updated_at, '2026-03-01T10:00:01.000Z');

    const log = ctx.logs.filter((l) => l.message === 'classification decision');
    assert.equal(log.length, 1);
    assert.equal(log[0].ticket_id, ticket.id);
    assert.equal(log[0].confidence, 0.9);
  });

  test('404 for an unknown or malformed id; 400 for an invalid force value', async () => {
    assert.equal((await ctx.api.post('/tickets/123e4567-e89b-42d3-a456-426614174000/auto-classify')).status, 404);
    assert.equal((await ctx.api.post('/tickets/nope/auto-classify')).status, 404);
    const ticket = await seed(ctx);
    const bad = await ctx.api.post(`/tickets/${ticket.id}/auto-classify?force=maybe`);
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.details[0].field, 'force');
  });

  test('manual override is respected (applied:false) until ?force=true, which clears it', async () => {
    const ticket = await seed(ctx, billing);
    await ctx.api.put(`/tickets/${ticket.id}`).send({ category: 'other', priority: 'low' });

    const kept = await ctx.api.post(`/tickets/${ticket.id}/auto-classify`);
    assert.equal(kept.body.applied, false);
    assert.deepEqual(kept.body.skipped_fields, ['category', 'priority']);
    assert.equal(kept.body.category, 'billing_question', 'the computed result is still returned');
    assert.equal(kept.body.ticket.category, 'other', 'but the manual value is kept');
    assert.equal(kept.body.ticket.priority, 'low');
    assert.equal(kept.body.ticket.classification.manual_override, true);

    const forced = await ctx.api.post(`/tickets/${ticket.id}/auto-classify?force=true`);
    assert.equal(forced.body.applied, true);
    assert.equal(forced.body.ticket.category, 'billing_question');
    assert.equal(forced.body.ticket.classification.manual_override, false);
    assert.deepEqual(forced.body.ticket.classification.overridden_fields, []);

    const again = await ctx.api.post(`/tickets/${ticket.id}/auto-classify`);
    assert.equal(again.body.applied, true, 'after a forced run nothing is overridden any more');
  });

  test('override is per field: a manual priority does not block the automatic category', async () => {
    const ticket = await seed(ctx, billing);
    await ctx.api.put(`/tickets/${ticket.id}`).send({ priority: 'urgent' });
    const res = await ctx.api.post(`/tickets/${ticket.id}/auto-classify`);
    assert.deepEqual(res.body.applied_fields, ['category']);
    assert.deepEqual(res.body.skipped_fields, ['priority']);
    assert.equal(res.body.ticket.category, 'billing_question');
    assert.equal(res.body.ticket.priority, 'urgent');
  });

  test('GET /tickets/:id/classifications returns every decision, oldest first', async () => {
    const ticket = await seed(ctx, billing);
    await ctx.api.post(`/tickets/${ticket.id}/auto-classify`);
    ctx.clock.advance(1000);
    await ctx.api.put(`/tickets/${ticket.id}`).send({ category: 'other' });
    ctx.clock.advance(1000);
    await ctx.api.post(`/tickets/${ticket.id}/auto-classify?force=1`);

    const res = await ctx.api.get(`/tickets/${ticket.id}/classifications`);
    assert.equal(res.status, 200);
    assert.equal(res.body.ticket_id, ticket.id);
    assert.deepEqual(res.body.history.map((h) => `${h.source}${h.forced ? '+force' : ''}:${h.applied_fields}`),
      ['auto:category,priority', 'manual:category', 'auto+force:category,priority']);
    assert.ok(res.body.history.every((h, i, all) => i === 0 || h.classified_at >= all[i - 1].classified_at));
    assert.deepEqual(res.body.classification, res.body.history.length && (await ctx.api.get(`/tickets/${ticket.id}`)).body.classification);
    assert.equal(ctx.logs.filter((l) => l.message === 'classification decision').length, 3, 'every decision is logged');

    assert.equal((await ctx.api.get('/tickets/123e4567-e89b-42d3-a456-426614174000/classifications')).status, 404);
  });
});

describe('auto_classify flag on create and import', () => {
  let ctx;
  beforeEach(() => { ctx = createTestApp(); });

  test('POST /tickets classifies when asked (body flag or query); explicit values win per field', async () => {
    const text = { subject: 'App crash', description: 'The app crashes on start, production down.' };
    const viaBody = await ctx.api.post('/tickets').send(validTicket({ ...text, auto_classify: true }));
    assert.equal(viaBody.status, 201, 'auto_classify is no longer rejected as an unknown field');
    assert.equal(viaBody.body.category, 'technical_issue');
    assert.equal(viaBody.body.priority, 'urgent');
    assert.equal(viaBody.body.classification.source, 'auto');
    assert.ok(!('auto_classify' in viaBody.body), 'the flag is not stored on the ticket');

    const viaQuery = await ctx.api.post('/tickets?auto_classify=true').send(validTicket({ ...text, priority: 'low' }));
    assert.equal(viaQuery.body.category, 'technical_issue');
    assert.equal(viaQuery.body.priority, 'low', 'explicit priority wins');
    assert.deepEqual(viaQuery.body.classification.overridden_fields, ['priority']);
    assert.deepEqual(viaQuery.body.classification_history.map((h) => h.source), ['manual', 'auto']);

    const bodyOff = await ctx.api.post('/tickets?auto_classify=true').send(validTicket({ ...text, auto_classify: false }));
    assert.equal(bodyOff.body.category, 'other', 'the body flag wins over the query');
    assert.equal(bodyOff.body.classification, null);
  });

  test('an invalid flag is reported together with the other field errors in one 400', async () => {
    const res = await ctx.api.post('/tickets').send({ auto_classify: 'yes', customer_email: 'bad' });
    assert.equal(res.status, 400);
    const fields = res.body.error.details.map((d) => d.field);
    assert.ok(fields.includes('auto_classify') && fields.includes('customer_email') && fields.includes('subject'));
    assert.equal((await ctx.api.post('/tickets?auto_classify=sure').send(validTicket())).status, 400);
  });

  test('import with ?auto_classify=true fills blank category/priority and keeps the file values', async () => {
    const res = await importFixture(ctx, 'sample_tickets.csv', { query: '?auto_classify=true' });
    assert.equal(res.status, 201);
    const all = (await ctx.api.get('/tickets')).body;
    assert.ok(all.every((t) => t.classification?.source === 'auto'), 'every record was classified');

    // Rows with blank category/priority (customer n where n % 4 == 3) are filled by the classifier...
    const blank = all.find((t) => t.customer_id === 'CUST-1003');
    assert.equal(blank.category, 'feature_request');
    assert.deepEqual(blank.classification.overridden_fields, []);
    // ...while rows that state them keep the file's values as a manual override.
    const stated = all.find((t) => t.customer_id === 'CUST-1000');
    assert.deepEqual(stated.classification.overridden_fields, ['category', 'priority']);
    assert.deepEqual(stated.classification_history.map((h) => h.source), ['manual', 'auto']);

    const plain = createTestApp();
    await importFixture(plain, 'sample_tickets.csv');
    assert.ok((await plain.api.get('/tickets')).body.every((t) => t.classification === null || t.classification.source === 'manual'),
      'without the flag nothing is auto-classified');
  });
});

describe('classifier: reproduction signals need a defect (code review)', () => {
  test('"expected ... actual" or numbered steps alone do not turn another topic into a bug report', () => {
    assert.equal(c('I expected a bill of $10, but the actual charge was $20.').category, 'billing_question');
    assert.equal(c('Expected my refund last week, actually nothing arrived yet.').category, 'billing_question');
    assert.equal(c('1. I log in 2. the password is rejected').category, 'account_access');
  });

  test('they still make a bug report with a technical keyword, an explicit "to reproduce", or no other topic', () => {
    assert.equal(c('The export crashes. Expected a PDF, actual result is a blank page.').category, 'bug_report');
    assert.equal(c('To reproduce, add three items priced 0.10 to the cart. Expected total 0.30, actual total 0.31.').category, 'bug_report');
    assert.equal(c('Expected the page to load, actually it is blank.').category, 'bug_report');
  });
});
