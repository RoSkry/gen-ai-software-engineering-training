import { CATEGORIES, PRIORITIES, STATUSES, validateTicket } from '../shared/ticketSchema.js';
import { createTicket, parseTicketInput } from '../models/ticket.js';
import { AppError } from '../utils/errors.js';
import { classify } from './classifier.js';
import { applyAutoClassification, applyManualClassification, CLASSIFIED_FIELDS } from './classification.js';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Read an optional boolean flag from the query string ("true"/"false"/"1"/"0").
 * Returns undefined when absent or empty; throws a 400 for any other value.
 */
export function parseQueryFlag(query, name) {
  const value = query?.[name];
  if (value === undefined || value === '') return undefined;
  if (typeof value === 'string' && /^(true|false|1|0)$/i.test(value)) return /^(true|1)$/i.test(value);
  throw new AppError(400, 'VALIDATION_ERROR', 'Invalid query parameters',
    [{ field: name, message: 'must be true, false, 1 or 0' }]);
}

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

export function createTicketService({ store, clock, logger }) {
  const logDecision = (ticketId, entry) => {
    logger.info('classification decision', {
      ticket_id: ticketId,
      source: entry.source,
      category: entry.category,
      priority: entry.priority,
      confidence: entry.confidence,
      keywords_found: entry.keywords_found,
      applied_fields: entry.applied_fields,
      skipped_fields: entry.skipped_fields,
      forced: entry.forced,
    });
  };

  return {
    /**
     * Create a ticket. `autoClassify` (from ?auto_classify=) can be overridden per request by an
     * `auto_classify` boolean in the body. Category/priority supplied explicitly always win over
     * auto-classification and are recorded as a manual override.
     */
    create(input, { autoClassify = false, acceptBodyFlag = true } = {}) {
      let fields = input;
      let flag = autoClassify;
      // Imports pass acceptBodyFlag:false: a record in a file must not switch classification on for
      // itself, so "auto_classify" there is reported as an unknown field, the same in every format.
      if (acceptBodyFlag && isPlainObject(input) && 'auto_classify' in input) {
        const { auto_classify: bodyFlag, ...rest } = input;
        fields = rest;
        if (typeof bodyFlag === 'boolean') {
          flag = bodyFlag;
        } else if (bodyFlag !== undefined && bodyFlag !== null) {
          // Report the flag together with every other field error in ONE 400.
          const { errors } = validateTicket(fields);
          throw new AppError(400, 'VALIDATION_ERROR', 'Ticket validation failed',
            [{ field: 'auto_classify', message: 'must be a boolean' }, ...errors]);
        }
      }

      const ticket = createTicket(fields, { clock });
      const explicit = CLASSIFIED_FIELDS.filter((f) => fields[f] !== undefined);
      const now = ticket.created_at;
      if (explicit.length > 0) {
        logDecision(ticket.id, applyManualClassification(ticket, explicit, { now, via: 'create' }));
      }
      if (flag) {
        logDecision(ticket.id, applyAutoClassification(ticket, classify(ticket), { now }));
      }
      return store.insert(ticket);
    },

    /**
     * POST /tickets/:id/auto-classify. Overridden fields are kept unless `force`, which
     * applies everything and clears the override.
     */
    autoClassify(id, { force = false } = {}) {
      const ticket = this.get(id);
      const result = classify(ticket);
      const now = clock.now().toISOString();
      const entry = applyAutoClassification(ticket, result, { force, now });
      ticket.updated_at = now;
      const saved = store.replace(id, ticket);
      logDecision(id, entry);
      return {
        category: result.category,
        priority: result.priority,
        confidence: result.confidence,
        reasoning: result.reasoning,
        keywords_found: result.keywords_found,
        scores: result.scores,
        applied: entry.skipped_fields.length === 0,
        applied_fields: entry.applied_fields,
        skipped_fields: entry.skipped_fields,
        ticket: saved,
      };
    },

    classifications(id) {
      const ticket = this.get(id);
      return { ticket_id: id, classification: ticket.classification, history: ticket.classification_history };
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
      const manual = CLASSIFIED_FIELDS.filter((f) => fields[f] !== undefined);
      if (manual.length > 0) {
        logDecision(id, applyManualClassification(merged, manual, { now, via: 'update' }));
      }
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
