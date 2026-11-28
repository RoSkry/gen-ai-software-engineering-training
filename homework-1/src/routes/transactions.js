import { Router } from 'express';
import {
  createTransaction,
  exportTransactionsCsv,
  getTransaction,
  listTransactions,
} from '../services/transactionService.js';
import { validateExportFormat, validateTransactionFilters } from '../validators/queryValidator.js';
import { ValidationError } from '../utils/errors.js';

/** Validates list filters (and optionally more checks), throwing one 400 with all errors. */
function filtersFrom(query, ...extraErrors) {
  const { errors, filters } = validateTransactionFilters(query);
  const all = [...errors, ...extraErrors.flat()];
  if (all.length > 0) throw new ValidationError(all);
  return filters;
}

export function createTransactionHandler(req, res) {
  const transaction = createTransaction(req.body);
  // 201 even when status is "failed": the record was created; clients read `status`.
  res.status(201).location(`/transactions/${transaction.id}`).json(transaction);
}

export function listTransactionsHandler(req, res) {
  res.json(listTransactions(filtersFrom(req.query)));
}

/** Task 4C: same filters as the list, plus `format` (csv, the default). */
export function exportTransactionsHandler(req, res) {
  const { errors: formatErrors } = validateExportFormat(req.query);
  const filters = filtersFrom(req.query, formatErrors);
  res
    .status(200)
    .type('text/csv; charset=utf-8')
    .attachment('transactions.csv')
    .send(exportTransactionsCsv(filters));
}

export function getTransactionHandler(req, res) {
  res.json(getTransaction(req.params.id));
}

export const transactionsRouter = Router();

transactionsRouter.post('/', createTransactionHandler);
transactionsRouter.get('/', listTransactionsHandler);
// ORDER MATTERS: Express matches routes top-down and `/:id` matches any single
// segment, so /export must come first or "export" is looked up as a transaction id.
transactionsRouter.get('/export', exportTransactionsHandler);
transactionsRouter.get('/:id', getTransactionHandler);
