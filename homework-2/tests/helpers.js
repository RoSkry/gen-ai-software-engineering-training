import request from 'supertest';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/store/memoryStore.js';

/** Controllable clock: tests move time explicitly instead of sleeping. */
export function createTestClock(startIso = '2026-03-01T10:00:00.000Z') {
  let current = new Date(startIso).getTime();
  return {
    now: () => new Date(current),
    advance(ms = 1000) { current += ms; },
  };
}

/** A fresh, isolated app (own store, own clock, silent logger) for every test. */
export function createTestApp() {
  const clock = createTestClock();
  const store = createMemoryStore();
  const app = createApp({ store, clock, logger: { info() {}, error() {} } });
  return { app, store, clock, api: request(app) };
}

export const validTicket = (overrides = {}) => ({
  customer_id: 'CUST-1001',
  customer_email: 'jane.doe@example.com',
  customer_name: 'Jane Doe',
  subject: 'Cannot log in to my account',
  description: 'I reset my password but the login page still rejects it.',
  ...overrides,
});

/** Create a ticket through the API and advance the clock so created_at values differ. */
export async function seed(ctx, overrides = {}) {
  const res = await ctx.api.post('/tickets').send(validTicket(overrides));
  if (res.status !== 201) throw new Error(`seed failed: ${res.status} ${JSON.stringify(res.body)}`);
  ctx.clock.advance(1000);
  return res.body;
}
