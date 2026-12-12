import { CATEGORIES, PRIORITIES, STATUSES } from '/shared/ticketSchema.js';
import { h } from './dom.js';

/** "technical_issue" -> "Technical issue" */
export function label(value) {
  if (typeof value !== 'string' || value === '') return '-';
  const text = value.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatDate(iso) {
  if (!iso) return '-';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : date.toLocaleString();
}

export function formatConfidence(value) {
  return typeof value === 'number' ? `${Math.round(value * 100)}%` : 'n/a';
}

// Badge colour classes come from a fixed whitelist, never straight from ticket data.
const KNOWN = { category: CATEGORIES, priority: PRIORITIES, status: STATUSES };

export function badge(kind, value) {
  const known = KNOWN[kind]?.includes(value) ? value : 'unknown';
  return h('span', { class: `badge badge-${kind}-${known}` }, label(value));
}

/** A row of "chip" elements, one per string. */
export function chips(values, emptyText = 'None') {
  if (!Array.isArray(values) || values.length === 0) return h('span', { class: 'muted' }, emptyText);
  return h('ul', { class: 'chips' }, values.map((v) => h('li', { class: 'chip' }, String(v))));
}
