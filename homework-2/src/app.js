import express from 'express';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { systemClock } from './utils/clock.js';
import { logger as defaultLogger } from './utils/logger.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const sharedDir = fileURLToPath(new URL('./shared', import.meta.url));

/**
 * App factory. Every dependency is injectable so each test gets an isolated app.
 * `store` is wired in P2 (CRUD); it is accepted now so the signature stays stable.
 */
export function createApp({ store = null, clock = systemClock, logger = defaultLogger } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.locals.deps = { store, clock, logger };

  app.use(express.json({ limit: config.jsonLimit }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Front-end (plain HTML/CSS/JS) and the validation module shared with the browser.
  app.use(express.static(publicDir));
  app.use('/shared', express.static(sharedDir));

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
