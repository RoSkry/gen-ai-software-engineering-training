import { Router } from 'express';
import {
  createTransaction,
  getTransaction,
  listTransactions,
} from '../services/transactionService.js';
import { validateTransactionFilters } from '../validators/queryValidator.js';
import { ValidationError } from '../utils/errors.js';

export const transactionsRouter = Router();

transactionsRouter.post('/', (req, res) => {
  const transaction = createTransaction(req.body);
  // 201 even when status is "failed": the record was created; clients read `status`.
  res.status(201).location(`/transactions/${transaction.id}`).json(transaction);
});

transactionsRouter.get('/', (req, res) => {
  const { errors, filters } = validateTransactionFilters(req.query);
  if (errors.length > 0) throw new ValidationError(errors);
  res.json(listTransactions(filters));
});

// P5: register GET /export here, BEFORE /:id, or "export" is treated as an id.

transactionsRouter.get('/:id', (req, res) => {
  res.json(getTransaction(req.params.id));
});
