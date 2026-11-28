import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler.js';

const app = createApp({ rateLimit: false });

describe('errorHandler', () => {
  it('body over 100kb → 413 JSON', async () => {
    const res = await request(app)
      .post('/transactions')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ note: 'x'.repeat(110 * 1024) }));
    assert.equal(res.status, 413);
    assert.deepEqual(res.body, { error: 'Request body too large' });
  });

  it('unexpected error → generic 500, no message or stack leaked, error logged', async () => {
    const logged = mock.method(console, 'error', () => {});
    try {
      const broken = express();
      broken.get('/boom', () => {
        throw new Error('secret DB password in message');
      });
      broken.use(errorHandler);

      const res = await request(broken).get('/boom');
      assert.equal(res.status, 500);
      assert.deepEqual(res.body, { error: 'Internal server error' });
      assert.doesNotMatch(res.text, /secret|stack|at /);
      assert.equal(logged.mock.callCount(), 1, 'the real error is logged server-side');
    } finally {
      logged.mock.restore();
    }
  });

  it('async handler rejection reaches the handler (Express 5) → 500', async () => {
    const logged = mock.method(console, 'error', () => {});
    try {
      const broken = express();
      broken.get('/boom', async () => {
        await Promise.resolve();
        throw new Error('async failure');
      });
      broken.use(errorHandler);
      assert.equal((await request(broken).get('/boom')).status, 500);
    } finally {
      logged.mock.restore();
    }
  });

  it('unsupported method on a known path → 404 JSON (no HTML error page)', async () => {
    const res = await request(app).delete('/transactions/abc');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'Route DELETE /transactions/abc not found' });
  });

  it('notFoundHandler is JSON even for nested unknown paths', async () => {
    const mini = express().use(notFoundHandler).use(errorHandler);
    const res = await request(mini).get('/a/b/c');
    assert.equal(res.status, 404);
    assert.match(res.headers['content-type'], /application\/json/);
  });
});
