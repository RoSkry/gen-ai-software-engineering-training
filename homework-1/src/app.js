import express from 'express';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimiter.js';
import { accountsRouter } from './routes/accounts.js';
import { transactionsRouter } from './routes/transactions.js';

/**
 * Builds the Express app without starting a server, so tests can use it directly.
 *
 * @param {{ rateLimit?: false | { max: number, windowMs: number, now?: () => number } }} [options]
 *   `rateLimit: false` disables the limiter (tests); defaults to config (100 req/min/IP).
 */
export function createApp({ rateLimit = config.rateLimit } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff'); // browsers must not guess content types
    next();
  });

  // First, so every request counts, including ones with malformed bodies.
  if (rateLimit) app.use(createRateLimiter(rateLimit).middleware);

  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/transactions', transactionsRouter);
  app.use('/accounts', accountsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
