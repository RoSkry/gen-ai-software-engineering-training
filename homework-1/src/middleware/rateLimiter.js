/**
 * Fixed-window rate limiter keyed by client IP (Task 4D).
 *
 * Memory: one small entry per IP seen in the current window. A sweep timer runs
 * once per window and deletes every entry whose window has ended, so the Map
 * never holds more than the IPs active in roughly the last two windows.
 * The timer is unref()'d so it never keeps the process (or a test run) alive.
 *
 * `req.ip` is the socket address; behind a reverse proxy configure Express
 * `trust proxy`, otherwise every client shares the proxy's IP.
 *
 * @param {{ max: number, windowMs: number, now?: () => number }} options
 *   `now` is injectable so tests can move time without sleeping.
 */
export function createRateLimiter({ max, windowMs, now = Date.now }) {
  const clients = new Map(); // ip → { count, windowStart }

  const isExpired = (entry, time) => time - entry.windowStart >= windowMs;

  function sweep() {
    const time = now();
    for (const [ip, entry] of clients) {
      if (isExpired(entry, time)) clients.delete(ip);
    }
  }

  const timer = setInterval(sweep, windowMs);
  timer.unref();

  function middleware(req, res, next) {
    const time = now();
    const key = req.ip ?? 'unknown';

    let entry = clients.get(key);
    if (!entry || isExpired(entry, time)) {
      entry = { count: 0, windowStart: time };
      clients.set(key, entry);
    }
    entry.count += 1;

    const resetSeconds = Math.max(0, Math.ceil((entry.windowStart + windowMs - time) / 1000));
    res.set({
      'RateLimit-Limit': String(max),
      'RateLimit-Remaining': String(Math.max(0, max - entry.count)),
      'RateLimit-Reset': String(resetSeconds),
    });

    if (entry.count > max) {
      res.set('Retry-After', String(resetSeconds));
      return res.status(429).json({ error: 'Too many requests, please try again later' });
    }
    next();
  }

  return {
    middleware,
    sweep,
    /** Number of tracked IPs (for tests and diagnostics). */
    get size() {
      return clients.size;
    },
    stop() {
      clearInterval(timer);
    },
  };
}
