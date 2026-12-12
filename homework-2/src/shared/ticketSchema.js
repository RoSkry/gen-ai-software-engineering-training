// Ticket schema + validation. Pure ESM with NO Node imports, so the browser can
// load the same module from /shared/ticketSchema.js (client-side validation).

export const CATEGORIES = ['account_access', 'technical_issue', 'billing_question', 'feature_request', 'bug_report', 'other'];
export const PRIORITIES = ['urgent', 'high', 'medium', 'low'];
export const STATUSES = ['new', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
export const SOURCES = ['web_form', 'email', 'api', 'chat', 'phone'];
export const DEVICE_TYPES = ['desktop', 'mobile', 'tablet'];

// Every free-text field is bounded, so one record cannot store megabytes (all trimmed lengths).
export const LIMITS = Object.freeze({
  subject: Object.freeze({ min: 1, max: 200 }),
  description: Object.freeze({ min: 10, max: 2000 }),
  email: Object.freeze({ max: 254 }),
  customer_id: Object.freeze({ min: 1, max: 100 }),
  customer_name: Object.freeze({ min: 1, max: 200 }),
  assigned_to: Object.freeze({ min: 1, max: 100 }),
  browser: Object.freeze({ min: 1, max: 200 }),
  tag: Object.freeze({ min: 1, max: 100 }),
  tags: Object.freeze({ maxItems: 20 }),
});

// Fields owned by the server. Client-supplied values are silently dropped (never trusted),
// including during imports.
export const SERVER_FIELDS = ['id', 'created_at', 'updated_at', 'resolved_at', 'classification', 'classification_history'];

const REQUIRED_FIELDS = ['customer_id', 'customer_email', 'customer_name', 'subject', 'description'];
const ALLOWED_FIELDS = [
  ...REQUIRED_FIELDS, 'category', 'priority', 'status', 'assigned_to', 'tags', 'metadata',
];
const METADATA_FIELDS = ['source', 'browser', 'device_type'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneOf = (list) => `must be one of: ${list.join(', ')}`;

/** Validate a string field against a trimmed length range. Returns the trimmed value or undefined. */
function checkString(value, field, errors, { min = 1, max = Infinity } = {}) {
  if (typeof value !== 'string') {
    errors.push({ field, message: 'must be a string' });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    const range = max === Infinity ? `at least ${min}` : `${min}-${max}`;
    errors.push({ field, message: `must be ${range} characters` });
    return undefined;
  }
  return trimmed;
}

function checkEnum(value, field, list, errors) {
  if (typeof value !== 'string' || !list.includes(value)) {
    errors.push({ field, message: oneOf(list) });
    return undefined;
  }
  return value;
}

function checkTags(value, errors) {
  if (!Array.isArray(value)) {
    errors.push({ field: 'tags', message: 'must be an array of strings' });
    return undefined;
  }
  if (value.length > LIMITS.tags.maxItems) {
    errors.push({ field: 'tags', message: `must have at most ${LIMITS.tags.maxItems} tags` });
    return undefined;
  }
  const tags = [];
  value.forEach((tag, i) => {
    if (typeof tag !== 'string' || tag.trim() === '') {
      errors.push({ field: `tags[${i}]`, message: 'must be a non-empty string' });
    } else if (tag.trim().length > LIMITS.tag.max) {
      errors.push({ field: `tags[${i}]`, message: `must be at most ${LIMITS.tag.max} characters` });
    } else {
      tags.push(tag.trim());
    }
  });
  return tags;
}

function checkMetadata(value, errors) {
  if (!isPlainObject(value)) {
    errors.push({ field: 'metadata', message: 'must be an object' });
    return undefined;
  }
  const out = {};
  for (const key of Object.keys(value)) {
    if (!METADATA_FIELDS.includes(key)) {
      errors.push({ field: `metadata.${key}`, message: 'is not a known metadata field' });
    }
  }
  if (value.source !== undefined) {
    const v = checkEnum(value.source, 'metadata.source', SOURCES, errors);
    if (v !== undefined) out.source = v;
  }
  if (value.browser !== undefined) {
    const v = checkString(value.browser, 'metadata.browser', errors, LIMITS.browser);
    if (v !== undefined) out.browser = v;
  }
  if (value.device_type !== undefined) {
    const v = checkEnum(value.device_type, 'metadata.device_type', DEVICE_TYPES, errors);
    if (v !== undefined) out.device_type = v;
  }
  return out;
}

/**
 * Validate ticket input. ALL problems are collected (it never stops at the first one).
 *
 * @param {unknown} input
 * @param {{partial?: boolean}} [options] partial=true (PUT): required fields become optional
 *        and only the provided fields are validated.
 * @returns {{valid: boolean, errors: {field: string, message: string}[], value: object}}
 *          `value` holds the normalized (trimmed) fields that passed validation.
 */
export function validateTicket(input, { partial = false } = {}) {
  if (!isPlainObject(input)) {
    return { valid: false, errors: [{ field: 'body', message: 'must be a JSON object' }], value: {} };
  }

  const errors = [];
  const value = {};
  const set = (field, v) => { if (v !== undefined) value[field] = v; };

  for (const key of Object.keys(input)) {
    if (!ALLOWED_FIELDS.includes(key) && !SERVER_FIELDS.includes(key)) {
      errors.push({ field: key, message: 'is not a known ticket field' });
    }
  }

  // Required fields: missing or null is reported as "is required" (full validation only).
  const provided = {};
  for (const field of REQUIRED_FIELDS) {
    const missing = input[field] === undefined || (input[field] === null && !partial);
    if (missing) {
      if (!partial) errors.push({ field, message: 'is required' });
    } else {
      provided[field] = true;
    }
  }

  if (provided.customer_id) set('customer_id', checkString(input.customer_id, 'customer_id', errors, LIMITS.customer_id));
  if (provided.customer_name) set('customer_name', checkString(input.customer_name, 'customer_name', errors, LIMITS.customer_name));
  if (provided.subject) set('subject', checkString(input.subject, 'subject', errors, LIMITS.subject));
  if (provided.description) set('description', checkString(input.description, 'description', errors, LIMITS.description));

  if (provided.customer_email) {
    const email = checkString(input.customer_email, 'customer_email', errors);
    if (email !== undefined) {
      if (email.length > LIMITS.email.max || !EMAIL_RE.test(email)) {
        errors.push({ field: 'customer_email', message: 'must be a valid email' });
      } else {
        value.customer_email = email;
      }
    }
  }

  if (input.category !== undefined) set('category', checkEnum(input.category, 'category', CATEGORIES, errors));
  if (input.priority !== undefined) set('priority', checkEnum(input.priority, 'priority', PRIORITIES, errors));
  if (input.status !== undefined) set('status', checkEnum(input.status, 'status', STATUSES, errors));

  if (input.assigned_to !== undefined) {
    if (input.assigned_to === null) {
      value.assigned_to = null; // nullable
    } else {
      set('assigned_to', checkString(input.assigned_to, 'assigned_to', errors, LIMITS.assigned_to));
    }
  }

  if (input.tags !== undefined) set('tags', checkTags(input.tags, errors));
  if (input.metadata !== undefined) set('metadata', checkMetadata(input.metadata, errors));

  return { valid: errors.length === 0, errors, value };
}
