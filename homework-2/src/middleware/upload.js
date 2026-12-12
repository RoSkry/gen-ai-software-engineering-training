import express from 'express';
import multer from 'multer';
import { AppError } from '../utils/errors.js';

/**
 * Accepts the import file in one of two ways:
 *  1. multipart/form-data with the file in field "file" (what the UI's FormData sends);
 *  2. a raw request body (e.g. Content-Type: text/csv), convenient for cURL.
 * Either way the handler gets `req.importFile = { buffer, filename?, mimetype? }`.
 */
export function createUploadMiddleware({ maxBytes }) {
  const multipart = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 5 },
  }).single('file');

  const rawBody = express.raw({
    type: (req) => !req.is('multipart/form-data'),
    limit: maxBytes,
  });

  const handleMultipart = (req, res, next) => {
    multipart(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(413, 'PAYLOAD_TOO_LARGE', `File is larger than ${maxBytes} bytes`));
        }
        if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
          return next(new AppError(400, 'UNEXPECTED_FILE', 'Send exactly one file, in form field "file"'));
        }
        return next(new AppError(400, 'MALFORMED_MULTIPART', err.message));
      }
      // busboy parse errors (truncated body, missing boundary, ...)
      return next(new AppError(400, 'MALFORMED_MULTIPART', `Malformed multipart body: ${err.message}`));
    });
  };

  const collect = (req, _res, next) => {
    if (req.file) {
      req.importFile = { buffer: req.file.buffer, filename: req.file.originalname, mimetype: req.file.mimetype };
    } else if (Buffer.isBuffer(req.body) && req.body.length > 0 && !req.is('multipart/form-data')) {
      // (`Content-Length: 0` still yields an empty Buffer: that is "no file", handled below)
      req.importFile = { buffer: req.body, mimetype: req.get('content-type') };
    } else {
      return next(new AppError(400, 'NO_FILE',
        'Upload a file in multipart form field "file", or send the file as the request body'));
    }
    return next();
  };

  return [handleMultipart, rawBody, collect];
}
