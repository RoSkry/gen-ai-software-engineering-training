/**
 * In-memory ticket store. Every method is SYNCHRONOUS on purpose: a read-modify-write
 * done without an `await` in between is atomic on the single JS thread, so concurrent
 * HTTP requests can never interleave inside a mutation.
 *
 * Objects are cloned on the way in and out so callers can never mutate stored state.
 */
export function createMemoryStore() {
  const tickets = new Map();

  return {
    insert(ticket) {
      tickets.set(ticket.id, structuredClone(ticket));
      return structuredClone(ticket);
    },

    get(id) {
      const ticket = tickets.get(id);
      return ticket ? structuredClone(ticket) : undefined;
    },

    /** Replace an existing ticket. Returns undefined when the id is unknown. */
    replace(id, ticket) {
      if (!tickets.has(id)) return undefined;
      tickets.set(id, structuredClone(ticket));
      return structuredClone(ticket);
    },

    delete(id) {
      return tickets.delete(id);
    },

    list() {
      return [...tickets.values()].map((t) => structuredClone(t));
    },

    count() {
      return tickets.size;
    },

    clear() {
      tickets.clear();
    },
  };
}
