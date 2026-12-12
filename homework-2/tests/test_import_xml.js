import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, importFixture, importRaw, ticketCount } from './helpers.js';

const ticketXml = (inner) => `<ticket>
  <customer_id>CUST-1</customer_id>
  <customer_email>ann@example.com</customer_email>
  <customer_name>Ann</customer_name>
  <subject>Printer offline</subject>
  <description>The office printer has been offline since Monday.</description>
  ${inner}
</ticket>`;
const doc = (...tickets) => `<?xml version="1.0" encoding="UTF-8"?>\n<tickets>${tickets.join('')}</tickets>`;

let ctx;
beforeEach(() => { ctx = createTestApp(); });

describe('XML import', () => {
  test('imports all 30 sample tickets with <tags>/<tag> and <metadata> mapped', async () => {
    const res = await importFixture(ctx, 'sample_tickets.xml');
    assert.equal(res.status, 201);
    assert.equal(res.body.format, 'xml');
    assert.equal(res.body.total, 30);
    assert.equal(res.body.successful, 30);
    assert.equal(await ticketCount(ctx), 30);

    const first = (await ctx.api.get('/tickets?customer_id=CUST-3000')).body[0];
    assert.ok(Array.isArray(first.tags) && first.tags.length >= 1);
    assert.deepEqual(Object.keys(first.metadata).sort(), ['browser', 'device_type', 'source']);
  });

  test('a single <ticket> and a single <tag> still become arrays; empty elements use defaults', async () => {
    const res = await importRaw(ctx, doc(ticketXml('<tags><tag>printer</tag></tags><assigned_to/><category></category>')), 'application/xml');
    assert.equal(res.status, 201);
    const ticket = (await ctx.api.get(`/tickets/${res.body.created_ids[0]}`)).body;
    assert.deepEqual(ticket.tags, ['printer']);
    assert.equal(ticket.assigned_to, null);
    assert.equal(ticket.category, 'other');
  });

  test('decodes built-in entities, numeric references and CDATA; keeps numeric-looking text as strings', async () => {
    const xml = doc(`<ticket>
      <customer_id>00123</customer_id>
      <customer_email>ann@example.com</customer_email>
      <customer_name>Tom &amp; Jerry</customer_name>
      <subject>&lt;b&gt;Bold&lt;/b&gt; &#60;i&#62; &#x41;</subject>
      <description><![CDATA[Raw <html> & "quotes" stay as text]]></description>
    </ticket>`);
    const res = await importRaw(ctx, xml, 'text/xml');
    assert.equal(res.status, 201);
    const ticket = (await ctx.api.get(`/tickets/${res.body.created_ids[0]}`)).body;
    assert.equal(ticket.customer_id, '00123');
    assert.equal(ticket.customer_name, 'Tom & Jerry');
    assert.equal(ticket.subject, '<b>Bold</b> <i> A');
    assert.equal(ticket.description, 'Raw <html> & "quotes" stay as text');
  });

  test('rejects DOCTYPE/ENTITY (XXE and entity bombs) with 400 before parsing; nothing stored', async () => {
    const xxe = await importFixture(ctx, 'xxe.xml');
    assert.equal(xxe.status, 400);
    assert.equal(xxe.body.error.code, 'XML_DTD_FORBIDDEN');

    const billionLaughs = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>'
      + `<tickets>${ticketXml('')}</tickets>`.replace('Printer offline', '&lol2;');
    const bomb = await importRaw(ctx, billionLaughs, 'application/xml');
    assert.equal(bomb.status, 400);
    assert.equal(bomb.body.error.code, 'XML_DTD_FORBIDDEN');

    // Case variants WITHOUT any ENTITY keyword, so only the DOCTYPE match can catch them.
    for (const decl of ['<!doctype tickets SYSTEM "http://attacker.example/x.dtd">', '<!DocType tickets SYSTEM "x.dtd">']) {
      const res = await importRaw(ctx, `<?xml version="1.0"?>${decl}<tickets>${ticketXml('')}</tickets>`, 'application/xml');
      assert.equal(res.status, 400, decl);
      assert.equal(res.body.error.code, 'XML_DTD_FORBIDDEN', decl);
    }

    assert.equal(await ticketCount(ctx), 0);
  });

  test('malformed XML is a 400 with line and column; wrong root or no tickets are 400 too', async () => {
    const malformed = await importFixture(ctx, 'malformed.xml');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'MALFORMED_FILE');
    assert.match(malformed.body.error.message, /XML is malformed \(line 4, column \d+\)/);

    const wrongRoot = await importRaw(ctx, `<orders>${ticketXml('')}</orders>`, 'application/xml');
    assert.equal(wrongRoot.status, 400);
    assert.match(wrongRoot.body.error.message, /root element must be <tickets>/);

    for (const empty of ['<tickets></tickets>', '<tickets/>', '<tickets>  </tickets>']) {
      const res = await importRaw(ctx, empty, 'application/xml');
      assert.equal(res.status, 400, empty);
      assert.equal(res.body.error.code, 'NO_RECORDS', empty);
    }
  });

  test('partial success: 207 with per-record errors, including nested metadata and unknown elements', async () => {
    const res = await importFixture(ctx, 'invalid_records.xml');
    assert.equal(res.status, 207);
    assert.equal(res.body.successful, 2);
    assert.deepEqual(res.body.errors.map(({ index, field }) => `${index}:${field}`), ['1:customer_email', '2:metadata.device_type']);

    const unknown = await importRaw(ctx, doc(ticketXml('<colour>red</colour>'), '<ticket/>'), 'application/xml');
    assert.equal(unknown.status, 422);
    assert.deepEqual(unknown.body.errors[0], { index: 0, field: 'colour', message: 'is not a known ticket field' });
    assert.equal(unknown.body.errors.filter((e) => e.index === 1).length, 5, '<ticket/> reports all 5 required fields');
  });
});

describe('XML import: hostile structure (code review)', () => {
  const ticketXml = '<ticket><customer_id>C-1</customer_id><customer_email>a@example.com</customer_email>'
    + '<customer_name>Ann</customer_name><subject>Hello</subject><description>Long enough description.</description></ticket>';

  test('deeply nested elements are a 400, not a stack overflow (it used to be a 500)', async () => {
    const deep = `<tickets><ticket><subject>${'<a>'.repeat(50000)}x${'</a>'.repeat(50000)}</subject></ticket></tickets>`;
    const res = await importRaw(ctx, deep, 'application/xml');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'MALFORMED_FILE');
    assert.match(res.body.error.message, /nested too deeply/);
    assert.equal(await ticketCount(ctx), 0);
  });

  test('nesting inside comments and CDATA is not counted, so such a file still imports', async () => {
    const xml = `<tickets><!-- ${'<a>'.repeat(100)} -->${ticketXml}<![CDATA[${'<b>'.repeat(100)}]]></tickets>`;
    const res = await importRaw(ctx, xml, 'application/xml');
    assert.equal(res.status, 201);
    assert.equal(res.body.successful, 1);
  });
});
