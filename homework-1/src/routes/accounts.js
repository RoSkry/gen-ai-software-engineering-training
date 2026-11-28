import { Router } from 'express';
import { calculateInterest, getBalance, getSummary } from '../services/accountService.js';
import { isValidAccountId } from '../validators/transactionValidator.js';
import { validateInterestParams } from '../validators/queryValidator.js';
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

accountsRouter.get('/:accountId/summary', (req, res) => {
  res.json(getSummary(req.params.accountId));
});

accountsRouter.get('/:accountId/interest', (req, res) => {
  const { errors, params } = validateInterestParams(req.query);
  if (errors.length > 0) throw new ValidationError(errors);
  res.json(calculateInterest(req.params.accountId, params));
});
