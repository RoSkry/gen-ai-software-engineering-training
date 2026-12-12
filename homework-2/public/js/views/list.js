import { h, clear } from '../dom.js';
import { badge, formatDate } from '../format.js';

/**
 * Render the ticket list into `container` (a <ul>). Every value is added as text.
 * @param {HTMLElement} container
 * @param {object[]} tickets
 * @param {{selectedId: string|null, onSelect: (ticket: object) => void}} options
 */
export function renderList(container, tickets, { selectedId, onSelect }) {
  clear(container);
  for (const ticket of tickets) {
    const selected = ticket.id === selectedId;
    container.append(h('li', { class: 'ticket-item' },
      h('button', {
        type: 'button',
        class: selected ? 'ticket-row is-selected' : 'ticket-row',
        'aria-current': selected ? 'true' : null,
        'data-ticket-id': ticket.id,
        onclick: () => onSelect(ticket),
      },
      h('span', { class: 'row-subject' }, ticket.subject),
      h('span', { class: 'row-meta' }, `${ticket.customer_name} · ${formatDate(ticket.created_at)}`),
      h('span', { class: 'row-badges' },
        badge('category', ticket.category), badge('priority', ticket.priority), badge('status', ticket.status)))));
  }
}
