// Maps any thrown error to the JSON error envelope:
// { "error": { "code", "message", "details" } }
const BODY_PARSER_CODES = {
  'entity.parse.failed': [400, 'MALFORMED_BODY', 'Request body is not valid JSON'],
  'entity.too.large': [413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'],
  'encoding.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported content encoding'],
};

export function errorHandler(logger) {
  // Express identifies error handlers by their 4-argument signature.
  // eslint-disable-next-line no-unused-vars
  return (err, _req, res, _next) => {
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    let details;

    if (err && err.status && err.code && err.name === 'AppError') {
      ({ status, code, message, details } = err);
    } else if (err && BODY_PARSER_CODES[err.type]) {
      [status, code, message] = BODY_PARSER_CODES[err.type];
    } else {
      logger.error('unhandled error', { error: err?.message, stack: err?.stack });
    }

    const body = { error: { code, message } };
    if (details !== undefined) body.error.details = details;
    res.status(status).json(body);
  };
}
