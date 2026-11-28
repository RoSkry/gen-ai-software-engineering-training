function intFromEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
    throw new Error(`Environment variable ${name} must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

/** Builds the config from an env object (process.env by default); throws on invalid values. */
export function loadConfig(env = process.env) {
  return Object.freeze({
    port: intFromEnv(env, 'PORT', 3000),
    rateLimit: Object.freeze({
      max: intFromEnv(env, 'RATE_LIMIT_MAX', 100),
      windowMs: intFromEnv(env, 'RATE_LIMIT_WINDOW_MS', 60_000),
    }),
    seed: env.SEED === 'true',
  });
}

export const config = loadConfig();
