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

/** The clients' "online" window (the green dot). */
export const ONLINE_WINDOW_MS = 5 * 60_000;

/**
 * The `lastActive` other people may get: only while the person is online now,
 * and only if they show their status. An older time is withheld, because
 * together with "Also around" any stranger could follow when someone comes and
 * goes. The clients use the value for the online dot and nothing else.
 */
export function visibleLastActive(
  user: { showOnlineStatus: boolean; lastActive: Date | null },
  now: number = Date.now(),
): Date | null {
  if (!user.showOnlineStatus || !user.lastActive) return null;
  return now - user.lastActive.getTime() < ONLINE_WINDOW_MS ? user.lastActive : null;
}
