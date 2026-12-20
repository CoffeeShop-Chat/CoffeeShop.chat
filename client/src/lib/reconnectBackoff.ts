/**
 * Delay before WebSocket reconnect attempt `attempt` (0-based).
 *
 * When the server restarts, every connected browser loses its socket in the
 * same instant. With a fixed ~1 s first retry and ±12.5% jitter they all came
 * back together, each reconnect costing several queries, as one burst. Here the
 * first retry is spread uniformly over 1–5 s and later ones get ±50% jitter
 * around an exponential base (2 s, 4 s, … capped at 60 s).
 */
export function reconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  if (attempt <= 0) {
    return 1000 + random() * 4000;
  }
  const base = Math.min(1000 * Math.pow(2, attempt), 60000);
  const jitter = base * (random() - 0.5); // ±50%
  return Math.max(1000, base + jitter);
}
