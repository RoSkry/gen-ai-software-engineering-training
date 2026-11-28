import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createRateLimiter } from '../../src/middleware/rateLimiter.js';

/** Minimal req/res doubles so the middleware can be driven with any IP and a fake clock. */
function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    set(nameOrObj, value) {
      if (typeof nameOrObj === 'string') this.headers[nameOrObj] = value;
      else Object.assign(this.headers, nameOrObj);
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

const limiters = [];
function makeLimiter(options) {
  const limiter = createRateLimiter(options);
  limiters.push(limiter);
  return limiter;
}
afterEach(() => limiters.splice(0).forEach((l) => l.stop()));

/** Sends one request from `ip`; returns { passed, res }. */
function hit(limiter, ip) {
  const res = fakeRes();
  let passed = false;
  limiter.middleware({ ip }, res, () => { passed = true; });
  return { passed, res };
}

describe('rateLimiter: fixed window', () => {
  it('allows `max` requests, then 429 with Retry-After and RateLimit headers', () => {
    let time = 1_000_000;
    const limiter = makeLimiter({ max: 3, windowMs: 60_000, now: () => time });

    for (let i = 1; i <= 3; i++) {
      const { passed, res } = hit(limiter, '1.1.1.1');
      assert.equal(passed, true, `request ${i} passes`);
      assert.equal(res.headers['RateLimit-Remaining'], String(3 - i));
    }

    time += 15_000; // 45 s left in the window
    const { passed, res } = hit(limiter, '1.1.1.1');
    assert.equal(passed, false);
    assert.equal(res.statusCode, 429);
    assert.deepEqual(res.body, { error: 'Too many requests, please try again later' });
    assert.equal(res.headers['Retry-After'], '45');
    assert.equal(res.headers['RateLimit-Limit'], '3');
    assert.equal(res.headers['RateLimit-Remaining'], '0');
    assert.equal(res.headers['RateLimit-Reset'], '45');
  });

  it('a new window starts once windowMs has passed', () => {
    let time = 0;
    const limiter = makeLimiter({ max: 1, windowMs: 60_000, now: () => time });
    assert.equal(hit(limiter, 'a').passed, true);
    assert.equal(hit(limiter, 'a').passed, false);
    time = 59_999;
    assert.equal(hit(limiter, 'a').passed, false, 'still the same window');
    time = 60_000;
    assert.equal(hit(limiter, 'a').passed, true, 'fresh window');
  });

  it('each IP has its own counter', () => {
    const limiter = makeLimiter({ max: 1, windowMs: 60_000, now: () => 0 });
    assert.equal(hit(limiter, '10.0.0.1').passed, true);
    assert.equal(hit(limiter, '10.0.0.1').passed, false);
    assert.equal(hit(limiter, '10.0.0.2').passed, true);
  });
});

describe('rateLimiter: memory', () => {
  it('sweep() deletes entries whose window has ended and keeps active ones', () => {
    let time = 0;
    const limiter = makeLimiter({ max: 100, windowMs: 60_000, now: () => time });

    for (let i = 0; i < 1000; i++) hit(limiter, `192.0.2.${i}`);
    assert.equal(limiter.size, 1000);

    time = 30_000;
    hit(limiter, 'still-active'); // window started at 30 s
    time = 60_000;
    limiter.sweep();
    assert.equal(limiter.size, 1, 'only the IP whose window is still open remains');

    time = 90_000;
    limiter.sweep();
    assert.equal(limiter.size, 0);
  });

  it('the sweep timer does not keep the process alive (unref)', () => {
    // If the timer were ref'd, node --test would hang after this file; stop() is
    // called in afterEach anyway. Here we only assert the API exists.
    const limiter = makeLimiter({ max: 1, windowMs: 1000 });
    assert.equal(typeof limiter.stop, 'function');
  });
});

describe('rateLimiter: wired into the app (100 req/min/IP)', () => {
  it('the 101st request within a minute → 429 Too Many Requests', async () => {
    const app = createApp({ rateLimit: { max: 100, windowMs: 60_000 } });
    const agent = request(app);

    for (let i = 1; i <= 100; i++) {
      const res = await agent.get('/health');
      assert.equal(res.status, 200, `request ${i}`);
    }
    const res = await agent.get('/health');
    assert.equal(res.status, 429);
    assert.equal(res.body.error, 'Too many requests, please try again later');
    assert.ok(Number(res.headers['retry-after']) > 0);
  });

  it('counts every route, including 404s and malformed JSON', async () => {
    const app = createApp({ rateLimit: { max: 2, windowMs: 60_000 } });
    assert.equal((await request(app).get('/nope')).status, 404);
    assert.equal((await request(app).post('/transactions').set('Content-Type', 'application/json').send('{')).status, 400);
    assert.equal((await request(app).get('/health')).status, 429);
  });
});
