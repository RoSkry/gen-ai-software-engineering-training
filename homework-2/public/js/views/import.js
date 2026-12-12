import { h, clear } from '../dom.js';
import { api, ApiError } from '../api.js';
import { toast } from '../toast.js';

const MAX_BYTES = 5 * 1024 * 1024; // same limit as the server (config.importMaxBytes)
const MAX_ERROR_ROWS = 200;

const STATUS_TEXT = {
  201: ['All records were imported.', 'result-ok'],
  207: ['Some records were imported; the rest failed validation.', 'result-warn'],
  422: ['No record was valid, so nothing was imported.', 'result-error'],
};

const stat = (name, value) => h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, String(value)), h('span', { class: 'stat-name' }, name));

/** Summary of one import: counters plus a table with one row per validation error. */
function summaryView(status, summary) {
  const [text, cls] = STATUS_TEXT[status] ?? ['Import finished.', 'result-ok'];
  const errors = summary.errors ?? [];
  const shown = errors.slice(0, MAX_ERROR_ROWS);
  const hasLines = errors.some((e) => e.line !== undefined);

  return h('div', { class: 'import-summary' },
    h('p', { class: cls, role: 'status' }, `${text} (HTTP ${status}, ${String(summary.format ?? '').toUpperCase()})`),
    h('div', { class: 'stats' }, stat('Total', summary.total), stat('Imported', summary.successful), stat('Failed', summary.failed)),
    errors.length === 0 ? null : h('div', { class: 'table-wrap' },
      h('table', { class: 'errors-table' },
        h('caption', null, `Validation errors (${errors.length})`),
        h('thead', null, h('tr', null,
          h('th', { scope: 'col' }, 'Record'),
          hasLines ? h('th', { scope: 'col' }, 'Line') : null,
          h('th', { scope: 'col' }, 'Field'),
          h('th', { scope: 'col' }, 'Message'))),
        h('tbody', null, shown.map((e) => h('tr', null,
          h('td', null, String(e.index + 1)),
          hasLines ? h('td', null, e.line === undefined ? '-' : String(e.line)) : null,
          h('td', null, e.field),
          h('td', null, e.message))))),
      errors.length > shown.length ? h('p', { class: 'muted small' }, `…and ${errors.length - shown.length} more.`) : null));
}

function errorView(err) {
  return h('div', { class: 'import-summary' },
    h('p', { class: 'result-error', role: 'alert' }, `Import failed: ${err.message}`),
    err.code ? h('p', { class: 'muted small' }, `Error code: ${err.code}`) : null,
    err.details?.length ? h('ul', { class: 'small' }, err.details.map((d) => h('li', null, `${d.field}: ${d.message}`))) : null);
}

/**
 * Open the bulk-import dialog.
 * @param {{onImported: (summary: object) => void}} options called when at least one ticket was created
 */
export function openImportDialog({ onImported }) {
  const dialog = document.getElementById('import-dialog');
  let busy = false;

  const fileInput = h('input', {
    type: 'file', id: 'import-file', name: 'file', accept: '.csv,.json,.xml,text/csv,application/json,application/xml,text/xml',
  });
  const autoBox = h('input', { type: 'checkbox', id: 'import-auto', checked: true });
  const fileError = h('p', { class: 'field-error', id: 'import-file-error', role: 'alert' });
  const result = h('div', { id: 'import-result', 'aria-live': 'polite' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary', id: 'import-submit' }, 'Import');

  const form = h('form', { class: 'import-form', 'aria-labelledby': 'import-title' },
    h('h2', { id: 'import-title' }, 'Import tickets'),
    h('p', { class: 'muted' }, 'Upload a CSV, JSON or XML file (max 5 MB). Valid records are stored even when others fail.'),
    h('div', { class: 'field' },
      h('label', { for: 'import-file' }, 'File'),
      fileInput,
      fileError),
    h('label', { class: 'inline-check', for: 'import-auto' }, autoBox, 'Auto-classify imported tickets'),
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'btn', id: 'import-close', onclick: () => dialog.close() }, 'Close'),
      submit),
    result);

  fileInput.addEventListener('change', () => { fileError.textContent = ''; fileInput.removeAttribute('aria-invalid'); });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const file = fileInput.files?.[0];
    const problem = !file ? 'Choose a file to import.'
      : file.size === 0 ? 'The selected file is empty.'
        : file.size > MAX_BYTES ? 'The file is larger than 5 MB.' : '';
    if (problem) {
      fileError.textContent = problem;
      fileInput.setAttribute('aria-invalid', 'true');
      fileInput.focus();
      return;
    }

    busy = true;
    submit.disabled = true;
    submit.textContent = 'Importing…';
    clear(result);
    try {
      const { status, summary } = await api.importFile(file, { autoClassify: autoBox.checked });
      clear(result);
      result.append(summaryView(status, summary));
      if (status === 201) toast(`Imported ${summary.successful} tickets.`, 'success');
      else if (status === 207) toast(`Imported ${summary.successful} of ${summary.total} tickets; ${summary.failed} failed.`, 'info');
      else toast('No valid records in the file.', 'error');
      if (summary.successful > 0) onImported(summary);
    } catch (err) {
      const apiError = err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Something went wrong');
      clear(result);
      result.append(errorView(apiError));
      toast(`Import failed: ${apiError.message}`, 'error');
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Import';
    }
  });

  clear(dialog);
  dialog.append(form);
  dialog.addEventListener('close', () => clear(dialog), { once: true });
  dialog.showModal();
  fileInput.focus();
}
