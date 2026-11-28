/**
 * Starts the real entry point (`node src/server.js`) as a child process and talks
 * to it over HTTP — the same thing `npm start` does.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../../src/server.js', import.meta.url));

/** Spawns the server; resolves once it prints its "listening" line (or rejects on exit/timeout). */
function startServer(env) {
  const child = spawn(process.execPath, [SERVER], { env: { ...process.env, ...env } });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${output}`)), 5000);
    const onData = (chunk) => {
      output += chunk;
      if (/listening on/.test(output)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(Object.assign(new Error(`server exited with code ${code}`), { code, output }));
    });
  });
  return { child, ready, getOutput: () => output };
}

describe('E2E: real server process', () => {
  it('starts on PORT and serves requests', async () => {
    const port = 40000 + Math.floor(Math.random() * 10000);
    const { child, ready, getOutput } = startServer({ PORT: String(port), SEED: '' });
    try {
      await ready;
      assert.match(getOutput(), new RegExp(`listening on http://localhost:${port}`));

      const health = await fetch(`http://localhost:${port}/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: 'ok' });

      const created = await fetch(`http://localhost:${port}/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toAccount: 'ACC-12345', amount: 100.5, currency: 'USD', type: 'deposit' }),
      });
      assert.equal(created.status, 201);
      assert.equal((await created.json()).status, 'completed');
    } finally {
      child.kill();
    }
  });

  it('SEED=true preloads demo/sample-data.json', async () => {
    const port = 40000 + Math.floor(Math.random() * 10000);
    const { child, ready, getOutput } = startServer({ PORT: String(port), SEED: 'true' });
    try {
      await ready;
      assert.match(getOutput(), /Seeded 11 transactions from demo\/sample-data.json \(1 failed by design\)/);
      const res = await fetch(`http://localhost:${port}/accounts/ACC-12345/balance`);
      assert.deepEqual((await res.json()).balances, [
        { currency: 'EUR', amount: 1000.51 },
        { currency: 'USD', amount: 4749.25 },
      ]);
    } finally {
      child.kill();
    }
  });

  it('refuses to start with an invalid PORT and explains why', async () => {
    const { ready } = startServer({ PORT: 'abc' });
    await assert.rejects(ready, (err) => {
      assert.notEqual(err.code, 0);
      assert.match(err.output, /PORT must be a positive integer, got "abc"/);
      return true;
    });
  });
});
