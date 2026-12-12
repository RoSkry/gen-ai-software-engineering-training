import { Router } from 'express';
import { AppError } from '../utils/errors.js';
import { parseQueryFlag } from '../services/ticketService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createTicketsRouter({ service, importService, upload }) {
  const router = Router();

  // ?auto_classify=true, or "auto_classify": true in the body (the body wins).
  router.post('/', (req, res) => {
    const ticket = service.create(req.body, { autoClassify: parseQueryFlag(req.query, 'auto_classify') });
    res.status(201).location(`/tickets/${ticket.id}`).json(ticket);
  });

  router.get('/', (req, res) => {
    const { items, total } = service.list(req.query);
    res.set('X-Total-Count', String(total)).json(items);
  });

  // ROUTE ORDER: fixed-path routes (POST /import, POST /:id/auto-classify,
  // GET /:id/classifications) are registered above the plain /:id routes, so /:id can never
  // capture them. tests/test_ticket_api.js has a test that proves it.

  // ?format=csv|json|xml overrides detection by file extension / Content-Type.
  // ?auto_classify=true classifies every imported record (values in the file still win).
  router.post('/import', ...upload, (req, res) => {
    const { status, summary } = importService.importFile({
      ...req.importFile,
      format: req.query.format,
      autoClassify: parseQueryFlag(req.query, 'auto_classify'),
    });
    res.status(status).json(summary);
  });

  // Express 5 has no inline regex params, so the id format is checked here.
  // A malformed id can never match a ticket, so it is a plain 404 (not a 400).
  router.param('id', (_req, _res, next, id) => {
    if (!UUID_RE.test(id)) return next(new AppError(404, 'NOT_FOUND', `Ticket not found: ${id}`));
    return next();
  });

  // ?force=true also overwrites manually set (overridden) category/priority.
  router.post('/:id/auto-classify', (req, res) => {
    res.json(service.autoClassify(req.params.id, { force: parseQueryFlag(req.query, 'force') ?? false }));
  });

  router.get('/:id/classifications', (req, res) => {
    res.json(service.classifications(req.params.id));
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
