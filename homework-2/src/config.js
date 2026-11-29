// Central runtime configuration (read once at startup).
export const config = Object.freeze({
  port: Number(process.env.PORT) || 3000,
  jsonLimit: '1mb',
  // CORS is only enabled when the UI is served from another origin.
  corsOrigin: process.env.CORS_ORIGIN || null,
});
