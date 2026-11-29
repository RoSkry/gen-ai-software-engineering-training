// Maps any thrown error to the JSON error envelope:
// { "error": { "code", "message", "details" } }
const BODY_PARSER_CODES = {
  'entity.parse.failed': [400, 'MALFORMED_BODY', 'Request body is not valid JSON'],
  'entity.too.large': [413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'],
  'encoding.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported content encoding'],
  'charset.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported charset: send the body as UTF-8'],
};

// Codes for other client errors raised by Express itself (e.g. a malformed %-escape in the URL
// is a 400 from the router). Without this they used to fall through to a 500.
const CLIENT_ERROR_CODES = { 400: 'BAD_REQUEST', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE' };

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
    } else if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500) {
      status = err.status;
      code = CLIENT_ERROR_CODES[status] ?? 'BAD_REQUEST';
      // http-errors marks messages that are unsafe to show with expose:false
      message = err.expose === false ? 'Bad request' : err.message;
    } else {
      logger.error('unhandled error', { error: err?.message, stack: err?.stack });
    }

    const body = { error: { code, message } };
    if (details !== undefined) body.error.details = details;
    res.status(status).json(body);
  };
}
