// DOM helpers. Ticket data is untrusted (customers and imported files), so it only ever
// reaches the page as text nodes or attribute VALUES. No HTML-string API is used anywhere in
// public/ (tests/test_ticket_api.js enforces that).

/**
 * Create an element. `props` become attributes (setAttribute) or event listeners (functions
 * for "on*" keys). Children may be nodes, strings/numbers (added as text nodes), or arrays.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) {
      // Never turn a string into an inline handler attribute.
      if (typeof value !== 'function') throw new TypeError(`${key} must be a function`);
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export const clear = (el) => el.replaceChildren();
export const $ = (selector, root = document) => root.querySelector(selector);
