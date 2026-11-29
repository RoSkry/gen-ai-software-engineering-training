import express from 'express';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { systemClock } from './utils/clock.js';
import { logger as defaultLogger } from './utils/logger.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createMemoryStore } from './store/memoryStore.js';
import { createTicketService } from './services/ticketService.js';
import { createTicketsRouter } from './routes/tickets.js';
import { createImportService } from './services/importService.js';
import { createUploadMiddleware } from './middleware/upload.js';
import { securityHeaders } from './middleware/securityHeaders.js';
import { cors } from './middleware/cors.js';
import { AppError } from './utils/errors.js';

// The import route reads its own body (multipart or raw, up to 5 MB). The global JSON
// parser (1 MB) must not consume it first, or a raw JSON import would be capped at 1 MB.
// Case-insensitive like Express routing: /TICKETS/IMPORT reaches the same handler.
const IMPORT_PATH = /^\/tickets\/import\/?$/i;

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const sharedDir = fileURLToPath(new URL('./shared', import.meta.url));

/**
 * App factory. Every dependency is injectable so each test gets an isolated app.
 */
export function createApp({
  store = createMemoryStore(), clock = systemClock, logger = defaultLogger, corsOrigin = config.corsOrigin,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.locals.deps = { store, clock, logger };
  const ticketService = createTicketService({ store, clock, logger });
  const importService = createImportService({ ticketService, logger, maxRecords: config.importMaxRecords });
  const upload = createUploadMiddleware({ maxBytes: config.importMaxBytes });

  app.use(securityHeaders);
  app.use(cors(corsOrigin));

  // Every other endpoint takes JSON. A non-empty body of another type is a 415, not a confusing
  // "body must be a JSON object". (Content-Length: 0, as sent by a bodiless POST, is no body.)
  const jsonParser = express.json({ limit: config.jsonLimit });
  app.use((req, res, next) => {
    if (IMPORT_PATH.test(req.path)) return next();
    const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;
    if (hasBody && !req.is('application/json')) {
      return next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request body as application/json'));
    }
    return jsonParser(req, res, next);
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/tickets', createTicketsRouter({ service: ticketService, importService, upload }));

  // Front-end (plain HTML/CSS/JS) and the validation module shared with the browser.
  app.use(express.static(publicDir));
  app.use('/shared', express.static(sharedDir));

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
