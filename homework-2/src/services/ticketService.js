import { CATEGORIES, PRIORITIES, STATUSES, validateTicket } from '../shared/ticketSchema.js';
import { createTicket, parseTicketInput } from '../models/ticket.js';
import { AppError } from '../utils/errors.js';

const CLOSED_STATUSES = ['resolved', 'closed'];
const CLIENT_FIELDS = [
  'customer_id', 'customer_email', 'customer_name', 'subject', 'description',
  'category', 'priority', 'status', 'assigned_to', 'tags', 'metadata',
];

const notFound = (id) => new AppError(404, 'NOT_FOUND', `Ticket not found: ${id}`);

/**
 * Parse and validate GET /tickets query parameters. Collects ALL problems.
 * An empty value (e.g. `?category=`) means "no filter", which suits HTML forms.
 */
export function parseListQuery(query = {}) {
  const errors = [];
  const filters = {};
  const read = (name) => (query[name] === undefined || query[name] === '' ? undefined : query[name]);

  for (const [name, allowed] of [['category', CATEGORIES], ['priority', PRIORITIES], ['status', STATUSES]]) {
    const value = read(name);
    if (value === undefined) continue;
    if (typeof value !== 'string' || !allowed.includes(value)) {
      errors.push({ field: name, message: `must be one of: ${allowed.join(', ')}` });
    } else {
      filters[name] = value;
    }
  }

  for (const name of ['assigned_to', 'customer_id', 'tag', 'q']) {
    const value = read(name);
    if (value === undefined) continue;
    if (typeof value !== 'string') {
      errors.push({ field: name, message: 'must be a single value' });
    } else {
      filters[name] = value;
    }
  }

  for (const name of ['limit', 'offset']) {
    const value = read(name);
    if (value === undefined) continue;
    const n = Number(value);
    if (typeof value !== 'string' || !/^\d+$/.test(value) || (name === 'limit' && n < 1)) {
      errors.push({ field: name, message: name === 'limit' ? 'must be an integer >= 1' : 'must be an integer >= 0' });
    } else {
      filters[name] = n;
    }
  }

  if (errors.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid query parameters', errors);
  }
  return filters;
}

function matches(ticket, f) {
  if (f.category && ticket.category !== f.category) return false;
  if (f.priority && ticket.priority !== f.priority) return false;
  if (f.status && ticket.status !== f.status) return false;
  if (f.assigned_to && ticket.assigned_to !== f.assigned_to) return false;
  if (f.customer_id && ticket.customer_id !== f.customer_id) return false;
  if (f.tag && !ticket.tags.some((t) => t.toLowerCase() === f.tag.toLowerCase())) return false;
  if (f.q) {
    const needle = f.q.toLowerCase();
    if (!ticket.subject.toLowerCase().includes(needle) && !ticket.description.toLowerCase().includes(needle)) return false;
  }
  return true;
}

export function createTicketService({ store, clock }) {
  return {
    create(input) {
      return store.insert(createTicket(input, { clock }));
    },

    get(id) {
      const ticket = store.get(id);
      if (!ticket) throw notFound(id);
      return ticket;
    },

    /** Returns { items, total }: `total` counts matches before limit/offset are applied. */
    list(query) {
      const filters = parseListQuery(query);
      const matched = store
        .list()
        .filter((t) => matches(t, filters))
        // Newest first; ties broken by id so the order is deterministic.
        .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? -1 : 1));
      const start = filters.offset ?? 0;
      const end = filters.limit === undefined ? undefined : start + filters.limit;
      return { items: matched.slice(start, end), total: matched.length };
    },

    /**
     * Partial update (PUT): validate the provided fields, merge them over the stored ticket
     * (metadata is merged key by key), re-validate the merged result, then apply the
     * resolved_at transition. Nothing is written unless everything validates.
     */
    update(id, input) {
      const existing = this.get(id);
      const fields = parseTicketInput(input, { partial: true });
      if (Object.keys(fields).length === 0) return existing; // nothing to change

      const merged = { ...existing, ...fields, metadata: { ...existing.metadata, ...fields.metadata } };

      // Re-validate the merged ticket as a whole (full, not partial).
      const candidate = Object.fromEntries(CLIENT_FIELDS.map((k) => [k, merged[k]]));
      const recheck = validateTicket(candidate);
      if (!recheck.valid) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ticket validation failed', recheck.errors);
      }

      const now = clock.now().toISOString();
      merged.updated_at = now;
      if (fields.status !== undefined) {
        if (CLOSED_STATUSES.includes(merged.status)) {
          // resolved -> closed keeps the original resolution time
          merged.resolved_at = existing.resolved_at ?? now;
        } else {
          merged.resolved_at = null; // reopened
        }
      }
      return store.replace(id, merged);
    },

    remove(id) {
      if (!store.delete(id)) throw notFound(id);
    },
  };
}
