/**
 * "expires in 14h" / "expires in 45m" from a duel's real expiresAt. The
 * window is a server setting (DUEL_TURN_WINDOW_HOURS), so the screens must not
 * hard-code it (they said 48h while the server used 24h).
 */
export function expiresInLabel(expiresAt: string | Date | null | undefined, now: Date = new Date()): string | null {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const minutes = Math.ceil(ms / 60_000);
  return minutes >= 60 ? `expires in ${Math.floor(minutes / 60)}h` : `expires in ${minutes}m`;
}
