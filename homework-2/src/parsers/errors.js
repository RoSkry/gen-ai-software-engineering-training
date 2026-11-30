import { AppError } from '../utils/errors.js';

/** The file as a whole cannot be read: always 400, no records are imported. */
export const malformedFile = (message, details) => new AppError(400, 'MALFORMED_FILE', message, details);

export const noRecords = (format) =>
  new AppError(400, 'NO_RECORDS', `${format} file contains no ticket records`);
