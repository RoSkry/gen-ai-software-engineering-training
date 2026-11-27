import { Router } from 'express';
import { getBalance } from '../services/accountService.js';
import { isValidAccountId } from '../validators/transactionValidator.js';
import { ValidationError } from '../utils/errors.js';

export const accountsRouter = Router();

/** Rejects malformed account ids with 400 before any lookup (unknown but valid → 404 later). */
accountsRouter.param('accountId', (_req, _res, next, accountId) => {
  if (!isValidAccountId(accountId)) {
    return next(new ValidationError([
      { field: 'accountId', message: 'accountId must match the format ACC-XXXXX (X = letter or digit)' },
    ]));
  }
  next();
});

accountsRouter.get('/:accountId/balance', (req, res) => {
  res.json(getBalance(req.params.accountId));
});
