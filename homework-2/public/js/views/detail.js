import { h, clear, append } from '../dom.js';
import { badge, chips, formatConfidence, formatDate, label } from '../format.js';

const field = (term, ...description) => [h('dt', null, term), h('dd', null, ...description)];
const labels = (list) => (list?.length ? list.map(label).join(', ') : 'None');

function confidenceView(value) {
  if (typeof value !== 'number') return h('span', { class: 'muted' }, 'n/a (set manually)');
  return h('span', { class: 'confidence' },
    h('meter', { min: 0, max: 1, value, 'aria-label': 'Confidence' }),
    h('strong', null, formatConfidence(value)));
}

function classificationCard(ticket) {
  const c = ticket.classification;
  if (!c) {
    return h('section', { class: 'card', 'aria-labelledby': 'cls-title' },
      h('h3', { id: 'cls-title' }, 'Classification'),
      h('p', { class: 'muted' }, 'Not classified yet. Use "Auto-classify" to run the classifier.'));
  }
  return h('section', { class: 'card', 'aria-labelledby': 'cls-title' },
    h('h3', { id: 'cls-title' }, 'Classification'),
    h('dl', { class: 'facts' },
      field('Category', badge('category', c.category)),
      field('Priority', badge('priority', c.priority)),
      field('Confidence', confidenceView(c.confidence)),
      field('Source', label(c.source)),
      field('Manual override', labels(c.overridden_fields)),
      field('Keywords', chips(c.keywords_found, 'No keywords matched')),
      field('Reasoning', c.reasoning || '-'),
      field('Classified at', formatDate(c.classified_at))));
}

function classifyResultCard(result) {
  if (!result) return null;
  const outcome = result.applied
    ? 'Applied: the ticket now has the suggested category and priority.'
    : `Not fully applied. Kept your manual value for: ${labels(result.skipped_fields)}. Tick "Overwrite manual values" to force it.`;
  return h('section', { class: 'card card-result', 'aria-labelledby': 'res-title' },
    h('h3', { id: 'res-title' }, 'Last auto-classify result'),
    h('p', { class: result.applied ? 'result-ok' : 'result-warn' }, outcome),
    h('dl', { class: 'facts' },
      field('Suggested category', badge('category', result.category)),
      field('Suggested priority', badge('priority', result.priority)),
      field('Confidence', confidenceView(result.confidence)),
      field('Keywords found', chips(result.keywords_found, 'No keywords matched')),
      field('Reasoning', result.reasoning || '-'),
      field('Applied fields', labels(result.applied_fields))));
}

function historyCard(ticket) {
  const history = [...(ticket.classification_history ?? [])].reverse(); // newest first
  return h('section', { class: 'card', 'aria-labelledby': 'hist-title' },
    h('h3', { id: 'hist-title' }, `Classification history (${history.length})`),
    history.length === 0
      ? h('p', { class: 'muted' }, 'No classification decisions yet.')
      : h('ol', { class: 'history' }, history.map((e) => h('li', { class: 'history-item' },
        h('div', { class: 'history-head' },
          h('strong', null, label(e.source)),
          h('span', { class: 'muted' }, formatDate(e.classified_at))),
        h('div', { class: 'history-line' },
          badge('category', e.category), badge('priority', e.priority),
          h('span', null, `confidence ${formatConfidence(e.confidence)}`)),
        h('div', { class: 'muted small' },
          `applied: ${labels(e.applied_fields).toLowerCase()}`
          + (e.skipped_fields?.length ? ` · skipped: ${labels(e.skipped_fields).toLowerCase()}` : '')
          + (e.forced ? ' · forced' : '')),
        e.reasoning ? h('p', { class: 'small' }, e.reasoning) : null,
        e.keywords_found?.length ? chips(e.keywords_found) : null))));
}

/**
 * Render the detail panel. All ticket values are text.
 * @param {HTMLElement} container
 * @param {object|null} ticket
 * @param {{classifyResult?: object|null, busy?: boolean, handlers: {onBack, onEdit, onDelete, onClassify}}} options
 */
export function renderDetail(container, ticket, { classifyResult = null, busy = false, handlers }) {
  clear(container);
  if (!ticket) {
    container.append(h('div', { class: 'empty' }, h('p', null, 'Select a ticket to see its details.')));
    return;
  }

  const forceBox = h('input', { type: 'checkbox', id: 'force-classify' });
  const meta = ticket.metadata ?? {};

  // `append` from dom.js skips null children (Element.append(null) would print the text "null").
  append(container, [
    h('button', { type: 'button', class: 'btn btn-link back-btn', onclick: handlers.onBack }, '← Back to list'),
    h('header', { class: 'detail-head' },
      h('h2', { id: 'detail-title' }, ticket.subject),
      h('div', { class: 'row-badges' }, badge('category', ticket.category), badge('priority', ticket.priority), badge('status', ticket.status))),
    h('div', { class: 'actions' },
      h('button', {
        type: 'button', class: 'btn btn-primary', id: 'classify-btn', disabled: busy,
        onclick: () => handlers.onClassify({ force: forceBox.checked }),
      }, busy ? 'Classifying…' : 'Auto-classify'),
      h('label', { class: 'inline-check', for: 'force-classify' }, forceBox, 'Overwrite manual values'),
      h('button', { type: 'button', class: 'btn', id: 'edit-btn', onclick: handlers.onEdit }, 'Edit'),
      h('button', { type: 'button', class: 'btn btn-danger', id: 'delete-btn', onclick: handlers.onDelete }, 'Delete')),
    classifyResultCard(classifyResult),
    h('section', { class: 'card', 'aria-labelledby': 'desc-title' },
      h('h3', { id: 'desc-title' }, 'Description'),
      h('p', { class: 'description' }, ticket.description)),
    classificationCard(ticket),
    h('section', { class: 'card', 'aria-labelledby': 'cust-title' },
      h('h3', { id: 'cust-title' }, 'Customer and metadata'),
      h('dl', { class: 'facts' },
        field('Customer', `${ticket.customer_name} (${ticket.customer_id})`),
        field('Email', ticket.customer_email),
        field('Assigned to', ticket.assigned_to || 'Unassigned'),
        field('Tags', chips(ticket.tags)),
        field('Source', label(meta.source)),
        field('Browser', meta.browser || '-'),
        field('Device', label(meta.device_type)),
        field('Created', formatDate(ticket.created_at)),
        field('Updated', formatDate(ticket.updated_at)),
        field('Resolved', formatDate(ticket.resolved_at)),
        field('Ticket ID', h('code', null, ticket.id)))),
    historyCard(ticket),
  ]);
}
