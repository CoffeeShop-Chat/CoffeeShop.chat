/**
 * `users.last_active` throttle. Every authenticated request used to UPDATE the
 * row, which under load is the largest single source of writes (and, because
 * `last_active` is indexed, each write churns the `users` indexes). Presence
 * only needs minute precision — every reader uses a one-hour (or longer)
 * window — so a value younger than LAST_ACTIVE_REFRESH_MS is left alone.
 */
export const LAST_ACTIVE_REFRESH_MS = 60_000;

export function shouldRefreshLastActive(
  lastActive: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (lastActive === null || lastActive === undefined) return true;
  const t = (lastActive instanceof Date ? lastActive : new Date(lastActive)).getTime();
  if (!Number.isFinite(t)) return true;
  const age = now.getTime() - t;
  // A value in the future (clock skew) is refreshed so it cannot stay "fresh" forever.
  return age < 0 || age >= LAST_ACTIVE_REFRESH_MS;
}
