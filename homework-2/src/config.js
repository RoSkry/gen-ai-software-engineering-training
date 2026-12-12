// Central runtime configuration (read once at startup).
export const config = Object.freeze({
  port: Number(process.env.PORT) || 3000,
  jsonLimit: '1mb',
  // Bulk import limits (POST /tickets/import).
  importMaxBytes: 5 * 1024 * 1024,
  importMaxRecords: 10_000,
  // CORS is only enabled when the UI is served from another origin.
  corsOrigin: process.env.CORS_ORIGIN || null,
});
