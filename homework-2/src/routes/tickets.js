import { Router } from 'express';
import { AppError } from '../utils/errors.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createTicketsRouter({ service, importService, upload }) {
  const router = Router();

  router.post('/', (req, res) => {
    const ticket = service.create(req.body);
    res.status(201).location(`/tickets/${ticket.id}`).json(ticket);
  });

  router.get('/', (req, res) => {
    const { items, total } = service.list(req.query);
    res.set('X-Total-Count', String(total)).json(items);
  });

  // ROUTE ORDER: fixed-path routes (POST /import, and POST /:id/auto-classify in P4)
  // MUST be registered here, above the /:id routes, so /:id can never capture them.

  // ?format=csv|json|xml overrides detection by file extension / Content-Type.
  router.post('/import', ...upload, (req, res) => {
    const { status, summary } = importService.importFile({ ...req.importFile, format: req.query.format });
    res.status(status).json(summary);
  });

  // Express 5 has no inline regex params, so the id format is checked here.
  // A malformed id can never match a ticket, so it is a plain 404 (not a 400).
  router.param('id', (_req, _res, next, id) => {
    if (!UUID_RE.test(id)) return next(new AppError(404, 'NOT_FOUND', `Ticket not found: ${id}`));
    return next();
  });

  router.get('/:id', (req, res) => {
    res.json(service.get(req.params.id));
  });

  router.put('/:id', (req, res) => {
    res.json(service.update(req.params.id, req.body));
  });

  router.delete('/:id', (req, res) => {
    service.remove(req.params.id);
    res.status(204).end();
  });

  return router;
}
