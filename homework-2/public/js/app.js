import { CATEGORIES, PRIORITIES, STATUSES } from '/shared/ticketSchema.js';
import { api, ApiError } from './api.js';
import { h, clear, $ } from './dom.js';
import { label } from './format.js';
import { toast } from './toast.js';
import { renderList } from './views/list.js';
import { renderDetail } from './views/detail.js';
import { openTicketForm } from './views/form.js';
import { openImportDialog } from './views/import.js';

const state = {
  filters: { category: '', priority: '', status: '', q: '' },
  tickets: [],
  selected: null,
  classifyResult: null,
  classifying: false,
  loadSeq: 0,
};

const els = {
  list: $('#ticket-list'),
  listState: $('#list-state'),
  count: $('#count'),
  detail: $('#detail'),
  filters: $('#filters'),
};

const errorMessage = (err) => (err instanceof ApiError ? err.message : 'Something went wrong.');

// ---------- list ----------
function showListState(message, { retry = false } = {}) {
  clear(els.listState);
  els.listState.hidden = !message;
  if (!message) return;
  els.listState.append(h('p', null, message));
  if (retry) els.listState.append(h('button', { type: 'button', class: 'btn', onclick: () => loadTickets() }, 'Retry'));
}

function renderTickets() {
  renderList(els.list, state.tickets, { selectedId: state.selected?.id ?? null, onSelect: selectTicket });
  els.count.textContent = `${state.tickets.length} ticket${state.tickets.length === 1 ? '' : 's'}`;
  const filtered = Object.values(state.filters).some(Boolean);
  showListState(state.tickets.length === 0
    ? (filtered ? 'No tickets match these filters.' : 'No tickets yet. Import a file or create one.')
    : '');
}

async function loadTickets() {
  const seq = ++state.loadSeq; // ignore out-of-order responses
  showListState('Loading tickets…');
  try {
    const tickets = await api.listTickets(state.filters);
    if (seq !== state.loadSeq) return;
    state.tickets = tickets;
    renderTickets();
  } catch (err) {
    if (seq !== state.loadSeq) return;
    state.tickets = [];
    renderTickets();
    els.count.textContent = '';
    showListState(`Could not load tickets: ${errorMessage(err)}`, { retry: true });
    toast(`Could not load tickets: ${errorMessage(err)}`, 'error');
  }
}

// ---------- detail ----------
const handlers = {
  onBack: () => {
    document.body.classList.remove('show-detail');
    $(`[data-ticket-id="${CSS.escape(state.selected?.id ?? '')}"]`)?.focus();
  },
  onEdit: () => openTicketForm({
    ticket: state.selected,
    onSaved: (saved) => { state.selected = saved; state.classifyResult = null; showSelected(); loadTickets(); },
  }),
  onDelete: async () => {
    const ticket = state.selected;
    if (!ticket || !window.confirm(`Delete ticket "${ticket.subject}"? This cannot be undone.`)) return;
    try {
      await api.deleteTicket(ticket.id);
      toast('Ticket deleted.', 'success');
      state.selected = null;
      state.classifyResult = null;
      document.body.classList.remove('show-detail');
      showSelected();
      loadTickets();
    } catch (err) {
      toast(`Could not delete the ticket: ${errorMessage(err)}`, 'error');
    }
  },
  onClassify: async ({ force }) => {
    const ticket = state.selected;
    if (!ticket || state.classifying) return;
    state.classifying = true;
    showSelected();
    try {
      const result = await api.autoClassify(ticket.id, { force });
      state.selected = result.ticket;
      state.classifyResult = result;
      const summary = `${label(result.category)} / ${label(result.priority)}, confidence ${Math.round(result.confidence * 100)}%`;
      if (result.applied) toast(`Classified: ${summary}.`, 'success');
      else toast(`Suggested ${summary}, but kept your manual ${result.skipped_fields.map(label).join(' and ').toLowerCase()}.`, 'info');
      loadTickets();
    } catch (err) {
      toast(`Auto-classify failed: ${errorMessage(err)}`, 'error');
    } finally {
      state.classifying = false;
      showSelected();
      $('#classify-btn')?.focus();
    }
  },
};

function showSelected() {
  renderDetail(els.detail, state.selected, { classifyResult: state.classifyResult, busy: state.classifying, handlers });
}

function selectTicket(ticket) {
  state.selected = ticket;
  state.classifyResult = null;
  document.body.classList.add('show-detail');
  showSelected();
  renderTickets();
  const title = $('#detail-title');
  title?.setAttribute('tabindex', '-1');
  title?.focus();
  // Refresh in the background so the panel never shows a stale copy.
  api.getTicket(ticket.id).then((fresh) => {
    if (state.selected?.id === fresh.id && !state.classifying) {
      state.selected = fresh;
      showSelected();
    }
  }).catch((err) => {
    if (err instanceof ApiError && err.status === 404) {
      toast('That ticket no longer exists.', 'error');
      state.selected = null;
      document.body.classList.remove('show-detail');
      showSelected();
      loadTickets();
    }
  });
}

// ---------- filters ----------
function fillSelect(id, values, allLabel) {
  const select = $(id);
  select.append(h('option', { value: '' }, allLabel));
  for (const v of values) select.append(h('option', { value: v }, label(v)));
}

fillSelect('#filter-category', CATEGORIES, 'All categories');
fillSelect('#filter-priority', PRIORITIES, 'All priorities');
fillSelect('#filter-status', STATUSES, 'All statuses');

for (const name of ['category', 'priority', 'status']) {
  $(`#filter-${name}`).addEventListener('change', (e) => {
    state.filters[name] = e.target.value;
    loadTickets();
  });
}

let searchTimer;
$('#filter-q').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.filters.q = e.target.value.trim();
    loadTickets();
  }, 300);
});

els.filters.addEventListener('submit', (e) => e.preventDefault());
$('#filter-reset').addEventListener('click', () => {
  clearTimeout(searchTimer);
  state.filters = { category: '', priority: '', status: '', q: '' };
  els.filters.reset();
  loadTickets();
});

// ---------- header actions ----------
$('#new-btn').addEventListener('click', () => openTicketForm({
  onSaved: (saved) => {
    state.selected = saved;
    state.classifyResult = null;
    document.body.classList.add('show-detail');
    showSelected();
    loadTickets();
  },
}));
$('#import-btn').addEventListener('click', () => openImportDialog({ onImported: () => loadTickets() }));

// ---------- start ----------
showSelected();
loadTickets();
