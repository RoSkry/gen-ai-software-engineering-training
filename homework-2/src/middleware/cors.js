/**
 * Opt-in CORS, only for a UI served from ANOTHER origin (env CORS_ORIGIN). The bundled UI is
 * same-origin and needs none, so by default no CORS header is ever sent.
 * @param {string|null} allowedOrigin exact origin, e.g. "http://localhost:5173"
 */
export function cors(allowedOrigin) {
  return (req, res, next) => {
    if (!allowedOrigin) return next();
    res.vary('Origin');
    if (req.get('origin') !== allowedOrigin) return next();
    res.set({
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Expose-Headers': 'Location, X-Total-Count',
    });
    if (req.method === 'OPTIONS' && req.get('access-control-request-method')) {
      res.set({
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
      });
      return res.status(204).end();
    }
    return next();
  };
}
