function intFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Environment variable ${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export const config = Object.freeze({
  port: intFromEnv('PORT', 3000),
  rateLimit: Object.freeze({
    max: intFromEnv('RATE_LIMIT_MAX', 100),
    windowMs: intFromEnv('RATE_LIMIT_WINDOW_MS', 60_000),
  }),
  seed: process.env.SEED === 'true',
});
