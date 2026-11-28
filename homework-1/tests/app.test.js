import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';

const app = createApp({ rateLimit: false });

describe('scaffold', () => {
  it('GET /health → 200 { status: "ok" }', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('unknown route → 404 JSON', async () => {
    const res = await request(app).get('/does-not-exist');
    assert.equal(res.status, 404);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.deepEqual(res.body, { error: 'Route GET /does-not-exist not found' });
  });

  it('malformed JSON body → 400 JSON', async () => {
    const res = await request(app)
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{"amount": 10,');
    assert.equal(res.status, 400);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.deepEqual(res.body, { error: 'Malformed JSON in request body' });
  });

  it('does not expose the X-Powered-By header', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.headers['x-powered-by'], undefined);
  });
});

describe('security headers', () => {
  it('sets X-Content-Type-Options: nosniff on JSON, CSV and error responses', async () => {
    for (const path of ['/health', '/transactions/export', '/nope']) {
      const res = await request(app).get(path);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', path);
    }
  });
});
