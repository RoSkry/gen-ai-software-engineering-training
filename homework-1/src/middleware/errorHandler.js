import { ApiError, NotFoundError } from '../utils/errors.js';

/** Catch-all for unmatched routes; must be registered after all routers. */
export function notFoundHandler(req, _res, next) {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
}

/** Central error handler: known errors → their status, everything else → generic 500. */
// eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity 4
export function errorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json(err.toJSON());
  }

  // Errors raised by express.json() (body-parser) carry `type` and `status`.
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON in request body' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }
  // Other client errors from body-parser (415 unsupported charset/encoding, 400 bad
  // gzip data, aborted request...) are http-errors with `expose: true`: their status
  // and message are safe to return. Without this they would surface as 500.
  if (err?.expose === true && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message });
  }

  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}
