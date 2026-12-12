import { AppError } from '../utils/errors.js';
import { detectFormat, parseFile } from '../parsers/index.js';

/**
 * Bulk import: detect format -> parse -> validate and store each record -> summary.
 * Valid records are stored even when others fail (no all-or-nothing).
 *
 * The whole run is synchronous, so an import is atomic with respect to other requests.
 */
export function createImportService({ ticketService, logger, maxRecords }) {
  return {
    /**
     * @param {{buffer: Buffer, filename?: string, mimetype?: string, format?: string, autoClassify?: boolean}} file
     *        autoClassify: classify every record; category/priority present in the file still win.
     * @returns {{status: number, summary: object}} 201 all valid, 207 partial, 422 none valid
     */
    importFile({ buffer, filename, mimetype, format, autoClassify = false }) {
      const detected = detectFormat({ format, filename, mimetype });
      const records = parseFile(buffer, detected);
      if (records.length > maxRecords) {
        throw new AppError(413, 'TOO_MANY_RECORDS', `An import may contain at most ${maxRecords} records (got ${records.length})`);
      }

      const createdIds = [];
      const errors = [];
      records.forEach(({ data, line }, index) => {
        try {
          createdIds.push(ticketService.create(data, { autoClassify, acceptBodyFlag: false }).id);
        } catch (err) {
          if (err.name !== 'AppError' || err.status !== 400) throw err;
          for (const detail of err.details ?? [{ field: 'record', message: err.message }]) {
            errors.push({ index, ...(line !== undefined && { line }), field: detail.field, message: detail.message });
          }
        }
      });

      const summary = {
        format: detected,
        total: records.length,
        successful: createdIds.length,
        failed: records.length - createdIds.length,
        created_ids: createdIds,
        errors,
      };
      const status = summary.failed === 0 ? 201 : summary.successful > 0 ? 207 : 422;
      logger.info('import completed', { format: detected, total: summary.total, successful: summary.successful, failed: summary.failed });
      return { status, summary };
    },
  };
}
