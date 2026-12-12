import http from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/store/memoryStore.js';

// `node --test` does NOT set NODE_ENV (it is undefined), and the real logger only stays silent
// when NODE_ENV=test. Without this, every request would print a JSON log line into the test output.
process.env.NODE_ENV ??= 'test';

/**
 * A REAL HTTP server on an ephemeral port, used by the integration and performance tests.
 *
 * Unlike createTestApp() (supertest, fake clock, recording logger) this runs the app exactly as
 * production does: the real clock and the real logger (silent, because `node --test` sets
 * NODE_ENV=test), with fetch() as the client. One server is shared by all concurrent requests of a
 * test, so there is no per-request ephemeral-port churn (a problem on Windows).
 */
export async function startServer({ store = createMemoryStore(), ...deps } = {}) {
  const app = createApp({ store, ...deps });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  /** JSON request. Resolves to { status, headers, body } (body is null for 204). */
  async function call(method, path, body) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  /**
   * Same as call(), but over a keep-alive node:http connection pool. Node's fetch costs about 4 ms
   * per request on a Windows dev machine whatever the endpoint (GET /health included), so timing
   * the server through it would mostly measure the client. The benchmarks use this one.
   */
  const agent = new http.Agent({ keepAlive: true });
  function fast(method, path, body) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const headers = data === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) };
      const req = http.request(`${base}${path}`, { method, agent, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null });
        });
      });
      req.on('error', reject);
      req.end(data);
    });
  }

  /** multipart/form-data upload to POST /tickets/import, field "file" (what the UI sends). */
  async function uploadBytes(bytes, filename, query = '') {
    const form = new FormData();
    form.append('file', new Blob([bytes]), filename);
    const res = await fetch(`${base}/tickets/import${query}`, { method: 'POST', body: form });
    return { status: res.status, body: await res.json() };
  }

  const fixtureBytes = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

  return {
    app,
    store,
    base,
    call,
    fast,
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
    put: (path, body) => call('PUT', path, body),
    del: (path) => call('DELETE', path),
    uploadBytes,
    uploadFixture: (name, query = '') => uploadBytes(fixtureBytes(name), name, query),
    fixtureBytes,
    async close() {
      agent.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
