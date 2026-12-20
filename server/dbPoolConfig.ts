/**
 * Connection-pool settings for server/db.ts, read from the environment. Pure.
 *
 * - `max` (DB_POOL_MAX, default 30): the pg default of 10 is too few once
 *   discovery, feeds and chat polling overlap under load.
 * - `connectionTimeoutMillis` 5 s: a request waiting for a free connection
 *   fails instead of hanging forever when the pool is exhausted.
 * - `idleTimeoutMillis` 30 s: idle connections are returned to Postgres.
 * - `statement_timeout` (DB_STATEMENT_TIMEOUT_MS): one runaway query cannot hold
 *   a connection indefinitely. Default 5 s in production, 0 (no limit)
 *   elsewhere, so local scripts and long backfills are not cut off. A script
 *   run inside the production container can set DB_STATEMENT_TIMEOUT_MS=0.
 */
export interface DbPoolConfig {
  max: number;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
  statement_timeout: number;
}

const DEFAULT_POOL_MAX = 30;
const DEFAULT_PROD_STATEMENT_TIMEOUT_MS = 5000;

function wholeNumber(value: string | undefined, { allowZero }: { allowZero: boolean }): number | null {
  if (value === undefined || value.trim() === "") return null;
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value.trim());
  if (!Number.isSafeInteger(n)) return null;
  if (n === 0 && !allowZero) return null;
  return n;
}

export function poolConfigFromEnv(env: Record<string, string | undefined>): DbPoolConfig {
  const isProd = env.NODE_ENV === "production";
  const max = wholeNumber(env.DB_POOL_MAX, { allowZero: false }) ?? DEFAULT_POOL_MAX;
  const statementTimeout =
    wholeNumber(env.DB_STATEMENT_TIMEOUT_MS, { allowZero: true }) ??
    (isProd ? DEFAULT_PROD_STATEMENT_TIMEOUT_MS : 0);
  return {
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: statementTimeout,
  };
}
