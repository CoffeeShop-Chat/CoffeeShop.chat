// server/envConfig.ts
// Shared env-var parsing helpers for the tunable *Config modules (badgeConfig,
// duelConfig, triviaConfig, …). One place to fix env-parsing behaviour.

/** Parse an integer env var, falling back when unset or non-numeric. */
export function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

/** Parse a float env var, falling back when unset or non-numeric. */
export function floatEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}
