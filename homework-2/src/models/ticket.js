import { randomUUID } from 'node:crypto';
import { validateTicket } from '../shared/ticketSchema.js';
import { AppError } from '../utils/errors.js';

const CLOSED_STATUSES = ['resolved', 'closed'];

/**
 * Validate ticket input and return the normalized fields, or throw ONE 400 AppError
 * that carries every field error in `details`.
 */
export function parseTicketInput(input, options) {
  const { valid, errors, value } = validateTicket(input, options);
  if (!valid) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Ticket validation failed', errors);
  }
  return value;
}

/**
 * Build a complete ticket from client input. The server owns id, created_at,
 * updated_at and resolved_at: client-supplied values for them are ignored.
 */
export function createTicket(input, { clock, idGenerator = randomUUID }) {
  const fields = parseTicketInput(input);
  const now = clock.now().toISOString();
  const status = fields.status ?? 'new';
  return {
    id: idGenerator(),
    customer_id: fields.customer_id,
    customer_email: fields.customer_email,
    customer_name: fields.customer_name,
    subject: fields.subject,
    description: fields.description,
    category: fields.category ?? 'other',
    priority: fields.priority ?? 'medium',
    status,
    created_at: now,
    updated_at: now,
    resolved_at: CLOSED_STATUSES.includes(status) ? now : null,
    assigned_to: fields.assigned_to ?? null,
    tags: fields.tags ?? [],
    metadata: { source: 'api', ...fields.metadata },
    classification: null, // set by auto-classification or a manual category/priority
    classification_history: [],
  };
}
