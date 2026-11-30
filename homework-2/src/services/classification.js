// How classification decisions are recorded on a ticket.
//
// ticket.classification          the latest decision (auto or manual) plus override state
// ticket.classification_history  every decision, oldest first (the "log all decisions" trail)
//
// Manual override is PER FIELD: setting `category` and/or `priority` explicitly (on create or
// PUT) adds that field to `overridden_fields`. Auto-classification never writes an overridden
// field unless forced, and a forced run clears the override.

export const CLASSIFIED_FIELDS = ['category', 'priority'];

const union = (a, b) => CLASSIFIED_FIELDS.filter((f) => a.includes(f) || b.includes(f));

/**
 * Apply a classifier result to `ticket` (mutates it) and return the history entry.
 * @param {object} ticket
 * @param {object} result  output of classify()
 * @param {{force?: boolean, now: string}} options
 */
export function applyAutoClassification(ticket, result, { force = false, now }) {
  const overridden = ticket.classification?.overridden_fields ?? [];
  const skipped = force ? [] : CLASSIFIED_FIELDS.filter((f) => overridden.includes(f));
  const applied = CLASSIFIED_FIELDS.filter((f) => !skipped.includes(f));
  for (const field of applied) ticket[field] = result[field];

  const stillOverridden = force ? [] : overridden;
  ticket.classification = {
    category: result.category,
    priority: result.priority,
    confidence: result.confidence,
    reasoning: result.reasoning,
    keywords_found: result.keywords_found,
    source: 'auto',
    manual_override: stillOverridden.length > 0,
    overridden_fields: stillOverridden,
    classified_at: now,
  };
  const entry = {
    classified_at: now,
    source: 'auto',
    category: result.category,
    priority: result.priority,
    confidence: result.confidence,
    reasoning: result.reasoning,
    keywords_found: result.keywords_found,
    applied_fields: applied,
    skipped_fields: skipped,
    forced: force,
  };
  ticket.classification_history.push(entry);
  return entry;
}

/**
 * Record that `fields` (subset of category/priority) were set by a person. Mutates `ticket`.
 * @param {'create'|'update'} via
 */
export function applyManualClassification(ticket, fields, { now, via }) {
  const overridden = union(ticket.classification?.overridden_fields ?? [], fields);
  const reasoning = `Set manually on ${via}: ${fields.join(', ')}. Auto-classification will not overwrite `
    + `${overridden.join(' or ')} unless forced.`;
  ticket.classification = {
    category: ticket.category,
    priority: ticket.priority,
    confidence: null,
    reasoning,
    keywords_found: [],
    source: 'manual',
    manual_override: true,
    overridden_fields: overridden,
    classified_at: now,
  };
  const entry = {
    classified_at: now,
    source: 'manual',
    category: ticket.category,
    priority: ticket.priority,
    confidence: null,
    reasoning,
    keywords_found: [],
    applied_fields: fields,
    skipped_fields: [],
    forced: false,
  };
  ticket.classification_history.push(entry);
  return entry;
}
