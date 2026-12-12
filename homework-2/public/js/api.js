// Thin fetch wrapper. Parses the server's error envelope
// { error: { code, message, details: [{ field, message }] } } into ApiError.

export class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function send(path, options = {}) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Is it running?');
  }
  let body = null;
  if (res.status !== 204) {
    try {
      body = await res.json();
    } catch {
      body = null;
    }
  }
  return { res, body };
}

function toError(res, body) {
  const err = body?.error;
  return new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `Request failed (${res.status})`, err?.details ?? []);
}

async function json(path, { method = 'GET', body } = {}) {
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const { res, body: data } = await send(path, init);
  if (!res.ok) throw toError(res, data);
  return data;
}

const query = (params) => {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, value);
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
};

export const api = {
  listTickets: (filters = {}) => json(`/tickets${query(filters)}`),
  getTicket: (id) => json(`/tickets/${encodeURIComponent(id)}`),
  createTicket: (ticket) => json('/tickets', { method: 'POST', body: ticket }),
  updateTicket: (id, changes) => json(`/tickets/${encodeURIComponent(id)}`, { method: 'PUT', body: changes }),
  deleteTicket: (id) => json(`/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  autoClassify: (id, { force = false } = {}) =>
    json(`/tickets/${encodeURIComponent(id)}/auto-classify${query({ force: force ? 'true' : undefined })}`, { method: 'POST' }),

  /**
   * Upload a CSV/JSON/XML file. 201 / 207 / 422 all return an import summary
   * (so a 422 is a result, not an error); anything else throws ApiError.
   * @returns {Promise<{status: number, summary: object}>}
   */
  async importFile(file, { autoClassify = false } = {}) {
    const form = new FormData();
    form.append('file', file);
    const { res, body } = await send(`/tickets/import${query({ auto_classify: autoClassify ? 'true' : undefined })}`, {
      method: 'POST',
      body: form,
    });
    if (body && !body.error && typeof body.total === 'number') return { status: res.status, summary: body };
    throw toError(res, body);
  },
};
