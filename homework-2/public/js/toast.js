import { h } from './dom.js';

const AUTO_HIDE_MS = { success: 4000, info: 4000, error: 8000 };

/** Show a toast. `message` is always rendered as text. type: success | error | info. */
export function toast(message, type = 'success') {
  const region = document.getElementById('toasts');
  if (!region) return;
  const item = h('div', { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' },
    h('span', { class: 'toast-message' }, message),
    h('button', { type: 'button', class: 'toast-close', 'aria-label': 'Dismiss', onclick: () => item.remove() }, '×'));
  region.append(item);
  setTimeout(() => item.remove(), AUTO_HIDE_MS[type] ?? 4000);
}
