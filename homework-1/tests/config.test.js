import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

describe('config: loadConfig', () => {
  it('defaults: port 3000, 100 requests per 60 s, no seeding', () => {
    assert.deepEqual(loadConfig({}), {
      port: 3000,
      rateLimit: { max: 100, windowMs: 60_000 },
      seed: false,
    });
  });

  it('reads PORT, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS and SEED', () => {
    assert.deepEqual(
      loadConfig({ PORT: '8080', RATE_LIMIT_MAX: '5', RATE_LIMIT_WINDOW_MS: '1000', SEED: 'true' }),
      { port: 8080, rateLimit: { max: 5, windowMs: 1000 }, seed: true },
    );
  });

  it('empty strings fall back to defaults; SEED must be exactly "true"', () => {
    const cfg = loadConfig({ PORT: '', SEED: '1' });
    assert.equal(cfg.port, 3000);
    assert.equal(cfg.seed, false);
  });

  for (const bad of ['0', '-1', 'abc', '3.5', '80abc', ' 80']) {
    it(`PORT="${bad}" → fails fast with a clear error`, () => {
      assert.throws(
        () => loadConfig({ PORT: bad }),
        { message: `Environment variable PORT must be a positive integer, got "${bad}"` },
      );
    });
  }

  it('config is frozen', () => {
    const cfg = loadConfig({});
    assert.ok(Object.isFrozen(cfg) && Object.isFrozen(cfg.rateLimit));
  });
});
