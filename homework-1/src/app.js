import express from 'express';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { accountsRouter } from './routes/accounts.js';
import { transactionsRouter } from './routes/transactions.js';

/**
 * Builds the Express app without starting a server, so tests can use it directly.
 * The rate limiter is added in P5.
 */
export function createApp() {
  const app = express();

  app.disable('x-powered-by');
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
