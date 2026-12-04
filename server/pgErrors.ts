// Postgres errors as the driver reports them — reachable through Drizzle.
//
// drizzle-orm >= 0.44 wraps every driver error in a DrizzleQueryError: the
// top-level error has no `code` and its message is "Failed query: …", while the
// real Postgres error (code, constraint, detail) sits on `.cause`. Older versions
// threw the driver error directly. Checking `error.code` alone therefore stopped
// matching after the upgrade, and unique violations fell through to a 500.

interface PgErrorFields {
  code?: string;
  constraint?: string;
  detail?: string;
  message?: string;
}

const UNIQUE_VIOLATION = '23505';

/** The Postgres error at or beneath `error` (follows `.cause`), or undefined. */
export function pgError(error: unknown): PgErrorFields | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const candidate = current as PgErrorFields & { cause?: unknown };
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return candidate;
    }
    current = candidate.cause;
  }
  return undefined;
}

/**
 * True when `error` is a Postgres unique violation. With `about`, the violated
 * constraint (or its detail / message) must also mention that word — e.g.
 * `isUniqueViolation(error, 'username')`.
 */
export function isUniqueViolation(error: unknown, about?: string): boolean {
  const pg = pgError(error);
  if (!pg || pg.code !== UNIQUE_VIOLATION) return false;
  if (!about) return true;
  const needle = about.toLowerCase();
  return [pg.constraint, pg.detail, pg.message].some(
    (field) => typeof field === 'string' && field.toLowerCase().includes(needle),
  );
}

/**
 * What is safe to log about a failed query. Drizzle's own message embeds the SQL
 * and its parameters — for a user row that means username and coordinates, which
 * must never reach the logs.
 */
export function describeDbError(error: unknown): { name?: string; code?: string; constraint?: string } {
  const pg = pgError(error);
  const name = error instanceof Error ? error.name : undefined;
  return { name, code: pg?.code, constraint: pg?.constraint };
}
