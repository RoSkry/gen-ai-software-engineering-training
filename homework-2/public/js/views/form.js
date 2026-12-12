import { h, clear } from '../dom.js';
import {
  CATEGORIES, PRIORITIES, STATUSES, SOURCES, DEVICE_TYPES, LIMITS, validateTicket,
} from '/shared/ticketSchema.js';
import { api, ApiError } from '../api.js';
import { label } from '../format.js';
import { toast } from '../toast.js';

const REQUIRED_TEXT = ['customer_id', 'customer_name', 'customer_email', 'subject', 'description'];
const idOf = (name) => `f-${name.replace('.', '-')}`;
const errIdOf = (name) => `err-${name.replace('.', '-')}`;

const parseTags = (text) => text.split(',').map((t) => t.trim()).filter(Boolean);
const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Map a validator/server field path ("tags[2]", "metadata.source") to a form control name. */
const controlName = (field) => field.replace(/\[\d+\]$/, '');

function select(name, values, { blank } = {}) {
  const el = h('select', { id: idOf(name), name });
  if (blank) el.append(h('option', { value: '' }, blank));
  for (const v of values) el.append(h('option', { value: v }, label(v)));
  return el;
}

/**
 * Open the create/edit dialog.
 * @param {{ticket?: object|null, onSaved: (ticket: object) => void}} options
 *        `ticket` given -> edit mode (sends only the fields that changed).
 */
export function openTicketForm({ ticket = null, onSaved }) {
  const dialog = document.getElementById('form-dialog');
  const isEdit = ticket !== null;
  const controls = {};
  let saving = false;

  const text = (name, type = 'text', extra = {}) => {
    controls[name] = h('input', { id: idOf(name), name, type, autocomplete: 'off', ...extra });
    return controls[name];
  };
  const field = (name, labelText, input, { required = false, hint } = {}) => h('div', { class: 'field' },
    h('label', { for: idOf(name) }, labelText, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    input,
    hint ? h('p', { class: 'hint', id: `hint-${idOf(name)}` }, hint) : null,
    h('p', { class: 'field-error', id: errIdOf(name), role: 'alert' }));

  controls.description = h('textarea', { id: idOf('description'), name: 'description', rows: 5 });
  const counter = h('span', { class: 'counter' });
  const updateCounter = () => {
    const n = controls.description.value.trim().length;
    counter.textContent = `${n} / ${LIMITS.description.max}`;
  };
  controls.description.addEventListener('input', updateCounter);

  controls.category = select('category', CATEGORIES, { blank: isEdit ? null : 'Auto (let the classifier decide)' });
  controls.priority = select('priority', PRIORITIES, { blank: isEdit ? null : 'Auto (let the classifier decide)' });
  controls.status = select('status', STATUSES);
  controls['metadata.source'] = select('metadata.source', SOURCES, { blank: '-' });
  controls['metadata.device_type'] = select('metadata.device_type', DEVICE_TYPES, { blank: '-' });
  const autoBox = h('input', { type: 'checkbox', id: 'f-auto-classify', checked: true });

  const form = h('form', { novalidate: true, class: 'ticket-form', 'aria-labelledby': 'form-title' },
    h('h2', { id: 'form-title' }, isEdit ? 'Edit ticket' : 'New ticket'),
    h('p', { class: 'form-error', id: 'form-error', role: 'alert' }),
    h('div', { class: 'grid-2' },
      field('customer_name', 'Customer name', text('customer_name'), { required: true }),
      field('customer_email', 'Customer email', text('customer_email', 'email', { inputmode: 'email' }), { required: true }),
      field('customer_id', 'Customer ID', text('customer_id'), { required: true })),
    field('subject', 'Subject', text('subject'), { required: true, hint: `${LIMITS.subject.min}-${LIMITS.subject.max} characters` }),
    field('description', 'Description', controls.description, { required: true, hint: `${LIMITS.description.min}-${LIMITS.description.max} characters` }),
    h('p', { class: 'counter-row' }, counter),
    h('div', { class: 'grid-2' },
      field('category', 'Category', controls.category,
        { hint: isEdit ? 'Changing this marks the category as a manual override.' : 'Choosing a value marks it as a manual override.' }),
      field('priority', 'Priority', controls.priority,
        { hint: isEdit ? 'Changing this marks the priority as a manual override.' : 'Choosing a value marks it as a manual override.' }),
      isEdit ? field('status', 'Status', controls.status) : null,
      field('assigned_to', 'Assigned to', text('assigned_to'))),
    field('tags', 'Tags', text('tags'), { hint: 'Comma-separated, e.g. login, 2fa' }),
    h('fieldset', { class: 'meta-fields' },
      h('legend', null, 'Metadata'),
      h('div', { class: 'grid-3' },
        field('metadata.source', 'Source', controls['metadata.source']),
        field('metadata.browser', 'Browser', text('metadata.browser')),
        field('metadata.device_type', 'Device', controls['metadata.device_type']))),
    isEdit ? null : h('label', { class: 'inline-check', for: 'f-auto-classify' }, autoBox, 'Auto-classify after creating'),
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'btn', id: 'form-cancel', onclick: () => dialog.close() }, 'Cancel'),
      h('button', { type: 'submit', class: 'btn btn-primary', id: 'form-submit' }, isEdit ? 'Save changes' : 'Create ticket')));

  // ---- initial values ----
  const meta = ticket?.metadata ?? {};
  controls.customer_id.value = ticket?.customer_id ?? '';
  controls.customer_name.value = ticket?.customer_name ?? '';
  controls.customer_email.value = ticket?.customer_email ?? '';
  controls.subject.value = ticket?.subject ?? '';
  controls.description.value = ticket?.description ?? '';
  controls.category.value = ticket?.category ?? '';
  controls.priority.value = ticket?.priority ?? '';
  controls.status.value = ticket?.status ?? 'new';
  controls.assigned_to.value = ticket?.assigned_to ?? '';
  controls.tags.value = (ticket?.tags ?? []).join(', ');
  controls['metadata.source'].value = isEdit ? (meta.source ?? '') : 'web_form';
  controls['metadata.browser'].value = meta.browser ?? '';
  controls['metadata.device_type'].value = meta.device_type ?? '';
  updateCounter();

  // ---- reading the form ----
  /** Create: every filled-in field. Edit: ONLY changed fields (so untouched category/priority are not marked as overrides). */
  function collect() {
    const v = (name) => controls[name].value;
    const payload = {};

    for (const name of REQUIRED_TEXT) {
      const changed = isEdit ? v(name).trim() !== ticket[name] : v(name).trim() !== '';
      if (changed) payload[name] = v(name);
    }
    for (const name of ['category', 'priority', 'status']) {
      if (name === 'status' && !isEdit) continue;
      const changed = isEdit ? v(name) !== ticket[name] : v(name) !== '';
      if (changed) payload[name] = v(name);
    }

    const assigned = v('assigned_to').trim();
    if (isEdit ? assigned !== (ticket.assigned_to ?? '') : assigned !== '') payload.assigned_to = assigned === '' ? null : assigned;

    const tags = parseTags(v('tags'));
    if (isEdit ? !sameList(tags, ticket.tags ?? []) : tags.length > 0) payload.tags = tags;

    const metadata = {};
    for (const key of ['source', 'browser', 'device_type']) {
      const value = v(`metadata.${key}`).trim();
      // An emptied metadata field means "unchanged": PUT merges metadata key by key and cannot clear one.
      if (value !== '' && value !== (meta[key] ?? '')) metadata[key] = value;
    }
    if (Object.keys(metadata).length > 0) payload.metadata = metadata;
    return payload;
  }

  // ---- showing errors ----
  const clearErrors = () => {
    form.querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    form.querySelector('#form-error').textContent = '';
  };

  function showErrors(errors, fallbackMessage) {
    clearErrors();
    const general = [];
    let firstInvalid = null;
    for (const { field: path, message } of errors) {
      const name = controlName(path);
      // Server-supplied field names are only used to look up OUR controls, never in a selector directly.
      const input = Object.hasOwn(controls, name) ? controls[name] : null;
      const slot = input ? form.querySelector(`#${errIdOf(name)}`) : null;
      if (!input || !slot) {
        general.push(path === 'body' || path === 'general' ? message : `${path}: ${message}`);
        continue;
      }
      slot.textContent = slot.textContent ? `${slot.textContent}; ${message}` : message;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', errIdOf(name));
      firstInvalid ??= input;
    }
    if (general.length > 0 || (firstInvalid === null && fallbackMessage)) {
      form.querySelector('#form-error').textContent = general.join(' ') || fallbackMessage;
    } else if (firstInvalid) {
      form.querySelector('#form-error').textContent = 'Please fix the highlighted fields.';
    }
    firstInvalid?.focus();
  }

  // Once a field has an error, clear it as soon as the user edits that field.
  form.addEventListener('input', (e) => {
    const name = e.target.name;
    const slot = name && form.querySelector(`#${errIdOf(name)}`);
    if (slot?.textContent) {
      slot.textContent = '';
      e.target.removeAttribute('aria-invalid');
    }
  });

  const setSaving = (value) => {
    saving = value;
    const btn = form.querySelector('#form-submit');
    btn.disabled = value;
    btn.textContent = value ? 'Saving…' : (isEdit ? 'Save changes' : 'Create ticket');
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const payload = collect();
    if (isEdit && Object.keys(payload).length === 0) {
      toast('No changes to save.', 'info');
      dialog.close();
      return;
    }

    // Same rules as the server: this is src/shared/ticketSchema.js.
    const result = validateTicket(payload, { partial: isEdit });
    if (!result.valid) {
      showErrors(result.errors);
      return;
    }
    clearErrors();

    setSaving(true);
    try {
      const saved = isEdit
        ? await api.updateTicket(ticket.id, payload)
        : await api.createTicket({ ...payload, auto_classify: autoBox.checked });
      dialog.close();
      toast(isEdit ? 'Ticket updated.' : 'Ticket created.', 'success');
      onSaved(saved);
    } catch (err) {
      const apiError = err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Something went wrong');
      showErrors(apiError.details, apiError.message);
      toast(apiError.message, 'error');
    } finally {
      setSaving(false);
    }
  });

  clear(dialog);
  dialog.append(form);
  dialog.addEventListener('close', () => clear(dialog), { once: true });
  dialog.showModal();
  controls.customer_name.focus();
}
